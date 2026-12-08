import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { forTenant, prisma } from '../src/lib/prisma.js';
import { seedDefaultRolesForSchool } from '../src/lib/rbacSeed.js';
import { generateTotpAt, generateTotpSecret } from '../src/lib/totp.js';
import { escapeSpreadsheetCell } from '../src/modules/reports/reports.routes.js';
import { sanitizeRichHtml } from '../src/modules/website/website.template.js';

let dbReady = false;
const createdSchoolIds: string[] = [];
const createdUserIds: string[] = [];

async function loginCookie(app: ReturnType<typeof createApp>, email: string, password: string, totpCode?: string) {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ email, password, ...(totpCode ? { totpCode } : {}) });
  return {
    res,
    cookie: res.headers['set-cookie']?.[0]?.split(';')[0] ?? '',
    csrf: res.body?.csrfToken as string,
  };
}

describe('Audit security & concurrency regression fixes', () => {
  beforeAll(async () => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      dbReady = true;
    } catch {
      dbReady = false;
    }
  });

  afterAll(async () => {
    if (dbReady) {
      if (createdSchoolIds.length > 0) {
        await prisma.supportAccessGrant.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.notificationDelivery.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.notification.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.examAnswer.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.examAttempt.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.onlineExamQuestion.deleteMany({ where: { onlineExam: { schoolId: { in: createdSchoolIds } } } });
        await prisma.onlineExam.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.questionOption.deleteMany({ where: { question: { schoolId: { in: createdSchoolIds } } } });
        await prisma.question.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.questionBank.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.financialEvent.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.paymentAllocation.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.payment.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.invoiceItem.deleteMany({ where: { invoice: { schoolId: { in: createdSchoolIds } } } });
        await prisma.invoice.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.feeType.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.student.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.subject.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.schoolClass.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.academicYear.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.documentSequence.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.userRole.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.rolePermission.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.role.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.schoolMembership.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.schoolModule.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.schoolSetting.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.school.deleteMany({ where: { id: { in: createdSchoolIds } } });
      }
      if (createdUserIds.length > 0) {
        await prisma.session.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.mfaRecoveryCode.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.userMfaMethod.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
    }
    await prisma.$disconnect();
  });

  it('should sanitize nested XSS, entity-encoded javascript URIs, base/form tags, and Excel formulas', () => {
    const dirty =
      '<scr<script></script>ipt>alert(1)</script><base href="https://evil.com"><form action="https://phish.test">Phish</form><a href="jav&#x61;script:alert(1)">Bad</a>';
    const clean = sanitizeRichHtml(dirty);
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('<base');
    expect(clean).not.toContain('<form');
    expect(clean).toContain('href="#blocked"');

    expect(escapeSpreadsheetCell('=CMD("calc")')).toBe("'=CMD(\"calc\")");
    expect(escapeSpreadsheetCell('+1+2')).toBe("'+1+2");
    expect(escapeSpreadsheetCell('-10')).toBe("'-10");
    expect(escapeSpreadsheetCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(escapeSpreadsheetCell('Aarav Sharma')).toBe('Aarav Sharma');
  });

  it('should prevent cross-tenant update/delete in forTenant() before mutating rows', async () => {
    if (!dbReady) return;
    const suffix = `ft-${Date.now()}`;
    const [sA, sB] = await Promise.all([
      prisma.school.create({ data: { name: `FT A ${suffix}`, slug: `ft-a-${suffix}` } }),
      prisma.school.create({ data: { name: `FT B ${suffix}`, slug: `ft-b-${suffix}` } }),
    ]);
    createdSchoolIds.push(sA.id, sB.id);

    const dbA = forTenant(sA.id);
    const dbB = forTenant(sB.id);

    const studentB = await dbB.student.create({
      data: {
        schoolId: sB.id,
        admissionNumber: 'FT-001',
        firstName: 'Original',
        lastName: 'Name',
        dateOfBirth: new Date('2015-01-01'),
        gender: 'female',
      },
    });

    await expect(
      dbA.student.update({ where: { id: studentB.id }, data: { firstName: 'Hacked' } }),
    ).rejects.toThrow();
    await expect(dbA.student.delete({ where: { id: studentB.id } })).rejects.toThrow();

    const untouched = await prisma.student.findUnique({ where: { id: studentB.id } });
    expect(untouched?.firstName).toBe('Original');
  });

  it('should block student access to online-exam banks, other attempts, and school-wide deliveries', async () => {
    if (!dbReady) return;
    const app = createApp();
    const suffix = `oe-${Date.now()}`;
    const password = 'AuditPassword123!';
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    const allPerms = await prisma.permission.findMany();

    const school = await prisma.school.create({ data: { name: `OE ${suffix}`, slug: `oe-${suffix}` } });
    createdSchoolIds.push(school.id);
    await prisma.schoolSetting.create({ data: { schoolId: school.id } });
    await seedDefaultRolesForSchool(prisma, school.id, allPerms);

    const studentRole = await prisma.role.findFirstOrThrow({ where: { schoolId: school.id, key: 'student' } });
    const [user1, user2] = await Promise.all([
      prisma.user.create({ data: { email: `st1-${suffix}@test.local`, fullName: 'Student One', passwordHash } }),
      prisma.user.create({ data: { email: `st2-${suffix}@test.local`, fullName: 'Student Two', passwordHash } }),
    ]);
    createdUserIds.push(user1.id, user2.id);

    const [m1, m2] = await Promise.all([
      prisma.schoolMembership.create({ data: { schoolId: school.id, userId: user1.id } }),
      prisma.schoolMembership.create({ data: { schoolId: school.id, userId: user2.id } }),
    ]);
    await prisma.userRole.createMany({
      data: [
        { schoolMembershipId: m1.id, schoolId: school.id, roleId: studentRole.id },
        { schoolMembershipId: m2.id, schoolId: school.id, roleId: studentRole.id },
      ],
    });

    const [st1, st2] = await Promise.all([
      prisma.student.create({
        data: { schoolId: school.id, userId: user1.id, admissionNumber: 'S1', firstName: 'Stu', lastName: 'One', dateOfBirth: new Date('2012-01-01'), gender: 'male' },
      }),
      prisma.student.create({
        data: { schoolId: school.id, userId: user2.id, admissionNumber: 'S2', firstName: 'Stu', lastName: 'Two', dateOfBirth: new Date('2012-01-01'), gender: 'female' },
      }),
    ]);

    const year = await prisma.academicYear.create({
      data: { schoolId: school.id, name: '2026', startDate: new Date('2026-01-01'), endDate: new Date('2026-12-31'), isCurrent: true },
    });
    const cls = await prisma.schoolClass.create({ data: { schoolId: school.id, name: 'G10' } });
    const subj = await prisma.subject.create({ data: { schoolId: school.id, name: 'Math', code: `M-${suffix}` } });
    const bank = await prisma.questionBank.create({ data: { schoolId: school.id, subjectId: subj.id, name: 'Secret Bank' } });
    const q = await prisma.question.create({
      data: {
        schoolId: school.id,
        bankId: bank.id,
        questionType: 'mcq',
        prompt: '2+2?',
        marks: 5,
        options: { create: [{ label: '4', isCorrect: true }, { label: '5', isCorrect: false }] },
      },
    });
    const exam = await prisma.onlineExam.create({
      data: {
        schoolId: school.id,
        academicYearId: year.id,
        classId: cls.id,
        subjectId: subj.id,
        title: 'Quiz 1',
        durationMinutes: 30,
        startsAt: new Date(Date.now() - 60_000),
        endsAt: new Date(Date.now() + 3_600_000),
        questions: { create: [{ questionId: q.id, sortOrder: 0 }] },
      },
    });
    const attempt2 = await prisma.examAttempt.create({
      data: { schoolId: school.id, onlineExamId: exam.id, studentId: st2.id, expiresAt: new Date(Date.now() + 3_600_000) },
    });

    await prisma.notificationDelivery.create({
      data: { schoolId: school.id, notificationId: '00000000-0000-0000-0000-000000000001', channel: 'email', recipient: 'other-parent@secret.local', status: 'sent' },
    });

    const st1Auth = await loginCookie(app, user1.email, password);
    expect(st1Auth.res.status).toBe(200);

    // 1. Student cannot read question banks / answer keys
    expect((await request(app).get('/api/v1/online-exams/banks').set('Cookie', st1Auth.cookie)).status).toBe(403);

    // 2. Student cannot see other student's exam attempt
    const examsRes = await request(app).get('/api/v1/online-exams').set('Cookie', st1Auth.cookie);
    expect(examsRes.status).toBe(200);
    expect(examsRes.body.items[0].attempts).toHaveLength(0);

    // 3. Student 1 cannot answer or submit Student 2's attempt
    const hijackAns = await request(app)
      .put(`/api/v1/online-exams/attempts/${attempt2.id}/answers`)
      .set('Cookie', st1Auth.cookie)
      .set('X-CSRF-Token', st1Auth.csrf)
      .send({ questionId: q.id, selectedOptionIds: [] });
    expect(hijackAns.status).toBe(403);

    const hijackSubmit = await request(app)
      .post(`/api/v1/online-exams/attempts/${attempt2.id}/submit`)
      .set('Cookie', st1Auth.cookie)
      .set('X-CSRF-Token', st1Auth.csrf);
    expect(hijackSubmit.status).toBe(403);

    // 4. Student 1 cannot read other users' notification deliveries
    const notifRes = await request(app).get('/api/v1/notifications').set('Cookie', st1Auth.cookie);
    expect(notifRes.status).toBe(200);
    expect(notifRes.body.deliveries).toHaveLength(0);
    expect(st1.id).toBeDefined();
  });

  it('should enforce account lockout on repeated invalid MFA attempts and support grant switching', async () => {
    if (!dbReady) return;
    const app = createApp();
    const suffix = `mfa-${Date.now()}`;
    const password = 'AuditPassword123!';
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    const secret = generateTotpSecret();
    const validCode = generateTotpAt(secret);
    const badCode = validCode === '000000' ? '111111' : '000000';

    const school = await prisma.school.create({ data: { name: `MFA ${suffix}`, slug: `mfa-${suffix}` } });
    createdSchoolIds.push(school.id);
    await prisma.schoolSetting.create({ data: { schoolId: school.id } });

    const adminUser = await prisma.user.create({
      data: { email: `mfa-${suffix}@test.local`, fullName: 'Platform Admin', passwordHash, isPlatformAdmin: true },
    });
    createdUserIds.push(adminUser.id);
    await prisma.userMfaMethod.create({ data: { userId: adminUser.id, secret, isActive: true, verifiedAt: new Date() } });

    for (let i = 0; i < 5; i++) {
      const fail = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: adminUser.email, password, totpCode: badCode });
      expect(fail.status).toBe(401);
    }

    const locked = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: adminUser.email, password, totpCode: validCode });
    expect(locked.status).toBe(429);

    // Clean login failures for this synthetic user so we can test SupportAccessGrant
    await prisma.loginAttempt.deleteMany({ where: { email: adminUser.email } });
    const prevMode = env.APP_MODE;
    env.APP_MODE = 'saas';
    try {
      const auth = await loginCookie(app, adminUser.email, password, generateTotpAt(secret));
      expect(auth.res.status).toBe(200);

      // Without grant, switch-school fails
      const deniedSwitch = await request(app)
        .post('/api/v1/auth/switch-school')
        .set('Cookie', auth.cookie)
        .set('X-CSRF-Token', auth.csrf)
        .send({ schoolId: school.id });
      expect(deniedSwitch.status).toBe(403);

      // Grant support access and verify switch-school succeeds
      const grantRes = await request(app)
        .post(`/api/v1/platform/schools/${school.id}/support-grant`)
        .set('Cookie', auth.cookie)
        .set('X-CSRF-Token', auth.csrf)
        .send({ reason: 'Investigating fee issue', durationMinutes: 30 });
      expect(grantRes.status).toBe(201);

      const okSwitch = await request(app)
        .post('/api/v1/auth/switch-school')
        .set('Cookie', auth.cookie)
        .set('X-CSRF-Token', auth.csrf)
        .send({ schoolId: school.id });
      expect(okSwitch.status).toBe(200);
      expect(okSwitch.body.activeSchoolId).toBe(school.id);

      const settingsRes = await request(app).get('/api/v1/settings').set('Cookie', auth.cookie);
      expect(settingsRes.status).toBe(200);
    } finally {
      env.APP_MODE = prevMode;
    }
  });

  it('should prevent lost invoice paidAmount updates on concurrent fee payments', async () => {
    if (!dbReady) return;
    const app = createApp();
    const suffix = `fee-${Date.now()}`;
    const password = 'AuditPassword123!';
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    const allPerms = await prisma.permission.findMany();

    const school = await prisma.school.create({ data: { name: `Fee ${suffix}`, slug: `fee-${suffix}` } });
    createdSchoolIds.push(school.id);
    await prisma.schoolSetting.create({ data: { schoolId: school.id } });
    await prisma.documentSequence.create({
      data: { schoolId: school.id, docType: 'receipt', scopeKey: 'default', prefix: 'RCP-', nextNumber: 1 },
    });
    const adminRoleId = await seedDefaultRolesForSchool(prisma, school.id, allPerms);
    const admin = await prisma.user.create({ data: { email: `fee-${suffix}@test.local`, fullName: 'Cashier', passwordHash } });
    createdUserIds.push(admin.id);
    const membership = await prisma.schoolMembership.create({ data: { schoolId: school.id, userId: admin.id } });
    await prisma.userRole.create({ data: { schoolMembershipId: membership.id, schoolId: school.id, roleId: adminRoleId } });

    const year = await prisma.academicYear.create({
      data: { schoolId: school.id, name: '2026', startDate: new Date('2026-01-01'), endDate: new Date('2026-12-31'), isCurrent: true },
    });
    const student = await prisma.student.create({
      data: { schoolId: school.id, admissionNumber: 'F1', firstName: 'Fee', lastName: 'Kid', dateOfBirth: new Date('2015-01-01'), gender: 'male' },
    });
    const feeType = await prisma.feeType.create({ data: { schoolId: school.id, name: 'Tuition', code: `T-${suffix}` } });
    const invoice = await prisma.invoice.create({
      data: {
        schoolId: school.id,
        studentId: student.id,
        academicYearId: year.id,
        invoiceNumber: `INV-${suffix}`,
        dueDate: new Date('2026-05-01'),
        totalAmount: 1000,
        discountAmount: 0,
        paidAmount: 0,
        status: 'unpaid',
        items: { create: [{ feeTypeId: feeType.id, description: 'Tuition', amount: 1000 }] },
      },
    });

    const auth = await loginCookie(app, admin.email, password);
    expect(auth.res.status).toBe(200);

    const payload = {
      studentId: student.id,
      paymentDate: '2026-04-01',
      amount: 600,
      mode: 'cash',
      allocations: [{ invoiceId: invoice.id, amount: 600 }],
    };

    const [r1, r2] = await Promise.all([
      request(app).post('/api/v1/fees/payments').set('Cookie', auth.cookie).set('X-CSRF-Token', auth.csrf).send(payload),
      request(app).post('/api/v1/fees/payments').set('Cookie', auth.cookie).set('X-CSRF-Token', auth.csrf).send(payload),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 400]);

    const updatedInv = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(Number(updatedInv.paidAmount)).toBe(600);
  });
});
