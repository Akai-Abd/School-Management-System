import crypto from 'node:crypto';
import { Router } from 'express';
import {
  activateLicenseSchema,
  billingCheckoutSchema,
  whatsappCheckoutRequestSchema,
} from '@school-erp/contracts';
import { env } from '../../config/env.js';
import { recordAuditLog } from '../../lib/audit.js';
import { Errors } from '../../lib/errors.js';
import {
  buildDeactivationCode,
  buildWhatsappUrl,
  getPlatformLicenseKeypair,
  getSchoolInstallationId,
  getVerificationPublicKey,
  getWhatsappBillingConfig,
  hashLicenseKey,
  verifySignedLicenseKey,
} from '../../lib/license.js';
import { prisma } from '../../lib/prisma.js';
import { syncSchoolModulesForPlan } from '../../lib/subscription.js';
import { requireAuth, requireCsrf, requirePermission, requireSchoolContext } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';

const DURATION_DAYS_BY_MONTHS: Record<1 | 6 | 12, number> = { 1: 31, 6: 183, 12: 365 };

export const billingRouter = Router();
billingRouter.use(requireAuth, requireSchoolContext);

billingRouter.get('/subscription', requirePermission('schools.view'), async (req, res, next) => {
  try {
    const schoolId = req.auth!.activeSchoolId!;
    const [subscription, plans, students, staff, whatsappConfig, requests, standaloneLicense] = await Promise.all([
      prisma.schoolSubscription.findUnique({
        where: { schoolId },
        select: {
          id: true,
          schoolId: true,
          planId: true,
          status: true,
          startsAt: true,
          endsAt: true,
          activeLicenseKey: true,
          updatedAt: true,
          plan: true,
        },
      }),
      prisma.subscriptionPlan.findMany({ where: { isActive: true }, orderBy: { priceMonthlyInr: 'asc' } }),
      prisma.student.count({ where: { schoolId, deletedAt: null, status: 'active' } }),
      prisma.staff.count({ where: { schoolId, deletedAt: null, status: 'active' } }),
      getWhatsappBillingConfig(),
      prisma.subscriptionLicense.findMany({
        where: { schoolId, orderType: 'whatsapp' },
        select: {
          id: true,
          requestCode: true,
          planId: true,
          planCode: true,
          durationDays: true,
          amountInr: true,
          status: true,
          expiresAt: true,
          createdAt: true,
          issuedAt: true,
          activatedAt: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      prisma.subscriptionLicense.findFirst({
        where: { schoolId, status: 'activated' },
        select: { planCode: true, expiresAt: true, activatedAt: true },
        orderBy: { activatedAt: 'desc' },
      }),
    ]);

    const safeSubscription = subscription
      ? {
          id: subscription.id,
          schoolId: subscription.schoolId,
          planId: subscription.planId,
          status: subscription.status,
          startsAt: subscription.startsAt,
          endsAt: subscription.endsAt,
          hasActiveLicense: Boolean(subscription.activeLicenseKey),
          updatedAt: subscription.updatedAt,
          plan: subscription.plan,
        }
      : null;

    res.json({
      appMode: env.APP_MODE,
      whatsappConfigured: Boolean(whatsappConfig.whatsappNumber),
      whatsappConfig: {
        whatsappNumber: whatsappConfig.whatsappNumber,
        paymentInstructions: whatsappConfig.paymentInstructions,
      },
      installationId: getSchoolInstallationId(schoolId),
      activeLicense: {
        hasActiveLicense: Boolean(subscription?.activeLicenseKey || standaloneLicense),
        planCode: subscription?.plan.code ?? standaloneLicense?.planCode ?? null,
        expiresAt: subscription?.endsAt ?? standaloneLicense?.expiresAt ?? null,
      },
      subscription: safeSubscription,
      requests,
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
    if (amountPaise > 0) {
      throw Errors.badRequest('Paid plans are activated via WhatsApp payment request and license code');
    }

    const activated = await prisma.$transaction(async (tx) => {
      const sub = await tx.schoolSubscription.upsert({
        where: { schoolId },
        update: { planId: plan.id, status: 'active', endsAt: null, razorpaySubscriptionId: null },
        create: { schoolId, planId: plan.id, status: 'active', endsAt: null, razorpaySubscriptionId: null },
      });
      await syncSchoolModulesForPlan(tx, schoolId, plan.enabledModulesJson);
      return sub;
    });
    res.json({ activated: true, subscription: activated });
  } catch (err) {
    next(err);
  }
});

billingRouter.post(
  '/whatsapp-request',
  requireCsrf,
  requirePermission('schools.manage'),
  validateBody(whatsappCheckoutRequestSchema),
  async (req, res, next) => {
    try {
      const schoolId = req.auth!.activeSchoolId!;
      const durationMonths = req.body.durationMonths as 1 | 6 | 12;
      const durationDays = DURATION_DAYS_BY_MONTHS[durationMonths];

      const [school, plan, waConfig] = await Promise.all([
        prisma.school.findFirst({ where: { id: schoolId, deletedAt: null }, select: { id: true, name: true, slug: true } }),
        prisma.subscriptionPlan.findFirst({ where: { id: req.body.planId, isActive: true } }),
        getWhatsappBillingConfig(),
      ]);
      if (!school) throw Errors.notFound('School not found');
      if (!plan) throw Errors.notFound('Subscription plan not found');

      const installationId = getSchoolInstallationId(schoolId);
      const amountInr = Math.round(Number(plan.priceMonthlyInr) * durationMonths * 100) / 100;
      const requestCode = `WA-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

      const message = [
        `Hello! I want to activate a subscription plan.`,
        `Request Ref: ${requestCode}`,
        `School: ${school.name} (${school.slug})`,
        `Installation ID: ${installationId}`,
        `Plan: ${plan.name} (${plan.code})`,
        `Duration: ${durationMonths} Month${durationMonths > 1 ? 's' : ''} (${durationDays} days)`,
        `Amount: INR ${amountInr}`,
        ...(req.body.notes ? [`Notes: ${req.body.notes}`] : []),
        `Please verify payment and send my License Code.`,
      ].join('\n');

      const created = await prisma.subscriptionLicense.create({
        data: {
          schoolId,
          planId: plan.id,
          requestCode,
          installationId,
          planCode: plan.code,
          durationDays,
          amountInr,
          contactPhone: req.body.contactPhone ?? null,
          clientDetails: req.body.notes ?? `${school.name} (${school.slug})`,
          orderType: 'whatsapp',
          status: 'pending',
        },
        select: {
          id: true,
          requestCode: true,
          planId: true,
          planCode: true,
          durationDays: true,
          amountInr: true,
          status: true,
          createdAt: true,
        },
      });

      await recordAuditLog({
        schoolId,
        actorUserId: req.auth!.userId,
        action: 'billing.whatsapp_requested',
        entityType: 'subscription_license',
        entityId: created.id,
        metadata: { requestCode, planCode: plan.code, durationDays, amountInr },
        ipAddress: req.ip,
        requestId: req.requestId,
      });

      res.status(201).json({
        request: created,
        installationId,
        whatsappUrl: buildWhatsappUrl(waConfig.whatsappNumber, message),
        whatsappMessage: message,
        paymentInstructions: waConfig.paymentInstructions,
      });
    } catch (err) {
      next(err);
    }
  },
);

billingRouter.post(
  '/license/activate',
  requireCsrf,
  requirePermission('schools.manage'),
  validateBody(activateLicenseSchema),
  async (req, res, next) => {
    try {
      const schoolId = req.auth!.activeSchoolId!;
      const normalizedKey = req.body.licenseKey.trim();
      const installationId = getSchoolInstallationId(schoolId);
      const publicKey = await getVerificationPublicKey();

      const verification = verifySignedLicenseKey(normalizedKey, {
        publicKey,
        expectedInstallationId: installationId,
      });
      if (!verification.valid || !verification.payload) {
        throw Errors.badRequest(verification.error ?? 'Invalid license key');
      }

      const { payload } = verification;
      const keyHash = hashLicenseKey(normalizedKey);
      const planTarget = (payload.planCode ?? payload.plan).trim().toLowerCase();
      const plans = await prisma.subscriptionPlan.findMany({ where: { isActive: true } });
      const matchedPlan = plans.find(
        (p) => p.code.toLowerCase() === planTarget || p.name.toLowerCase() === planTarget,
      );

      if (env.APP_MODE === 'saas' && !matchedPlan) {
        throw Errors.badRequest(`License plan "${payload.plan}" does not match any active subscription plan`);
      }

      const expiresAt = new Date(payload.expiry);
      const now = new Date();

      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`lic-act:${keyHash}`}, 0))`;
        const existingRecord = await tx.subscriptionLicense.findUnique({ where: { licenseKeyHash: keyHash } });
        if (existingRecord) {
          if (existingRecord.status === 'revoked') {
            throw Errors.badRequest('This license key has been deactivated or revoked');
          }
          if (existingRecord.status === 'activated' || existingRecord.status === 'superseded') {
            throw Errors.conflict('This license key has already been activated');
          }
          if (existingRecord.schoolId && existingRecord.schoolId !== schoolId) {
            throw Errors.forbidden('This license key is assigned to another school');
          }
        }

        await tx.subscriptionLicense.updateMany({
          where: { schoolId, status: 'activated' },
          data: { status: 'superseded' },
        });

        if (existingRecord) {
          const claimed = await tx.subscriptionLicense.updateMany({
            where: { id: existingRecord.id, status: { in: ['pending', 'issued'] } },
            data: {
              schoolId,
              planId: matchedPlan?.id ?? existingRecord.planId,
              status: 'activated',
              expiresAt,
              activatedAt: now,
            },
          });
          if (claimed.count === 0) {
            throw Errors.conflict('This license key has already been activated');
          }
        } else {
          await tx.subscriptionLicense.create({
            data: {
              schoolId,
              planId: matchedPlan?.id ?? null,
              requestCode: `ACT-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
              installationId,
              planCode: matchedPlan?.code ?? payload.plan,
              durationDays: Math.max(1, Math.round((payload.expiry - now.getTime()) / 86_400_000)),
              clientDetails: payload.clientDetails ?? null,
              orderType: 'issue',
              status: 'activated',
              licenseKeyHash: keyHash,
              issuedLicenseKey: normalizedKey,
              expiresAt,
              activatedAt: now,
            },
          });
        }

        if (matchedPlan) {
          await tx.schoolSubscription.upsert({
            where: { schoolId },
            update: {
              planId: matchedPlan.id,
              status: 'active',
              endsAt: expiresAt,
              razorpaySubscriptionId: null,
              activeLicenseKey: normalizedKey,
            },
            create: {
              schoolId,
              planId: matchedPlan.id,
              status: 'active',
              endsAt: expiresAt,
              razorpaySubscriptionId: null,
              activeLicenseKey: normalizedKey,
            },
          });
          await syncSchoolModulesForPlan(tx, schoolId, matchedPlan.enabledModulesJson);
        }
      });

      await recordAuditLog({
        schoolId,
        actorUserId: req.auth!.userId,
        action: 'billing.license_activated',
        entityType: 'school_subscription',
        entityId: schoolId,
        metadata: {
          installationId,
          planCode: matchedPlan?.code ?? payload.plan,
          expiresAt: expiresAt.toISOString(),
        },
        ipAddress: req.ip,
        requestId: req.requestId,
      });

      res.json({
        activated: true,
        installationId,
        plan: matchedPlan
          ? { id: matchedPlan.id, code: matchedPlan.code, name: matchedPlan.name }
          : { code: payload.plan, name: payload.plan },
        expiresAt: expiresAt.toISOString(),
      });
    } catch (err) {
      next(err);
    }
  },
);

billingRouter.post('/license/deactivate', requireCsrf, requirePermission('schools.manage'), async (req, res, next) => {
  try {
    const schoolId = req.auth!.activeSchoolId!;
    const installationId = getSchoolInstallationId(schoolId);

    const [sub, latestActivated] = await Promise.all([
      prisma.schoolSubscription.findUnique({ where: { schoolId }, select: { activeLicenseKey: true } }),
      prisma.subscriptionLicense.findFirst({
        where: { schoolId, status: 'activated', issuedLicenseKey: { not: null } },
        orderBy: { activatedAt: 'desc' },
      }),
    ]);

    const oldLicenseKey = sub?.activeLicenseKey ?? latestActivated?.issuedLicenseKey;
    if (!oldLicenseKey) {
      throw Errors.badRequest('No active license key is currently bound to this school');
    }

    const oldHash = hashLicenseKey(oldLicenseKey);
    const now = new Date();

    await prisma.$transaction(async (tx) => {
      await tx.subscriptionLicense.updateMany({
        where: { licenseKeyHash: oldHash },
        data: { status: 'revoked', revokedAt: now },
      });

      if (sub) {
        await tx.schoolSubscription.update({
          where: { schoolId },
          data: {
            activeLicenseKey: null,
            ...(env.APP_MODE === 'saas' ? { status: 'cancelled' } : {}),
          },
        });
      }
    });

    const keypair = await getPlatformLicenseKeypair();
    const deactivationCode = buildDeactivationCode(
      {
        oldInstallationId: installationId,
        oldLicenseKey,
        deactivatedAt: now.toISOString(),
      },
      keypair.privateKey,
    );

    await recordAuditLog({
      schoolId,
      actorUserId: req.auth!.userId,
      action: 'billing.license_deactivated',
      entityType: 'school_subscription',
      entityId: schoolId,
      metadata: { installationId },
      ipAddress: req.ip,
      requestId: req.requestId,
    });

    res.json({
      deactivationCode,
      oldInstallationId: installationId,
    });
  } catch (err) {
    next(err);
  }
});
