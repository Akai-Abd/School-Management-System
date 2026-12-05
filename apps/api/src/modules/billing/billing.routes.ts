import crypto from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { billingCheckoutSchema } from '@school-erp/contracts';
import { env } from '../../config/env.js';
import { Errors } from '../../lib/errors.js';
import { prisma } from '../../lib/prisma.js';
import { syncSchoolModulesForPlan } from '../../lib/subscription.js';
import { requireAuth, requireCsrf, requirePermission, requireSchoolContext } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';

export function verifyRazorpaySignature(rawBody: Buffer, signature: string | undefined, secret: string): boolean {
  if (!signature || !secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const sigBuf = Buffer.from(signature, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  return sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);
}

async function razorpayPost<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const auth = Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString('base64');
  const res = await fetch(`https://api.razorpay.com/v1${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as T & { error?: { description?: string } };
  if (!res.ok) {
    throw Errors.badRequest(data.error?.description ?? `Razorpay error (${res.status})`);
  }
  return data;
}

/** Raw-body Razorpay webhook handler; mounted before express.json() in app.ts. */
export async function handleRazorpayWebhook(req: Request, res: Response, next: NextFunction) {
  try {
    if (env.APP_MODE !== 'saas') {
      throw Errors.notFound('Billing webhook is only enabled in SaaS mode');
    }
    if (!env.RAZORPAY_WEBHOOK_SECRET) {
      throw Errors.badRequest('RAZORPAY_WEBHOOK_SECRET is not configured');
    }
    if (!Buffer.isBuffer(req.body)) {
      throw Errors.badRequest('Expected raw JSON webhook body');
    }

    const signature = req.header('x-razorpay-signature');
    if (!verifyRazorpaySignature(req.body, signature, env.RAZORPAY_WEBHOOK_SECRET)) {
      throw Errors.unauthorized('Invalid Razorpay webhook signature');
    }

    const payload = JSON.parse(req.body.toString('utf8')) as {
      event?: string;
      created_at?: number;
      payload?: {
        subscription?: {
          entity?: {
            id?: string;
            current_end?: number;
            notes?: Record<string, string>;
          };
        };
        payment?: {
          entity?: {
            id?: string;
            notes?: Record<string, string>;
          };
        };
      };
    };

    const eventType = payload.event ?? 'unknown';
    const subEntity = payload.payload?.subscription?.entity;
    const payEntity = payload.payload?.payment?.entity;
    const entityId = subEntity?.id ?? payEntity?.id ?? '';
    const providerEventId =
      req.header('x-razorpay-event-id') || `${eventType}:${entityId}:${payload.created_at ?? ''}`;

    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.billingWebhookEvent.findUnique({ where: { providerEventId } });
      if (existing) return { received: true, duplicate: true };

      let schoolId = subEntity?.notes?.schoolId ?? payEntity?.notes?.schoolId;
      if (!schoolId && subEntity?.id) {
        const matched = await tx.schoolSubscription.findUnique({
          where: { razorpaySubscriptionId: subEntity.id },
          select: { schoolId: true },
        });
        schoolId = matched?.schoolId;
      }

      await tx.billingWebhookEvent.create({
        data: { providerEventId, eventType, schoolId: schoolId ?? null },
      });

      if (!schoolId) return { received: true, ignored: true };

      if (eventType === 'subscription.charged' || eventType === 'subscription.activated') {
        const existingSub = await tx.schoolSubscription.findUnique({ where: { schoolId } });
        const targetPlanId = subEntity?.notes?.planId ?? existingSub?.planId;
        if (targetPlanId) {
          const plan = await tx.subscriptionPlan.findUnique({ where: { id: targetPlanId } });
          if (plan) {
            const endsAt = subEntity?.current_end
              ? new Date(subEntity.current_end * 1000)
              : new Date(Date.now() + 30 * 86_400_000);
            await tx.schoolSubscription.upsert({
              where: { schoolId },
              update: {
                planId: plan.id,
                status: 'active',
                endsAt,
                ...(subEntity?.id ? { razorpaySubscriptionId: subEntity.id } : {}),
              },
              create: {
                schoolId,
                planId: plan.id,
                status: 'active',
                endsAt,
                razorpaySubscriptionId: subEntity?.id ?? null,
              },
            });
            await tx.school.update({ where: { id: schoolId }, data: { status: 'active' } });
            await syncSchoolModulesForPlan(tx, schoolId, plan.enabledModulesJson);
          }
        }
      } else if (eventType === 'subscription.halted' || eventType === 'payment.failed') {
        await tx.schoolSubscription.updateMany({
          where: { schoolId },
          data: { status: 'past_due' },
        });
      } else if (eventType === 'subscription.cancelled') {
        await tx.schoolSubscription.updateMany({
          where: { schoolId },
          data: { status: 'cancelled' },
        });
      }

      return { received: true };
    });

    res.json(result);
  } catch (err) {
    next(err);
  }
}

export const billingRouter = Router();
billingRouter.use(requireAuth, requireSchoolContext);

billingRouter.get('/subscription', requirePermission('schools.view'), async (req, res, next) => {
  try {
    const schoolId = req.auth!.activeSchoolId!;
    const [subscription, plans, students, staff] = await Promise.all([
      prisma.schoolSubscription.findUnique({ where: { schoolId }, include: { plan: true } }),
      prisma.subscriptionPlan.findMany({ where: { isActive: true }, orderBy: { priceMonthlyInr: 'asc' } }),
      prisma.student.count({ where: { schoolId, deletedAt: null, status: 'active' } }),
      prisma.staff.count({ where: { schoolId, deletedAt: null, status: 'active' } }),
    ]);

    res.json({
      appMode: env.APP_MODE,
      razorpayConfigured: Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET),
      subscription,
      usage: { students, staff },
      plans,
    });
  } catch (err) {
    next(err);
  }
});

billingRouter.post('/checkout', requireCsrf, requirePermission('schools.manage'), validateBody(billingCheckoutSchema), async (req, res, next) => {
  try {
    if (env.APP_MODE !== 'saas') {
      throw Errors.notFound('Billing checkout is only available in SaaS mode');
    }
    const schoolId = req.auth!.activeSchoolId!;
    const plan = await prisma.subscriptionPlan.findFirst({ where: { id: req.body.planId, isActive: true } });
    if (!plan) throw Errors.notFound('Subscription plan not found');

    const amountPaise = Math.round(Number(plan.priceMonthlyInr) * 100);
    if (amountPaise <= 0) {
      const activated = await prisma.$transaction(async (tx) => {
        const sub = await tx.schoolSubscription.upsert({
          where: { schoolId },
          update: { planId: plan.id, status: 'active', endsAt: null },
          create: { schoolId, planId: plan.id, status: 'active', endsAt: null },
        });
        await syncSchoolModulesForPlan(tx, schoolId, plan.enabledModulesJson);
        return sub;
      });
      res.json({ activated: true, subscription: activated });
      return;
    }

    if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
      throw Errors.badRequest('Razorpay credentials are not configured on the server');
    }

    let razorpayPlanId = plan.razorpayPlanId;
    if (!razorpayPlanId) {
      const rzpPlan = await razorpayPost<{ id: string }>('/plans', {
        period: 'monthly',
        interval: 1,
        item: { name: plan.name, amount: amountPaise, currency: 'INR' },
      });
      razorpayPlanId = rzpPlan.id;
      await prisma.subscriptionPlan.update({ where: { id: plan.id }, data: { razorpayPlanId } });
    }

    const rzpSub = await razorpayPost<{ id: string; short_url: string }>('/subscriptions', {
      plan_id: razorpayPlanId,
      total_count: 120,
      customer_notify: 1,
      notes: { schoolId, planId: plan.id },
    });

    res.json({
      subscriptionId: rzpSub.id,
      checkoutUrl: rzpSub.short_url,
    });
  } catch (err) {
    next(err);
  }
});
