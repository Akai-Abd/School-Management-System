import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { prisma } from '../src/lib/prisma.js';
import { assertSchoolQuota, getSubscriptionBlockReason } from '../src/lib/subscription.js';
import { generateOpaqueToken, hashToken, SESSION_COOKIE_NAME } from '../src/middleware/auth.js';
import { verifyRazorpaySignature } from '../src/modules/billing/billing.routes.js';

let dbReady = false;
let planBasicId = '';
let planProId = '';
let schoolId = '';
let superAdminId = '';
let schoolAdminId = '';
let superCookie = '';
let superCsrf = '';
let schoolCookie = '';
let schoolCsrf = '';
const origMode = env.APP_MODE;
const origWebhookSecret = env.RAZORPAY_WEBHOOK_SECRET;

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
      const [planBasic, planPro, superUser, schoolAdmin, school] = await Promise.all([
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
      superAdminId = superUser.id;
      schoolAdminId = schoolAdmin.id;
      schoolId = school.id;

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

    if (dbReady) {
      await prisma.billingWebhookEvent.deleteMany({ where: { schoolId } });
      await prisma.platformAuditLog.deleteMany({ where: { schoolId } });
      await prisma.session.deleteMany({ where: { userId: { in: [superAdminId, schoolAdminId].filter(Boolean) } } });
      await prisma.userRole.deleteMany({ where: { schoolId } });
      await prisma.role.deleteMany({ where: { schoolId } });
      await prisma.schoolMembership.deleteMany({ where: { schoolId } });
      await prisma.schoolModule.deleteMany({ where: { schoolId } });
      await prisma.student.deleteMany({ where: { schoolId } });
      await prisma.staff.deleteMany({ where: { schoolId } });
      await prisma.schoolSubscription.deleteMany({ where: { schoolId } });
      await prisma.school.deleteMany({ where: { id: schoolId } });
      await prisma.user.deleteMany({ where: { id: { in: [superAdminId, schoolAdminId].filter(Boolean) } } });
      await prisma.subscriptionPlan.deleteMany({ where: { id: { in: [planBasicId, planProId].filter(Boolean) } } });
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
});
