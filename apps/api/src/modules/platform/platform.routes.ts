import crypto from 'node:crypto';
import argon2 from 'argon2';
import { Router } from 'express';
import {
  CONFIGURABLE_MODULE_KEYS,
  createPlanSchema,
  createSupportGrantSchema,
  issuePlatformLicenseSchema,
  onboardSchoolSchema,
  transferPlatformLicenseSchema,
  updatePlanSchema,
  updatePlatformSchoolSchema,
  updateSchoolStatusSchema,
  updateSchoolSubscriptionSchema,
  updateWhatsappConfigSchema,
} from '@school-erp/contracts';
import { recordAuditLog } from '../../lib/audit.js';
import { Errors } from '../../lib/errors.js';
import {
  buildSignedLicenseKey,
  buildWhatsappUrl,
  DAY_MS,
  getPlatformLicenseKeypair,
  getSchoolInstallationId,
  getWhatsappBillingConfig,
  hashLicenseKey,
  parseDeactivationCode,
  saveWhatsappBillingConfig,
  verifyDeactivationCode,
  verifySignedLicenseKey,
} from '../../lib/license.js';
import { prisma } from '../../lib/prisma.js';
import { seedDefaultRolesForSchool } from '../../lib/rbacSeed.js';
import { syncSchoolModulesForPlan } from '../../lib/subscription.js';
import { requireAuth, requireCsrf, requirePlatformAdmin } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';

export const platformRouter = Router();
platformRouter.use(requireAuth, requirePlatformAdmin);

