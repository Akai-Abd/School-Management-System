import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { prisma } from '../src/lib/prisma.js';
import { assertSchoolQuota, getSubscriptionBlockReason } from '../src/lib/subscription.js';
import { generateOpaqueToken, hashToken, SESSION_COOKIE_NAME } from '../src/middleware/auth.js';
import { verifyRazorpaySignature } from '../src/modules/billing/billing.routes.js';

let dbReady = false;
let planBasicId = '';
let planProId = '';
let planFreeId = '';
let schoolId = '';
let superAdminId = '';
let schoolAdminId = '';
let superCookie = '';
let superCsrf = '';
let schoolCookie = '';
let schoolCsrf = '';
const origMode = env.APP_MODE;
const origWebhookSecret = env.RAZORPAY_WEBHOOK_SECRET;
const origKeyId = env.RAZORPAY_KEY_ID;
const origKeySecret = env.RAZORPAY_KEY_SECRET;

function signWebhook(raw: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(Buffer.from(raw, 'utf8')).digest('hex');
}

describe('Phase 8 SaaS subscriptions, quotas, and Razorpay billing', () => {
  beforeAll(async () => {
    env.APP_MODE = 'saas';
    env.RAZORPAY_WEBHOOK_SECRET = 'test_rzp_webhook_secret_32chars';

    try {
      await prisma.$queryRaw`SELECT 1`;
      dbReady = true;

      const suffix = `${Date.now()}`;
      const [planBasic, planPro, planFree, superUser, schoolAdmin, school] = await Promise.all([
        prisma.subscriptionPlan.create({
          data: {
            code: `BASIC_${suffix}`,
            name: 'Basic Plan',
            maxStudents: 1,
            maxStaff: 1,
            enabledModulesJson: ['students', 'staff'],
            priceMonthlyInr: 999,
          },
        }),
        prisma.subscriptionPlan.create({
          data: {
            code: `PRO_${suffix}`,
            name: 'Pro Plan',
            maxStudents: 50,
            maxStaff: 10,
            enabledModulesJson: ['students', 'staff', 'fees'],
            priceMonthlyInr: 2999,
          },
        }),
        prisma.subscriptionPlan.create({
          data: {
            code: `FREE_${suffix}`,
            name: 'Free Plan',
            maxStudents: 1,
            maxStaff: 1,
            enabledModulesJson: ['students', 'staff'],
            priceMonthlyInr: 0,
          },
        }),
        prisma.user.create({
          data: {
            email: `super-${suffix}@school.local`,
            passwordHash: 'hash',
            fullName: 'Platform Admin',
            isPlatformAdmin: true,
          },
        }),
        prisma.user.create({
          data: {
            email: `admin-${suffix}@school.local`,
            passwordHash: 'hash',
            fullName: 'School Admin',
            isPlatformAdmin: false,
          },
        }),
        prisma.school.create({
          data: { name: `Sub School ${suffix}`, slug: `sub-school-${suffix}` },
        }),
      ]);

      planBasicId = planBasic.id;
      planProId = planPro.id;
      planFreeId = planFree.id;
      superAdminId = superUser.id;
      schoolAdminId = schoolAdmin.id;
      schoolId = school.id;

      await prisma.documentSequence.create({
        data: { schoolId, docType: 'employee', scopeKey: 'default', prefix: 'EMP-', nextNumber: 1 },
      });

      await prisma.schoolSubscription.create({
        data: { schoolId, planId: planBasicId, status: 'active' },
      });

      const membership = await prisma.schoolMembership.create({
        data: { schoolId, userId: schoolAdminId },
      });
      const role = await prisma.role.create({
        data: { schoolId, key: 'school_admin', name: 'School Admin', isSystem: true },
      });
      await prisma.userRole.create({
        data: { schoolMembershipId: membership.id, schoolId, roleId: role.id },
      });

      const superToken = generateOpaqueToken(16);
      const schoolToken = generateOpaqueToken(16);
      superCsrf = generateOpaqueToken(12);
      schoolCsrf = generateOpaqueToken(12);

      await prisma.session.createMany({
        data: [
          {
            userId: superAdminId,
            activeSchoolId: null,
            tokenHash: hashToken(superToken),
            csrfToken: superCsrf,
            expiresAt: new Date(Date.now() + 3600_000),
          },
          {
            userId: schoolAdminId,
            activeSchoolId: schoolId,
            tokenHash: hashToken(schoolToken),
            csrfToken: schoolCsrf,
            expiresAt: new Date(Date.now() + 3600_000),
          },
        ],
      });

      superCookie = `${SESSION_COOKIE_NAME}=${superToken}`;
      schoolCookie = `${SESSION_COOKIE_NAME}=${schoolToken}`;
    } catch {
      dbReady = false;
    }
  });

  afterAll(async () => {
    env.APP_MODE = origMode;
    env.RAZORPAY_WEBHOOK_SECRET = origWebhookSecret;
    env.RAZORPAY_KEY_ID = origKeyId;
    env.RAZORPAY_KEY_SECRET = origKeySecret;
    vi.unstubAllGlobals();

    if (dbReady) {
      await prisma.billingWebhookEvent.deleteMany({ where: { schoolId } });
      await prisma.platformAuditLog.deleteMany({ where: { schoolId } });
      await prisma.auditLog.deleteMany({ where: { schoolId } });
      await prisma.session.deleteMany({ where: { userId: { in: [superAdminId, schoolAdminId].filter(Boolean) } } });
      await prisma.userRole.deleteMany({ where: { schoolId } });
      await prisma.role.deleteMany({ where: { schoolId } });
      await prisma.schoolMembership.deleteMany({ where: { schoolId } });
      await prisma.schoolModule.deleteMany({ where: { schoolId } });
      await prisma.staffEmploymentHistory.deleteMany({ where: { schoolId } });
      await prisma.student.deleteMany({ where: { schoolId } });
      await prisma.staff.deleteMany({ where: { schoolId } });
      await prisma.documentSequence.deleteMany({ where: { schoolId } });
      await prisma.schoolSubscription.deleteMany({ where: { schoolId } });
      await prisma.school.deleteMany({ where: { id: schoolId } });
      await prisma.user.deleteMany({ where: { id: { in: [superAdminId, schoolAdminId].filter(Boolean) } } });
      await prisma.subscriptionPlan.deleteMany({ where: { id: { in: [planBasicId, planProId, planFreeId].filter(Boolean) } } });
      await prisma.$disconnect();
    }
  });

  it('should evaluate subscription expiry and status block reasons', () => {
    const now = new Date('2026-12-06T00:00:00Z');
    expect(getSubscriptionBlockReason({ status: 'active', endsAt: null }, now)).toBeUndefined();
    expect(getSubscriptionBlockReason({ status: 'trial', endsAt: new Date('2026-12-10T00:00:00Z') }, now)).toBeUndefined();
    expect(getSubscriptionBlockReason({ status: 'active', endsAt: new Date('2026-12-01T00:00:00Z') }, now)).toMatch(/expired/i);
    expect(getSubscriptionBlockReason({ status: 'past_due', endsAt: null }, now)).toMatch(/past due/i);
    expect(getSubscriptionBlockReason({ status: 'cancelled', endsAt: null }, now)).toMatch(/cancelled/i);
  });

  it('should verify Razorpay HMAC-SHA256 webhook signatures', () => {
    const body = '{"event":"subscription.charged"}';
    const sig = signWebhook(body, 'secret_123');
    expect(verifyRazorpaySignature(Buffer.from(body), sig, 'secret_123')).toBe(true);
    expect(verifyRazorpaySignature(Buffer.from(body), sig, 'wrong_secret')).toBe(false);
    expect(verifyRazorpaySignature(Buffer.from(body + ' '), sig, 'secret_123')).toBe(false);
    expect(verifyRazorpaySignature(Buffer.from(body), undefined, 'secret_123')).toBe(false);
  });

  it('should enforce maxStudents and maxStaff quotas', async () => {
    if (!dbReady) return;

    await prisma.student.create({
      data: {
        schoolId,
        admissionNumber: 'ADM-Q-1',
        firstName: 'Asha',
        lastName: 'Rao',
        dateOfBirth: new Date('2015-01-01'),
        gender: 'female',
      },
    });

    await expect(
      prisma.$transaction((tx) => assertSchoolQuota(tx, schoolId, 'students', 1)),
    ).rejects.toThrow(/Plan limit reached: students/);

    await expect(
      prisma.$transaction((tx) => assertSchoolQuota(tx, schoolId, 'staff', 2)),
    ).rejects.toThrow(/Plan limit reached: staff/);
  });

  it('should update subscription & sync modules via platform API, block expired school except /billing, and process Razorpay webhook idempotently', async () => {
    if (!dbReady) return;
    const app = createApp();

    // 1. Platform admin upgrades school to Pro plan (includes 'fees')
    const subRes = await request(app)
      .patch(`/api/v1/platform/schools/${schoolId}/subscription`)
      .set('Cookie', superCookie)
      .set('X-CSRF-Token', superCsrf)
      .send({
        planId: planProId,
        status: 'past_due',
        endsAt: '2026-12-01T00:00:00.000Z',
      });
    expect(subRes.status).toBe(200);
    expect(subRes.body.planId).toBe(planProId);

    const feesMod = await prisma.schoolModule.findUnique({
      where: { schoolId_moduleKey: { schoolId, moduleKey: 'fees' } },
    });
    expect(feesMod?.isEnabled).toBe(true);

    // 2. While past_due, normal school routes return 403, but /api/v1/billing/subscription stays accessible
    const blockedSettings = await request(app)
      .get('/api/v1/settings')
      .set('Cookie', schoolCookie);
    expect(blockedSettings.status).toBe(403);

    const billingRes = await request(app)
      .get('/api/v1/billing/subscription')
      .set('Cookie', schoolCookie);
    expect(billingRes.status).toBe(200);
    expect(billingRes.body.usage.students).toBe(1);

    // 3. Invalid Razorpay webhook signature is rejected
    const eventPayload = JSON.stringify({
      event: 'subscription.charged',
      created_at: 1796500000,
      payload: {
        subscription: {
          entity: {
            id: `sub_rzp_${schoolId.slice(0, 8)}`,
            current_end: Math.floor(Date.now() / 1000) + 86400 * 30,
            notes: { schoolId, planId: planProId },
          },
        },
      },
    });

    const badWebhook = await request(app)
      .post('/api/v1/billing/webhook')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', '0'.repeat(64))
      .send(eventPayload);
    expect(badWebhook.status).toBe(401);

    // 4. Valid Razorpay webhook activates subscription and restores /settings access
    const sig = signWebhook(eventPayload, env.RAZORPAY_WEBHOOK_SECRET!);
    const okWebhook = await request(app)
      .post('/api/v1/billing/webhook')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', sig)
      .set('x-razorpay-event-id', `evt_${schoolId}`)
      .send(eventPayload);
    expect(okWebhook.status).toBe(200);
    expect(okWebhook.body.received).toBe(true);

    const replayWebhook = await request(app)
      .post('/api/v1/billing/webhook')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', sig)
      .set('x-razorpay-event-id', `evt_${schoolId}`)
      .send(eventPayload);
    expect(replayWebhook.status).toBe(200);
    expect(replayWebhook.body.duplicate).toBe(true);

    const restoredSettings = await request(app)
      .get('/api/v1/settings')
      .set('Cookie', schoolCookie);
    expect(restoredSettings.status).toBe(200);
  });

  it('should handle concurrent duplicate webhooks, failure/cancel webhooks, free-plan downgrade, and route-level quotas', async () => {
    if (!dbReady) return;
    const app = createApp();

    // 1. Concurrent duplicate webhook delivery returns 200 without P2002 failure
    const dupPayload = JSON.stringify({
      event: 'subscription.charged',
      created_at: 1796500100,
      payload: {
        subscription: {
          entity: {
            id: `sub_rzp_${schoolId.slice(0, 8)}`,
            current_end: Math.floor(Date.now() / 1000) + 86400 * 30,
            notes: { schoolId, planId: planProId },
          },
        },
      },
    });
    const dupSig = signWebhook(dupPayload, env.RAZORPAY_WEBHOOK_SECRET!);
    const [r1, r2] = await Promise.all([
      request(app)
        .post('/api/v1/billing/webhook')
        .set('Content-Type', 'application/json')
        .set('x-razorpay-signature', dupSig)
        .set('x-razorpay-event-id', `evt_concurrent_${schoolId}`)
        .send(dupPayload),
      request(app)
        .post('/api/v1/billing/webhook')
        .set('Content-Type', 'application/json')
        .set('x-razorpay-signature', dupSig)
        .set('x-razorpay-event-id', `evt_concurrent_${schoolId}`)
        .send(dupPayload),
    ]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect([r1.body.duplicate, r2.body.duplicate]).toContain(true);

    // 2. payment.failed marks subscription past_due; subscription.cancelled marks cancelled
    const failPayload = JSON.stringify({
      event: 'payment.failed',
      created_at: 1796500200,
      payload: { payment: { entity: { id: 'pay_fail_1', notes: { schoolId } } } },
    });
    const failRes = await request(app)
      .post('/api/v1/billing/webhook')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', signWebhook(failPayload, env.RAZORPAY_WEBHOOK_SECRET!))
      .set('x-razorpay-event-id', `evt_fail_${schoolId}`)
      .send(failPayload);
    expect(failRes.status).toBe(200);
    const afterFail = await prisma.schoolSubscription.findUnique({ where: { schoolId } });
    expect(afterFail?.status).toBe('past_due');

    const cancelPayload = JSON.stringify({
      event: 'subscription.cancelled',
      created_at: 1796500300,
      payload: { subscription: { entity: { id: `sub_rzp_${schoolId.slice(0, 8)}`, notes: { schoolId } } } },
    });
    const cancelRes = await request(app)
      .post('/api/v1/billing/webhook')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', signWebhook(cancelPayload, env.RAZORPAY_WEBHOOK_SECRET!))
      .set('x-razorpay-event-id', `evt_cancel_${schoolId}`)
      .send(cancelPayload);
    expect(cancelRes.status).toBe(200);
    const afterCancel = await prisma.schoolSubscription.findUnique({ where: { schoolId } });
    expect(afterCancel?.status).toBe('cancelled');

    // 3. Suspended school is NOT reactivated by subscription.charged webhook
    await prisma.school.update({ where: { id: schoolId }, data: { status: 'suspended' } });
    const suspPayload = JSON.stringify({
      event: 'subscription.charged',
      created_at: 1796500400,
      payload: {
        subscription: {
          entity: {
            id: `sub_rzp_${schoolId.slice(0, 8)}`,
            current_end: Math.floor(Date.now() / 1000) + 86400 * 30,
            notes: { schoolId, planId: planProId },
          },
        },
      },
    });
    const suspRes = await request(app)
      .post('/api/v1/billing/webhook')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', signWebhook(suspPayload, env.RAZORPAY_WEBHOOK_SECRET!))
      .set('x-razorpay-event-id', `evt_susp_${schoolId}`)
      .send(suspPayload);
    expect(suspRes.status).toBe(200);
    const stillSuspended = await prisma.school.findUnique({ where: { id: schoolId }, select: { status: true } });
    expect(stillSuspended?.status).toBe('suspended');
    await prisma.school.update({ where: { id: schoolId }, data: { status: 'active' } });

    // 4. Paid checkout calls Razorpay; free-plan checkout cancels old Razorpay sub and clears razorpaySubscriptionId
    env.RAZORPAY_KEY_ID = 'rzp_test_key';
    env.RAZORPAY_KEY_SECRET = 'rzp_test_secret';
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'plan_rzp_mock_1' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'sub_rzp_mock_new', short_url: 'https://rzp.io/i/mock' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: `sub_rzp_${schoolId.slice(0, 8)}`, status: 'cancelled' }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const paidCheckout = await request(app)
      .post('/api/v1/billing/checkout')
      .set('Cookie', schoolCookie)
      .set('X-CSRF-Token', schoolCsrf)
      .send({ planId: planProId });
    expect(paidCheckout.status).toBe(200);
    expect(paidCheckout.body.checkoutUrl).toBe('https://rzp.io/i/mock');

    const freeCheckout = await request(app)
      .post('/api/v1/billing/checkout')
      .set('Cookie', schoolCookie)
      .set('X-CSRF-Token', schoolCsrf)
      .send({ planId: planFreeId });
    expect(freeCheckout.status).toBe(200);
    expect(freeCheckout.body.activated).toBe(true);
    expect(freeCheckout.body.subscription.razorpaySubscriptionId).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    vi.unstubAllGlobals();

    // 5. Route-level quota enforcement: POST /api/v1/staff (limit 1) & PATCH /api/v1/students/:id/status reactivation
    const staff1 = await request(app)
      .post('/api/v1/staff')
      .set('Cookie', schoolCookie)
      .set('X-CSRF-Token', schoolCsrf)
      .send({ fullName: 'Staff One', joiningDate: '2026-01-15', isTeacher: false });
    expect(staff1.status).toBe(201);

    const staff2 = await request(app)
      .post('/api/v1/staff')
      .set('Cookie', schoolCookie)
      .set('X-CSRF-Token', schoolCsrf)
      .send({ fullName: 'Staff Two', joiningDate: '2026-01-16', isTeacher: false });
    expect(staff2.status).toBe(403);

    const archivedStudent = await prisma.student.create({
      data: {
        schoolId,
        admissionNumber: 'ADM-Q-ARCH',
        firstName: 'Old',
        lastName: 'Student',
        dateOfBirth: new Date('2014-01-01'),
        gender: 'male',
        status: 'archived',
      },
    });
    const reactivate = await request(app)
      .patch(`/api/v1/students/${archivedStudent.id}/status`)
      .set('Cookie', schoolCookie)
      .set('X-CSRF-Token', schoolCsrf)
      .send({ status: 'active' });
    expect(reactivate.status).toBe(403);
  });
});
