import { CONFIGURABLE_MODULE_KEYS } from '@school-erp/contracts';
import type { Prisma } from '@prisma/client';
import { env } from '../config/env.js';
import { Errors } from './errors.js';

type TxClient = Prisma.TransactionClient;

export const SAAS_GRACE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export type SubscriptionAccessMode = 'full' | 'read_only' | 'blocked';

export interface SubscriptionState {
  mode: SubscriptionAccessMode;
  reason?: string;
  graceEndsAt?: Date;
}

/** Evaluates whether a school subscription allows full, read-only (grace), or blocked access in SaaS mode. */
export function getSubscriptionState(
  subscription: { status: string; endsAt: Date | null } | null | undefined,
  now = new Date(),
): SubscriptionState {
  if (env.APP_MODE !== 'saas' || !subscription) return { mode: 'full' };

  if (subscription.status === 'cancelled') {
    return {
      mode: 'blocked',
      reason: 'School subscription is cancelled. Please renew your plan to restore access.',
    };
  }

  const graceEndsAt = subscription.endsAt
    ? new Date(subscription.endsAt.getTime() + SAAS_GRACE_DAYS * DAY_MS)
    : undefined;

  if (subscription.status === 'past_due') {
    if (!graceEndsAt || now <= graceEndsAt) {
      return {
        mode: 'read_only',
        reason: 'School subscription is past due (read-only grace period). Please complete payment to restore write access.',
        graceEndsAt,
      };
    }
    return {
      mode: 'blocked',
      reason: 'School subscription is past due. Please complete payment to restore access.',
      graceEndsAt,
    };
  }

  if (subscription.endsAt && subscription.endsAt <= now) {
    if (graceEndsAt && now <= graceEndsAt) {
      return {
        mode: 'read_only',
        reason: `School subscription has expired (read-only grace period until ${graceEndsAt.toISOString().slice(0, 10)}). Please renew your plan to restore write access.`,
        graceEndsAt,
      };
    }
    return {
      mode: 'blocked',
      reason: 'School subscription has expired. Please renew your plan to restore access.',
      graceEndsAt,
    };
  }

  return { mode: 'full' };
}

/** Evaluates whether a school subscription blocks or restricts normal school operations in SaaS mode. */
export function getSubscriptionBlockReason(
  subscription: { status: string; endsAt: Date | null } | null | undefined,
  now = new Date(),
): string | undefined {
  return getSubscriptionState(subscription, now).reason;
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

  const subState = getSubscriptionState(sub);
  if (subState.mode !== 'full' && subState.reason) throw Errors.forbidden(subState.reason);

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