platformRouter.get('/plans', async (_req, res, next) => {
  try {
    const items = await prisma.subscriptionPlan.findMany({ orderBy: { priceMonthlyInr: 'asc' } });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

platformRouter.post('/plans', requireCsrf, validateBody(createPlanSchema), async (req, res, next) => {
  try {
    const created = await prisma.subscriptionPlan.create({
      data: {
        code: req.body.code,
        name: req.body.name,
        maxStudents: req.body.maxStudents,
        maxStaff: req.body.maxStaff,
        enabledModulesJson: req.body.enabledModules,
        priceMonthlyInr: req.body.priceMonthlyInr,
      },
    });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

platformRouter.patch('/plans/:id', requireCsrf, validateBody(updatePlanSchema), async (req, res, next) => {
  try {
    const planId = req.params.id;
    if (!planId) throw Errors.badRequest('Plan ID is required');
    const existing = await prisma.subscriptionPlan.findUnique({ where: { id: planId } });
    if (!existing) throw Errors.notFound('Subscription plan not found');

    const { enabledModules, ...rest } = req.body;
    const updated = await prisma.$transaction(async (tx) => {
      const plan = await tx.subscriptionPlan.update({
        where: { id: planId },
        data: {
          ...rest,
          ...(enabledModules !== undefined ? { enabledModulesJson: enabledModules } : {}),
        },
      });
      if (enabledModules !== undefined) {
        const subs = await tx.schoolSubscription.findMany({
          where: { planId },
          select: { schoolId: true },
        });
        for (const s of subs) {
          await syncSchoolModulesForPlan(tx, s.schoolId, enabledModules);
        }
      }
      await tx.platformAuditLog.create({
        data: {
          actorUserId: req.auth!.userId,
          action: 'platform.plan_updated',
          metadata: { planId, changes: req.body },
        },
      });
      return plan;
    });

    res.json(updated);
  } catch (err) {
    next(err);
  }
});

platformRouter.get('/schools', async (_req, res, next) => {
  try {
    const [schools, activeGrants, studentCounts, staffCounts] = await Promise.all([
      prisma.school.findMany({
        where: { deletedAt: null },
        include: {
          subscription: { include: { plan: true } },
          _count: { select: { memberships: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.supportAccessGrant.findMany({
        where: { revokedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.student.groupBy({
        by: ['schoolId'],
        where: { deletedAt: null, status: 'active' },
        _count: { _all: true },
      }),
      prisma.staff.groupBy({
        by: ['schoolId'],
        where: { deletedAt: null, status: 'active' },
        _count: { _all: true },
      }),
    ]);

    const studentsBySchool = new Map(studentCounts.map((r) => [r.schoolId, r._count._all]));
    const staffBySchool = new Map(staffCounts.map((r) => [r.schoolId, r._count._all]));
    const items = schools.map((s) => ({
      ...s,
      installationId: getSchoolInstallationId(s.id),
      usage: {
        students: studentsBySchool.get(s.id) ?? 0,
        staff: staffBySchool.get(s.id) ?? 0,
      },
    }));

    res.json({ items, activeGrants });
  } catch (err) {
    next(err);
  }
});

platformRouter.post('/schools', requireCsrf, validateBody(onboardSchoolSchema), async (req, res, next) => {
  try {
    const { name, slug, adminEmail, adminName, adminPassword, planId, trialDays } = req.body;
    const duplicateSlug = await prisma.school.findFirst({ where: { slug, deletedAt: null }, select: { id: true } });
    if (duplicateSlug) throw Errors.conflict(`School slug '${slug}' is already in use`);
    const passwordHash = await argon2.hash(adminPassword, { type: argon2.argon2id });
    const allPermissions = await prisma.permission.findMany();

    const plan = planId
      ? await prisma.subscriptionPlan.findUnique({ where: { id: planId } })
      : null;
    if (planId && !plan) throw Errors.badRequest('Subscription plan not found');

    const enabledModules = plan
      ? (plan.enabledModulesJson as string[])
      : [...CONFIGURABLE_MODULE_KEYS];

    const school = await prisma.$transaction(async (tx) => {
      const createdSchool = await tx.school.create({ data: { name, slug } });
      await tx.schoolSetting.create({ data: { schoolId: createdSchool.id } });
      await syncSchoolModulesForPlan(tx, createdSchool.id, enabledModules);

      if (plan) {
        const isTrial = Boolean(trialDays && trialDays > 0);
        await tx.schoolSubscription.create({
          data: {
            schoolId: createdSchool.id,
            planId: plan.id,
            status: isTrial ? 'trial' : 'active',
            endsAt: isTrial ? new Date(Date.now() + trialDays * 86_400_000) : null,
          },
        });
      }

      const adminRoleId = await seedDefaultRolesForSchool(tx, createdSchool.id, allPermissions);

      let user = await tx.user.findFirst({ where: { email: adminEmail, deletedAt: null } });
      if (!user) {
        user = await tx.user.create({ data: { email: adminEmail, fullName: adminName, passwordHash } });
      }
      const membership = await tx.schoolMembership.create({
        data: { schoolId: createdSchool.id, userId: user.id },
      });
      await tx.userRole.create({
        data: { schoolMembershipId: membership.id, schoolId: createdSchool.id, roleId: adminRoleId },
      });

      for (const [docType, prefix] of [
        ['admission', 'ADM-'],
        ['employee', 'EMP-'],
        ['invoice', 'INV-'],
        ['receipt', 'RCP-'],
        ['journal', 'JRN-'],
        ['tc', 'TC-'],
      ] as const) {
        await tx.documentSequence.create({
          data: { schoolId: createdSchool.id, docType, scopeKey: 'default', prefix, nextNumber: 1 },
        });
      }

      await tx.platformAuditLog.create({
        data: {
          actorUserId: req.auth!.userId,
          schoolId: createdSchool.id,
          action: 'platform.school_onboarded',
          metadata: { slug, planId: plan?.id ?? null },
        },
      });

      return createdSchool;
    });

    res.status(201).json(school);
  } catch (err) {
    next(err);
  }
});

platformRouter.patch('/schools/:id', requireCsrf, validateBody(updatePlatformSchoolSchema), async (req, res, next) => {
  try {
    const schoolId = req.params.id;
    if (!schoolId) throw Errors.badRequest('School ID is required');
    const existing = await prisma.school.findUnique({ where: { id: schoolId } });
    if (!existing) throw Errors.notFound('School not found');
    if (existing.deletedAt !== null && req.body.archive !== false) {
      throw Errors.notFound('School not found');
    }

    const { archive, ...fields } = req.body;
    if (fields.slug && fields.slug !== existing.slug) {
      const slugOwner = await prisma.school.findFirst({
        where: { slug: fields.slug, deletedAt: null, id: { not: schoolId } },
        select: { id: true },
      });
      if (slugOwner) throw Errors.conflict(`School slug '${fields.slug}' is already in use`);
    }

    const updated = await prisma.$transaction(async (tx) => {
      const school = await tx.school.update({
        where: { id: schoolId },
        data: {
          ...fields,
          ...(archive === true ? { deletedAt: new Date(), status: 'inactive' } : {}),
          ...(archive === false ? { deletedAt: null } : {}),
        },
      });
      await tx.platformAuditLog.create({
        data: {
          actorUserId: req.auth!.userId,
          schoolId,
          action: 'platform.school_updated',
          metadata: req.body,
        },
      });
      return school;
    });

    res.json(updated);
  } catch (err) {
    next(err);
  }
});

platformRouter.patch('/schools/:id/status', requireCsrf, validateBody(updateSchoolStatusSchema), async (req, res, next) => {
  try {
    const schoolId = req.params.id;
    if (!schoolId) throw Errors.badRequest('School ID is required');
    await prisma.$transaction([
      prisma.school.update({ where: { id: schoolId }, data: { status: req.body.status } }),
      prisma.platformAuditLog.create({
        data: {
          actorUserId: req.auth!.userId,
          schoolId,
          action: 'platform.school_status_updated',
          metadata: { status: req.body.status },
        },
      }),
    ]);
    res.json({ updated: true });
  } catch (err) {
    next(err);
  }
});

platformRouter.patch('/schools/:id/subscription', requireCsrf, validateBody(updateSchoolSubscriptionSchema), async (req, res, next) => {
  try {
    const schoolId = req.params.id;
    if (!schoolId) throw Errors.badRequest('School ID is required');

    const [school, plan] = await Promise.all([
      prisma.school.findFirst({ where: { id: schoolId, deletedAt: null } }),
      prisma.subscriptionPlan.findUnique({ where: { id: req.body.planId } }),
    ]);
    if (!school) throw Errors.notFound('School not found');
    if (!plan) throw Errors.badRequest('Subscription plan not found');

    const endsAt = req.body.endsAt ? new Date(req.body.endsAt) : null;
    const updated = await prisma.$transaction(async (tx) => {
      const sub = await tx.schoolSubscription.upsert({
        where: { schoolId },
        update: { planId: plan.id, status: req.body.status, endsAt },
        create: { schoolId, planId: plan.id, status: req.body.status, endsAt },
        include: { plan: true },
      });
      await syncSchoolModulesForPlan(tx, schoolId, plan.enabledModulesJson);
      await tx.platformAuditLog.create({
        data: {
          actorUserId: req.auth!.userId,
          schoolId,
          action: 'platform.school_subscription_updated',
          metadata: { planId: plan.id, planCode: plan.code, status: req.body.status, endsAt },
        },
      });
      return sub;
    });

    res.json(updated);
  } catch (err) {
    next(err);
  }
});

/** Break-glass audited support access grant visible to the school's administrators (§4.1). */
platformRouter.post('/schools/:id/support-grant', requireCsrf, validateBody(createSupportGrantSchema), async (req, res, next) => {
  try {
    const schoolId = req.params.id;
    if (!schoolId) throw Errors.badRequest('School ID is required');

    const expiresAt = new Date(Date.now() + req.body.durationMinutes * 60_000);
    const grant = await prisma.$transaction(async (tx) => {
      const created = await tx.supportAccessGrant.create({
        data: {
          schoolId,
          platformUserId: req.auth!.userId,
          reason: req.body.reason,
          expiresAt,
        },
      });
      await tx.platformAuditLog.create({
        data: {
          actorUserId: req.auth!.userId,
          schoolId,
          action: 'platform.support_access_granted',
          metadata: { grantId: created.id, reason: req.body.reason, expiresAt },
        },
      });
      return created;
    });

    await recordAuditLog({
      schoolId,
      actorUserId: req.auth!.userId,
      action: 'platform.support_access_granted',
      entityType: 'support_access_grant',
      entityId: grant.id,
      metadata: { reason: req.body.reason, expiresAt },
      ipAddress: req.ip,
      requestId: req.requestId,
    });

    res.status(201).json(grant);
  } catch (err) {
    next(err);
  }
});

platformRouter.get('/audit-logs', async (_req, res, next) => {
  try {
    const items = await prisma.platformAuditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 100 });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

platformRouter.get('/whatsapp-config', async (_req, res, next) => {
  try {
    res.json(await getWhatsappBillingConfig());
  } catch (err) {
    next(err);
  }
});

platformRouter.put('/whatsapp-config', requireCsrf, validateBody(updateWhatsappConfigSchema), async (req, res, next) => {
  try {
    const saved = await saveWhatsappBillingConfig(req.body);
    await prisma.platformAuditLog.create({
      data: {
        actorUserId: req.auth!.userId,
        action: 'platform.whatsapp_config_updated',
        metadata: { whatsappNumber: saved.whatsappNumber },
      },
    });
    res.json(saved);
  } catch (err) {
    next(err);
  }
});

platformRouter.get('/licenses', async (_req, res, next) => {
  try {
    const now = new Date();
    const [items, whatsappConfig, keypair, totalCount, pendingWhatsapp, activeCount, transferCount] = await Promise.all([
      prisma.subscriptionLicense.findMany({
        include: {
          school: { select: { id: true, name: true, slug: true } },
          plan: { select: { id: true, code: true, name: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 150,
      }),
      getWhatsappBillingConfig(),
      getPlatformLicenseKeypair(),
      prisma.subscriptionLicense.count(),
      prisma.subscriptionLicense.count({ where: { status: 'pending' } }),
      prisma.subscriptionLicense.count({
        where: {
          status: { in: ['issued', 'activated'] },
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
      }),
      prisma.subscriptionLicense.count({ where: { orderType: 'transfer' } }),
    ]);

    const stats = {
      total: totalCount,
      pendingWhatsapp,
      active: activeCount,
      transfers: transferCount,
    };

    res.json({ items, stats, whatsappConfig, publicJwk: keypair.publicJwk });
  } catch (err) {
    next(err);
  }
});

platformRouter.post('/licenses/issue', requireCsrf, validateBody(issuePlatformLicenseSchema), async (req, res, next) => {
  try {
    const { installationId, planId, planName, durationDays, customExpiry, clientDetails, requestId } = req.body;
    const now = new Date();
    const expiryMs = customExpiry ? new Date(customExpiry).getTime() : now.getTime() + durationDays * DAY_MS;
    if (!Number.isFinite(expiryMs) || expiryMs <= now.getTime()) {
      throw Errors.badRequest('License expiry must be in the future');
    }

    const [plan, existingRequest, allSchools, keypair] = await Promise.all([
      planId ? prisma.subscriptionPlan.findUnique({ where: { id: planId } }) : null,
      requestId ? prisma.subscriptionLicense.findUnique({ where: { id: requestId } }) : null,
      prisma.school.findMany({ where: { deletedAt: null }, select: { id: true, name: true } }),
      getPlatformLicenseKeypair(),
    ]);

    if (planId && !plan) throw Errors.notFound('Subscription plan not found');
    if (requestId && !existingRequest) throw Errors.notFound('WhatsApp subscription request not found');
    if (existingRequest && existingRequest.status !== 'pending') {
      throw Errors.conflict(`Cannot issue over a subscription license with status '${existingRequest.status}'`);
    }
    if (existingRequest && existingRequest.installationId !== installationId) {
      throw Errors.badRequest('Installation ID does not match the WhatsApp request');
    }

    const resolvedPlanLabel = plan?.name ?? planName ?? 'License';
    const resolvedPlanCode = plan?.code ?? planName ?? 'CUSTOM';
    const matchedSchool = allSchools.find((s) => getSchoolInstallationId(s.id) === installationId);

    const licenseKey = buildSignedLicenseKey(
      {
        installationId,
        expiry: expiryMs,
        plan: resolvedPlanCode,
        planCode: plan?.code,
        clientDetails: clientDetails ?? matchedSchool?.name,
      },
      keypair.privateKey,
    );
    const keyHash = hashLicenseKey(licenseKey);
    const expiresAt = new Date(expiryMs);
    const computedDays = Math.max(1, Math.round((expiryMs - now.getTime()) / DAY_MS));

    const record = await prisma.$transaction(async (tx) => {
      const saved = existingRequest
        ? await tx.subscriptionLicense.update({
            where: { id: existingRequest.id },
            data: {
              planId: plan?.id ?? existingRequest.planId,
              planCode: resolvedPlanCode,
              durationDays: computedDays,
              clientDetails: clientDetails ?? existingRequest.clientDetails,
              status: 'issued',
              licenseKeyHash: keyHash,
              issuedLicenseKey: licenseKey,
              expiresAt,
              issuedAt: now,
              issuedByUserId: req.auth!.userId,
            },
          })
        : await tx.subscriptionLicense.create({
            data: {
              schoolId: matchedSchool?.id ?? null,
              planId: plan?.id ?? null,
              requestCode: `LIC-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
              installationId,
              planCode: resolvedPlanCode,
              durationDays: computedDays,
              amountInr: plan ? Math.round((Number(plan.priceMonthlyInr) * computedDays) / 30) : 0,
              clientDetails: clientDetails ?? matchedSchool?.name ?? null,
              orderType: 'issue',
              status: 'issued',
              licenseKeyHash: keyHash,
              issuedLicenseKey: licenseKey,
              expiresAt,
              issuedAt: now,
              issuedByUserId: req.auth!.userId,
            },
          });

      await tx.platformAuditLog.create({
        data: {
          actorUserId: req.auth!.userId,
          schoolId: saved.schoolId,
          action: 'platform.license_issued',
          metadata: {
            licenseId: saved.id,
            requestCode: saved.requestCode,
            installationId,
            planCode: resolvedPlanCode,
            expiresAt: expiresAt.toISOString(),
          },
        },
      });
      return saved;
    });

    const whatsappMessage = [
      `Your *${resolvedPlanLabel}* (${resolvedPlanCode}) license is ready!`,
      `Request Ref: ${record.requestCode}`,
      `Installation ID: ${installationId}`,
      `Expires: ${expiresAt.toISOString().slice(0, 10)}`,
      `License Code:`,
      licenseKey,
      `Paste this code in Settings -> Subscription -> Activate License Code.`,
    ].join('\n');

    res.status(201).json({
      license: record,
      licenseKey,
      expiresAt: expiresAt.toISOString(),
      whatsappMessage,
      whatsappReplyUrl: buildWhatsappUrl(record.contactPhone, whatsappMessage),
    });
  } catch (err) {
    next(err);
  }
});

platformRouter.post('/licenses/transfer', requireCsrf, validateBody(transferPlatformLicenseSchema), async (req, res, next) => {
  try {
    const { deactivationCode, newInstallationId, transferPolicy } = req.body;
    let deact;
    try {
      deact = parseDeactivationCode(deactivationCode);
    } catch (err) {
      throw Errors.badRequest(err instanceof Error ? err.message : 'Invalid deactivation code');
    }

    const keypair = await getPlatformLicenseKeypair();
    if (!verifyDeactivationCode(deact, keypair.publicKey)) {
      throw Errors.badRequest('Deactivation code signature is missing or invalid');
    }

    const verified = verifySignedLicenseKey(deact.oldLicenseKey, {
      publicKey: keypair.publicKey,
      nowMs: 0,
    });
    if (!verified.payload || verified.status === 'invalid_signature' || verified.status === 'malformed') {
      throw Errors.badRequest('Old license signature is invalid — refusing replacement');
    }

    const oldPayload = verified.payload;
    if (oldPayload.installationId !== deact.oldInstallationId) {
      throw Errors.badRequest('Deactivation installation ID does not match signed license');
    }

    const nowMs = Date.now();
    const remainingDays = Math.max(0, Math.round((oldPayload.expiry - nowMs) / DAY_MS));
    const newExpiry = transferPolicy === 'keep' ? oldPayload.expiry : nowMs + remainingDays * DAY_MS;
    if (newExpiry <= nowMs) {
      throw Errors.badRequest('Old license has no remaining time — issue a fresh license instead');
    }

    const oldHash = hashLicenseKey(deact.oldLicenseKey);
    const transferMarker = `[src:${oldHash.slice(0, 12)}]`;

    const allSchools = await prisma.school.findMany({ where: { deletedAt: null }, select: { id: true, name: true } });
    const targetSchool = allSchools.find((s) => getSchoolInstallationId(s.id) === newInstallationId);
    const matchedPlan = await prisma.subscriptionPlan.findFirst({
      where: {
        OR: [
          { code: { equals: oldPayload.planCode ?? oldPayload.plan, mode: 'insensitive' } },
          { name: { equals: oldPayload.plan, mode: 'insensitive' } },
        ],
      },
    });

    const newKey = buildSignedLicenseKey(
      {
        installationId: newInstallationId,
        expiry: newExpiry,
        plan: oldPayload.plan,
        planCode: oldPayload.planCode ?? matchedPlan?.code,
        clientDetails: `Transfer from ${deact.oldInstallationId}`,
      },
      keypair.privateKey,
    );
    const newHash = hashLicenseKey(newKey);
    const expiresAt = new Date(newExpiry);

    const record = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`lic-trf:${oldHash}`}, 0))`;
      const existingOld = await tx.subscriptionLicense.findUnique({
        where: { licenseKeyHash: oldHash },
        select: { id: true, status: true },
      });
      if (existingOld && existingOld.status !== 'revoked') {
        throw Errors.badRequest('Old license must be deactivated before transferring');
      }

      const alreadyTransferred = await tx.subscriptionLicense.findFirst({
        where: { orderType: 'transfer', clientDetails: { contains: transferMarker } },
        select: { id: true },
      });
      if (alreadyTransferred) {
        throw Errors.conflict('This deactivation code has already been used for a license transfer');
      }

      await tx.subscriptionLicense.updateMany({
        where: { licenseKeyHash: oldHash },
        data: { status: 'revoked', revokedAt: new Date() },
      });

      const created = await tx.subscriptionLicense.create({
        data: {
          schoolId: targetSchool?.id ?? null,
          planId: matchedPlan?.id ?? null,
          requestCode: `TRF-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
          installationId: newInstallationId,
          planCode: matchedPlan?.code ?? oldPayload.plan,
          durationDays: Math.max(1, remainingDays),
          clientDetails: `Transfer from ${deact.oldInstallationId} ${transferMarker}`,
          orderType: 'transfer',
          status: 'issued',
          licenseKeyHash: newHash,
          issuedLicenseKey: newKey,
          expiresAt,
          issuedAt: new Date(),
          issuedByUserId: req.auth!.userId,
        },
      });

      await tx.platformAuditLog.create({
        data: {
          actorUserId: req.auth!.userId,
          schoolId: targetSchool?.id ?? null,
          action: 'platform.license_transferred',
          metadata: {
            oldInstallationId: deact.oldInstallationId,
            newInstallationId,
            policy: transferPolicy,
            expiresAt: expiresAt.toISOString(),
          },
        },
      });
      return created;
    });

    res.status(201).json({
      license: record,
      licenseKey: newKey,
      oldInstallationId: deact.oldInstallationId,
      newInstallationId,
      plan: oldPayload.plan,
      policy: transferPolicy,
      expiresAt: expiresAt.toISOString(),
    });
  } catch (err) {
    next(err);
  }
});
