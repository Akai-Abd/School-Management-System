import { CONFIGURABLE_MODULE_KEYS } from '@school-erp/contracts';
import type { Prisma } from '@prisma/client';
import { env } from '../config/env.js';
import { Errors } from './errors.js';

type TxClient = Prisma.TransactionClient;

/** Evaluates whether a school subscription blocks normal school operations in SaaS mode. */
export function getSubscriptionBlockReason(
  subscription: { status: string; endsAt: Date | null } | null | undefined,
  now = new Date(),
): string | undefined {
  if (env.APP_MODE !== 'saas' || !subscription) return undefined;
  if (subscription.status === 'past_due') {
    return 'School subscription is past due. Please complete payment to restore access.';
  }
  if (subscription.status === 'cancelled') {
    return 'School subscription is cancelled. Please renew your plan to restore access.';
  }
  if (subscription.endsAt && subscription.endsAt <= now) {
    return 'School subscription has expired. Please renew your plan to restore access.';
  }
  return undefined;
}

/** Syncs school_modules rows to match the plan's enabled_modules_json array. */
export async function syncSchoolModulesForPlan(
  tx: TxClient,
  schoolId: string,
  enabledModulesJson: unknown,
): Promise<void> {
  const allowed = new Set(Array.isArray(enabledModulesJson) ? (enabledModulesJson as string[]) : []);
  for (const moduleKey of CONFIGURABLE_MODULE_KEYS) {
    await tx.schoolModule.upsert({
      where: { schoolId_moduleKey: { schoolId, moduleKey } },
      update: { isEnabled: allowed.has(moduleKey) },
      create: { schoolId, moduleKey, isEnabled: allowed.has(moduleKey) },
    });
  }
}

/** Enforces plan student/staff headcount caps inside an active creation transaction. */
export async function assertSchoolQuota(
  tx: TxClient,
  schoolId: string,
  resource: 'students' | 'staff',
  addingCount = 1,
): Promise<void> {
  if (env.APP_MODE !== 'saas' || addingCount <= 0) return;

  // Serialize concurrent admissions/staff creations per school against the subscription row.
  const locked = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM school_subscriptions WHERE school_id = ${schoolId}::uuid FOR UPDATE
  `;
  if (locked.length === 0) return;

  const sub = await tx.schoolSubscription.findUnique({
    where: { schoolId },
    include: { plan: true },
  });
  if (!sub) return;

  const blockReason = getSubscriptionBlockReason(sub);
  if (blockReason) throw Errors.forbidden(blockReason);

  const currentCount =
    resource === 'students'
      ? await tx.student.count({ where: { schoolId, deletedAt: null, status: 'active' } })
      : await tx.staff.count({ where: { schoolId, deletedAt: null, status: 'active' } });

  const limit = resource === 'students' ? sub.plan.maxStudents : sub.plan.maxStaff;
  if (currentCount + addingCount > limit) {
    throw Errors.forbidden(
      `Plan limit reached: ${resource} (${currentCount}/${limit}). Upgrade your subscription plan to add more.`,
    );
  }
}
