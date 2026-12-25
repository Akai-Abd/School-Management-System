import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import {
  buildDeactivationCode,
  buildSignedLicenseKey,
  getSchoolInstallationId,
  parseDeactivationCode,
  verifySignedLicenseKey,
} from '../src/lib/license.js';
import { prisma } from '../src/lib/prisma.js';
import { generateOpaqueToken, hashToken, SESSION_COOKIE_NAME } from '../src/middleware/auth.js';

let dbReady = false;
let planBasicId = '';
let planProId = '';
let schoolAId = '';
let schoolBId = '';
let superAdminId = '';
let adminAId = '';
let adminBId = '';
let superCookie = '';
let superCsrf = '';
let schoolACookie = '';
let schoolACsrf = '';
let schoolBCookie = '';
let schoolBCsrf = '';
let schoolASlug = '';
let prevWhatsappConfig: unknown = null;
let hadPrevWhatsappConfig = false;
const origMode = env.APP_MODE;

describe('WhatsApp Subscription & ECDSA P-256 License System', () => {
  beforeAll(async () => {
    env.APP_MODE = 'saas';
    try {
      await prisma.$queryRaw`SELECT 1`;
      dbReady = true;

      const existingWa = await prisma.systemSetting.findUnique({ where: { key: 'whatsapp_billing_config' } });
      if (existingWa) {
        hadPrevWhatsappConfig = true;
        prevWhatsappConfig = existingWa.value;
      }

      const suffix = `${Date.now()}`;
      schoolASlug = `wa-a-${suffix}`;

      const [planBasic, planPro, superUser, adminA, adminB, schoolA, schoolB] = await Promise.all([
        prisma.subscriptionPlan.create({
          data: {
            code: `WABASIC_${suffix}`,
            name: 'WA Basic',
            maxStudents: 50,
            maxStaff: 10,
            enabledModulesJson: ['students', 'staff'],
            priceMonthlyInr: 499,
          },
        }),
        prisma.subscriptionPlan.create({
          data: {
            code: `WAPRO_${suffix}`,
            name: 'WA Pro',
            maxStudents: 500,
            maxStaff: 100,
            enabledModulesJson: ['students', 'staff', 'fees', 'website'],
            priceMonthlyInr: 1499,
          },
        }),
        prisma.user.create({
          data: {
            email: `wa-super-${suffix}@school.local`,
            passwordHash: 'hash',
            fullName: 'WA Superadmin',
            isPlatformAdmin: true,
          },
        }),
        prisma.user.create({
          data: {
            email: `wa-admin-a-${suffix}@school.local`,
            passwordHash: 'hash',
            fullName: 'School A Admin',
          },
        }),
        prisma.user.create({
          data: {
            email: `wa-admin-b-${suffix}@school.local`,
            passwordHash: 'hash',
            fullName: 'School B Admin',
          },
        }),
        prisma.school.create({
          data: { name: `WA School A ${suffix}`, slug: schoolASlug },
        }),
        prisma.school.create({
          data: { name: `WA School B ${suffix}`, slug: `wa-b-${suffix}` },
        }),
      ]);

      planBasicId = planBasic.id;
      planProId = planPro.id;
      superAdminId = superUser.id;
      adminAId = adminA.id;
      adminBId = adminB.id;
      schoolAId = schoolA.id;
      schoolBId = schoolB.id;

      await prisma.schoolSubscription.create({
        data: { schoolId: schoolAId, planId: planBasicId, status: 'past_due' },
      });

      const [memA, memB, roleA, roleB] = await Promise.all([
        prisma.schoolMembership.create({ data: { schoolId: schoolAId, userId: adminAId } }),
        prisma.schoolMembership.create({ data: { schoolId: schoolBId, userId: adminBId } }),
        prisma.role.create({ data: { schoolId: schoolAId, key: 'school_admin', name: 'School Admin', isSystem: true } }),
        prisma.role.create({ data: { schoolId: schoolBId, key: 'school_admin', name: 'School Admin', isSystem: true } }),
      ]);

      await prisma.userRole.createMany({
        data: [
          { schoolMembershipId: memA.id, schoolId: schoolAId, roleId: roleA.id },
          { schoolMembershipId: memB.id, schoolId: schoolBId, roleId: roleB.id },
        ],
      });

      const superTok = generateOpaqueToken(16);
      const tokA = generateOpaqueToken(16);
      const tokB = generateOpaqueToken(16);
      superCsrf = generateOpaqueToken(12);
      schoolACsrf = generateOpaqueToken(12);
      schoolBCsrf = generateOpaqueToken(12);

      await prisma.session.createMany({
        data: [
          {
            userId: superAdminId,
            activeSchoolId: null,
            tokenHash: hashToken(superTok),
            csrfToken: superCsrf,
            expiresAt: new Date(Date.now() + 3600_000),
          },
          {
            userId: adminAId,
            activeSchoolId: schoolAId,
            tokenHash: hashToken(tokA),
            csrfToken: schoolACsrf,
            expiresAt: new Date(Date.now() + 3600_000),
          },
          {
            userId: adminBId,
            activeSchoolId: schoolBId,
            tokenHash: hashToken(tokB),
            csrfToken: schoolBCsrf,
            expiresAt: new Date(Date.now() + 3600_000),
          },
        ],
      });

      superCookie = `${SESSION_COOKIE_NAME}=${superTok}`;
      schoolACookie = `${SESSION_COOKIE_NAME}=${tokA}`;
      schoolBCookie = `${SESSION_COOKIE_NAME}=${tokB}`;
    } catch {
      dbReady = false;
    }
  });

  afterAll(async () => {
    env.APP_MODE = origMode;
    if (dbReady) {
      if (hadPrevWhatsappConfig) {
        await prisma.systemSetting.update({
          where: { key: 'whatsapp_billing_config' },
          data: { value: prevWhatsappConfig as object },
        });
      } else {
        await prisma.systemSetting.deleteMany({ where: { key: 'whatsapp_billing_config' } });
      }
      await prisma.subscriptionLicense.deleteMany({
        where: {
          OR: [
            { schoolId: { in: [schoolAId, schoolBId].filter(Boolean) } },
            { issuedByUserId: superAdminId },
          ],
        },
      });
      await prisma.platformAuditLog.deleteMany({ where: { actorUserId: superAdminId } });
      await prisma.auditLog.deleteMany({ where: { schoolId: { in: [schoolAId, schoolBId].filter(Boolean) } } });
      await prisma.session.deleteMany({
        where: { userId: { in: [superAdminId, adminAId, adminBId].filter(Boolean) } },
      });
      await prisma.userRole.deleteMany({ where: { schoolId: { in: [schoolAId, schoolBId].filter(Boolean) } } });
      await prisma.role.deleteMany({ where: { schoolId: { in: [schoolAId, schoolBId].filter(Boolean) } } });
      await prisma.schoolMembership.deleteMany({ where: { schoolId: { in: [schoolAId, schoolBId].filter(Boolean) } } });
      await prisma.schoolModule.deleteMany({ where: { schoolId: { in: [schoolAId, schoolBId].filter(Boolean) } } });
      await prisma.schoolSubscription.deleteMany({ where: { schoolId: { in: [schoolAId, schoolBId].filter(Boolean) } } });
      await prisma.school.deleteMany({ where: { id: { in: [schoolAId, schoolBId].filter(Boolean) } } });
      await prisma.user.deleteMany({ where: { id: { in: [superAdminId, adminAId, adminBId].filter(Boolean) } } });
      await prisma.subscriptionPlan.deleteMany({ where: { id: { in: [planBasicId, planProId].filter(Boolean) } } });
      await prisma.$disconnect();
    }
  });

  it('should sign, verify, reject tampered/expired/wrong-install keys, and parse ARS deactivation codes', () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const instId = getSchoolInstallationId('11111111-1111-1111-1111-111111111111');
    expect(instId).toMatch(/^SMS-INST(-[A-Z0-9]{4}){3}$/);

    const futureExpiry = Date.now() + 30 * 86_400_000;
    const key = buildSignedLicenseKey(
      { installationId: instId, expiry: futureExpiry, plan: 'PRO', clientDetails: 'Test School' },
      privateKey,
    );

    const ok = verifySignedLicenseKey(key, { publicKey, expectedInstallationId: instId });
    expect(ok.valid).toBe(true);
    expect(ok.status).toBe('valid');
    expect(ok.payload?.plan).toBe('PRO');

    const wrongInst = verifySignedLicenseKey(key, {
      publicKey,
      expectedInstallationId: 'ARS-INST-AAAA-BBBB-CCCC',
    });
    expect(wrongInst.valid).toBe(false);
    expect(wrongInst.status).toBe('installation_mismatch');

    const expired = verifySignedLicenseKey(key, {
      publicKey,
      expectedInstallationId: instId,
      nowMs: futureExpiry + 1000,
    });
    expect(expired.valid).toBe(false);
    expect(expired.status).toBe('expired');

    const decoded = JSON.parse(Buffer.from(key, 'base64').toString('utf8'));
    decoded.plan = 'ENTERPRISE';
    const tamperedKey = Buffer.from(JSON.stringify(decoded), 'utf8').toString('base64');
    const tampered = verifySignedLicenseKey(tamperedKey, { publicKey, expectedInstallationId: instId });
    expect(tampered.valid).toBe(false);
    expect(tampered.status).toBe('invalid_signature');

    const deactCode = buildDeactivationCode({ oldInstallationId: instId, oldLicenseKey: key });
    const parsedDeact = parseDeactivationCode(deactCode);
    expect(parsedDeact.oldInstallationId).toBe(instId);
    expect(parsedDeact.oldLicenseKey).toBe(key);

    const arsDeactCode = deactCode.replace(/^SMS-DEACT-/, 'ARS-DEACT-');
    expect(parseDeactivationCode(arsDeactCode).oldInstallationId).toBe(instId);
  });

  it('should execute full WhatsApp plan request -> platform license issue -> activation -> replay block -> deactivation -> transfer', async () => {
    if (!dbReady) return;
    const app = createApp();

    // 1. Platform configures WhatsApp billing number
    const cfgRes = await request(app)
      .put('/api/v1/platform/whatsapp-config')
      .set('Cookie', superCookie)
      .set('X-CSRF-Token', superCsrf)
      .send({
        whatsappNumber: '+919876543210',
        paymentInstructions: 'UPI: school@upi',
      });
    expect(cfgRes.status).toBe(200);
    expect(cfgRes.body.whatsappNumber).toBe('+919876543210');

    // 2. Public pricing page renders WhatsApp subscription links
    const pricingHtml = await request(app).get(`/public/${schoolASlug}/pricing`);
    expect(pricingHtml.status).toBe(200);
    expect(pricingHtml.text).toContain('https://wa.me/919876543210?text=');

    // 3. School A (currently past_due) selects Pro Plan for 6 Months via WhatsApp
    const waReq = await request(app)
      .post('/api/v1/billing/whatsapp-request')
      .set('Cookie', schoolACookie)
      .set('X-CSRF-Token', schoolACsrf)
      .send({
        planId: planProId,
        durationMonths: 6,
        contactPhone: '+919000011111',
      });
    expect(waReq.status).toBe(201);
    expect(waReq.body.request.requestCode).toMatch(/^WA-/);
    expect(Number(waReq.body.request.amountInr)).toBe(1499 * 6);
    expect(waReq.body.whatsappUrl).toContain('https://wa.me/919876543210?text=');

    const installA = waReq.body.installationId as string;

    // 4. Platform Admin issues signed ECDSA license key for the WhatsApp request
    const issueRes = await request(app)
      .post('/api/v1/platform/licenses/issue')
      .set('Cookie', superCookie)
      .set('X-CSRF-Token', superCsrf)
      .send({
        requestId: waReq.body.request.id,
        installationId: installA,
        planId: planProId,
        durationDays: 183,
      });
    expect(issueRes.status).toBe(201);
    const issuedKey = issueRes.body.licenseKey as string;
    expect(issuedKey.length).toBeGreaterThan(40);
    expect(issueRes.body.whatsappReplyUrl).toContain('https://wa.me/919000011111?text=');

    // 5. Security: School A's billing GET never leaks issuedLicenseKey
    const subGet = await request(app).get('/api/v1/billing/subscription').set('Cookie', schoolACookie);
    expect(subGet.status).toBe(200);
    expect(JSON.stringify(subGet.body)).not.toContain(issuedKey);

    // 6. Security: School B cannot activate School A's key
    const crossActivate = await request(app)
      .post('/api/v1/billing/license/activate')
      .set('Cookie', schoolBCookie)
      .set('X-CSRF-Token', schoolBCsrf)
      .send({ licenseKey: issuedKey });
    expect(crossActivate.status).toBe(400);

    // 7. Concurrent activation of the same key: exactly one succeeds (200) and one is rejected (409), no 500
    const [act1, act2] = await Promise.all([
      request(app)
        .post('/api/v1/billing/license/activate')
        .set('Cookie', schoolACookie)
        .set('X-CSRF-Token', schoolACsrf)
        .send({ licenseKey: issuedKey }),
      request(app)
        .post('/api/v1/billing/license/activate')
        .set('Cookie', schoolACookie)
        .set('X-CSRF-Token', schoolACsrf)
        .send({ licenseKey: issuedKey }),
    ]);
    expect([act1.status, act2.status].sort()).toEqual([200, 409]);

    const settingsAfter = await request(app).get('/api/v1/settings').set('Cookie', schoolACookie);
    expect(settingsAfter.status).toBe(200);

    const feesMod = await prisma.schoolModule.findUnique({
      where: { schoolId_moduleKey: { schoolId: schoolAId, moduleKey: 'fees' } },
    });
    expect(feesMod?.isEnabled).toBe(true);

    // 8. Replay protection: re-activating the same key is rejected
    const replayRes = await request(app)
      .post('/api/v1/billing/license/activate')
      .set('Cookie', schoolACookie)
      .set('X-CSRF-Token', schoolACsrf)
      .send({ licenseKey: issuedKey });
    expect(replayRes.status).toBe(409);

    // 9. Unsigned/forged deactivation code is rejected by transfer
    const installB = getSchoolInstallationId(schoolBId);
    const forgedDeact = buildDeactivationCode({ oldInstallationId: installA, oldLicenseKey: issuedKey });
    const forgedTransfer = await request(app)
      .post('/api/v1/platform/licenses/transfer')
      .set('Cookie', superCookie)
      .set('X-CSRF-Token', superCsrf)
      .send({ deactivationCode: forgedDeact, newInstallationId: installB, transferPolicy: 'keep' });
    expect(forgedTransfer.status).toBe(400);

    // Deactivate on School A -> generates signed SMS-DEACT-... and revokes old key
    const deactRes = await request(app)
      .post('/api/v1/billing/license/deactivate')
      .set('Cookie', schoolACookie)
      .set('X-CSRF-Token', schoolACsrf);
    expect(deactRes.status).toBe(200);
    const deactivationCode = deactRes.body.deactivationCode as string;
    expect(deactivationCode.startsWith('SMS-DEACT-')).toBe(true);

    const reactivateOld = await request(app)
      .post('/api/v1/billing/license/activate')
      .set('Cookie', schoolACookie)
      .set('X-CSRF-Token', schoolACsrf)
      .send({ licenseKey: issuedKey });
    expect(reactivateOld.status).toBe(400);

    // 10. Concurrent platform transfer: only one replacement succeeds (201) and the other gets 409
    const [trf1, trf2] = await Promise.all([
      request(app)
        .post('/api/v1/platform/licenses/transfer')
        .set('Cookie', superCookie)
        .set('X-CSRF-Token', superCsrf)
        .send({ deactivationCode, newInstallationId: installB, transferPolicy: 'keep' }),
      request(app)
        .post('/api/v1/platform/licenses/transfer')
        .set('Cookie', superCookie)
        .set('X-CSRF-Token', superCsrf)
        .send({ deactivationCode, newInstallationId: installB, transferPolicy: 'keep' }),
    ]);
    expect([trf1.status, trf2.status].sort()).toEqual([201, 409]);
    const replacementKey = (trf1.status === 201 ? trf1.body.licenseKey : trf2.body.licenseKey) as string;

    // Duplicate transfer using same deactivation code is rejected
    const dupTransfer = await request(app)
      .post('/api/v1/platform/licenses/transfer')
      .set('Cookie', superCookie)
      .set('X-CSRF-Token', superCsrf)
      .send({
        deactivationCode,
        newInstallationId: installB,
        transferPolicy: 'reset',
      });
    expect(dupTransfer.status).toBe(409);

    // School B activates the replacement key
    const actB = await request(app)
      .post('/api/v1/billing/license/activate')
      .set('Cookie', schoolBCookie)
      .set('X-CSRF-Token', schoolBCsrf)
      .send({ licenseKey: replacementKey });
    expect(actB.status).toBe(200);
    expect(actB.body.activated).toBe(true);
  });
});
