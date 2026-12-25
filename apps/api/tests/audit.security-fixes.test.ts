import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { Prisma } from '@prisma/client';
import { env } from '../src/config/env.js';
import { errorHandler } from '../src/lib/errors.js';
import { forTenant, prisma } from '../src/lib/prisma.js';
import { resolveFailedDeliveryStatus } from '../src/lib/queue.js';
import { seedDefaultRolesForSchool } from '../src/lib/rbacSeed.js';
import { generateTotpAt, generateTotpSecret } from '../src/lib/totp.js';
import { generateOpaqueToken, hashToken } from '../src/middleware/auth.js';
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
        await prisma.message.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.notificationDelivery.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.notification.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.payslip.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.payrollRun.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.journalEntryLine.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.journalEntry.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.account.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.admissionApplication.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.paymentRefund.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.studentGuardian.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.guardian.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.studentEnrollment.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.section.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
        await prisma.staff.deleteMany({ where: { schoolId: { in: createdSchoolIds } } });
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

  it('should prevent concurrent double-post/reverse/refund/convert/reset races and preserve active MFA recovery codes', async () => {
    if (!dbReady) return;
    const app = createApp();
    const suffix = `race-${Date.now()}`;
    const password = 'AuditPassword123!';
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    const allPerms = await prisma.permission.findMany();

    const school = await prisma.school.create({ data: { name: `Race ${suffix}`, slug: `race-${suffix}` } });
    createdSchoolIds.push(school.id);
    await prisma.schoolSetting.create({ data: { schoolId: school.id } });
    await prisma.documentSequence.createMany({
      data: [
        { schoolId: school.id, docType: 'journal', scopeKey: 'default', prefix: 'JRN-', nextNumber: 1 },
        { schoolId: school.id, docType: 'admission', scopeKey: 'default', prefix: 'ADM-', nextNumber: 1 },
        { schoolId: school.id, docType: 'receipt', scopeKey: 'default', prefix: 'RCP-', nextNumber: 1 },
      ],
    });
    const adminRoleId = await seedDefaultRolesForSchool(prisma, school.id, allPerms);
    const [admin1, admin2] = await Promise.all([
      prisma.user.create({ data: { email: `race1-${suffix}@test.local`, fullName: 'Admin One', passwordHash } }),
      prisma.user.create({ data: { email: `race2-${suffix}@test.local`, fullName: 'Admin Two', passwordHash } }),
    ]);
    createdUserIds.push(admin1.id, admin2.id);
    const [m1, m2] = await Promise.all([
      prisma.schoolMembership.create({ data: { schoolId: school.id, userId: admin1.id } }),
      prisma.schoolMembership.create({ data: { schoolId: school.id, userId: admin2.id } }),
    ]);
    await prisma.userRole.createMany({
      data: [
        { schoolMembershipId: m1.id, schoolId: school.id, roleId: adminRoleId },
        { schoolMembershipId: m2.id, schoolId: school.id, roleId: adminRoleId },
      ],
    });
    const auth1 = await loginCookie(app, admin1.email, password);
    const auth2 = await loginCookie(app, admin2.email, password);

    // 1. Concurrent payroll post creates only 1 journal entry
    const [expAcc, payAcc] = await Promise.all([
      prisma.account.create({ data: { schoolId: school.id, code: '5100', name: 'Salaries Exp', type: 'expense' } }),
      prisma.account.create({ data: { schoolId: school.id, code: '2100', name: 'Salaries Pay', type: 'liability' } }),
    ]);
    const run = await prisma.payrollRun.create({
      data: { schoolId: school.id, month: '2026-11', status: 'draft', totalGross: 1000, totalDeductions: 0, totalNet: 1000, createdByUserId: admin1.id },
    });
    const [pr1, pr2] = await Promise.all([
      request(app).post(`/api/v1/payroll/runs/${run.id}/post`).set('Cookie', auth1.cookie).set('X-CSRF-Token', auth1.csrf).send({ expenseAccountId: expAcc.id, payableAccountId: payAcc.id }),
      request(app).post(`/api/v1/payroll/runs/${run.id}/post`).set('Cookie', auth1.cookie).set('X-CSRF-Token', auth1.csrf).send({ expenseAccountId: expAcc.id, payableAccountId: payAcc.id }),
    ]);
    expect([pr1.status, pr2.status].sort()).toEqual([200, 409]);

    // 2. Concurrent journal reversal creates only 1 reversal entry
    const journalRes = await request(app)
      .post('/api/v1/accounting/journals')
      .set('Cookie', auth1.cookie)
      .set('X-CSRF-Token', auth1.csrf)
      .send({
        entryDate: '2026-11-10',
        description: 'Race JE',
        lines: [
          { accountId: expAcc.id, debit: 500, credit: 0 },
          { accountId: payAcc.id, debit: 0, credit: 500 },
        ],
      });
    expect(journalRes.status).toBe(201);
    const [rev1, rev2] = await Promise.all([
      request(app).post(`/api/v1/accounting/journals/${journalRes.body.id}/reverse`).set('Cookie', auth1.cookie).set('X-CSRF-Token', auth1.csrf),
      request(app).post(`/api/v1/accounting/journals/${journalRes.body.id}/reverse`).set('Cookie', auth1.cookie).set('X-CSRF-Token', auth1.csrf),
    ]);
    expect([rev1.status, rev2.status].sort()).toEqual([201, 400]);

    // 3. Concurrent admission convert creates only 1 student
    const year = await prisma.academicYear.create({
      data: { schoolId: school.id, name: '2026', startDate: new Date('2026-01-01'), endDate: new Date('2026-12-31'), isCurrent: true },
    });
    const cls = await prisma.schoolClass.create({ data: { schoolId: school.id, name: 'G1', code: 'G1' } });
    const sec = await prisma.section.create({ data: { schoolId: school.id, classId: cls.id, name: 'A' } });
    const appRow = await prisma.admissionApplication.create({
      data: { schoolId: school.id, classId: cls.id, studentName: 'Twin Test', dateOfBirth: new Date('2015-01-01'), guardianName: 'Parent', phone: '9000000001', email: 'p@test.local' },
    });
    const [cv1, cv2] = await Promise.all([
      request(app).post(`/api/v1/website/admissions/${appRow.id}/convert`).set('Cookie', auth1.cookie).set('X-CSRF-Token', auth1.csrf).send({ academicYearId: year.id, classId: cls.id, sectionId: sec.id }),
      request(app).post(`/api/v1/website/admissions/${appRow.id}/convert`).set('Cookie', auth1.cookie).set('X-CSRF-Token', auth1.csrf).send({ academicYearId: year.id, classId: cls.id, sectionId: sec.id }),
    ]);
    expect([cv1.status, cv2.status].sort()).toEqual([201, 409]);

    // 4. Concurrent refund request & refund decide
    const stu = await prisma.student.findFirstOrThrow({ where: { schoolId: school.id } });
    const payment = await prisma.payment.create({
      data: { schoolId: school.id, studentId: stu.id, receiptNumber: `RCP-REF-${suffix}`, paymentDate: new Date('2026-11-01'), amount: 500, mode: 'cash', createdByUserId: admin1.id },
    });
    const [rq1, rq2] = await Promise.all([
      request(app).post('/api/v1/fees/refunds').set('Cookie', auth1.cookie).set('X-CSRF-Token', auth1.csrf).send({ paymentId: payment.id, amount: 500, reason: 'Overpaid' }),
      request(app).post('/api/v1/fees/refunds').set('Cookie', auth1.cookie).set('X-CSRF-Token', auth1.csrf).send({ paymentId: payment.id, amount: 500, reason: 'Overpaid' }),
    ]);
    expect([rq1.status, rq2.status].sort()).toEqual([201, 400]);
    const refundId = (rq1.status === 201 ? rq1.body.id : rq2.body.id) as string;
    const [dc1, dc2] = await Promise.all([
      request(app).patch(`/api/v1/fees/refunds/${refundId}/decide`).set('Cookie', auth2.cookie).set('X-CSRF-Token', auth2.csrf).send({ decision: 'approved' }),
      request(app).patch(`/api/v1/fees/refunds/${refundId}/decide`).set('Cookie', auth2.cookie).set('X-CSRF-Token', auth2.csrf).send({ decision: 'approved' }),
    ]);
    expect([dc1.status, dc2.status].sort()).toEqual([200, 400]);

    // 5. Concurrent password reset token use
    const rawReset = generateOpaqueToken(24);
    await prisma.passwordResetToken.create({
      data: { userId: admin1.id, tokenHash: hashToken(rawReset), expiresAt: new Date(Date.now() + 60_000) },
    });
    const [rs1, rs2] = await Promise.all([
      request(app).post('/api/v1/auth/reset-password').send({ token: rawReset, newPassword: 'NewStrongPassword1!' }),
      request(app).post('/api/v1/auth/reset-password').send({ token: rawReset, newPassword: 'NewStrongPassword2!' }),
    ]);
    expect([rs1.status, rs2.status].sort()).toEqual([200, 400]);

    // 6. Calling /mfa/setup while MFA is already active must NOT wipe existing recovery codes
    const secret = generateTotpSecret();
    await prisma.userMfaMethod.create({ data: { userId: admin2.id, secret, isActive: true, verifiedAt: new Date() } });
    await prisma.mfaRecoveryCode.create({ data: { userId: admin2.id, codeHash: hashToken('KEEPME1234') } });
    const setupRes = await request(app).post('/api/v1/auth/mfa/setup').set('Cookie', auth2.cookie).set('X-CSRF-Token', auth2.csrf);
    expect(setupRes.status).toBe(200);
    const kept = await prisma.mfaRecoveryCode.findFirst({ where: { userId: admin2.id, codeHash: hashToken('KEEPME1234'), usedAt: null } });
    expect(kept).not.toBeNull();
  });

  it('should block cross-tenant notifications/messages and resolve phone numbers for SMS dispatch', async () => {
    if (!dbReady) return;
    const app = createApp();
    const suffix = `notif-${Date.now()}`;
    const password = 'AuditPassword123!';
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    const allPerms = await prisma.permission.findMany();

    const [s1, s2] = await Promise.all([
      prisma.school.create({ data: { name: `NS1 ${suffix}`, slug: `ns1-${suffix}` } }),
      prisma.school.create({ data: { name: `NS2 ${suffix}`, slug: `ns2-${suffix}` } }),
    ]);
    createdSchoolIds.push(s1.id, s2.id);
    const [r1, r2] = await Promise.all([
      seedDefaultRolesForSchool(prisma, s1.id, allPerms),
      seedDefaultRolesForSchool(prisma, s2.id, allPerms),
    ]);
    const [u1, u2] = await Promise.all([
      prisma.user.create({ data: { email: `n1-${suffix}@test.local`, fullName: 'S1 Admin', passwordHash } }),
      prisma.user.create({ data: { email: `n2-${suffix}@test.local`, fullName: 'S2 User', passwordHash } }),
    ]);
    createdUserIds.push(u1.id, u2.id);
    const [mem1, mem2] = await Promise.all([
      prisma.schoolMembership.create({ data: { schoolId: s1.id, userId: u1.id } }),
      prisma.schoolMembership.create({ data: { schoolId: s2.id, userId: u2.id } }),
    ]);
    await prisma.userRole.createMany({
      data: [
        { schoolMembershipId: mem1.id, schoolId: s1.id, roleId: r1 },
        { schoolMembershipId: mem2.id, schoolId: s2.id, roleId: r2 },
      ],
    });
    await prisma.staff.create({
      data: { schoolId: s1.id, userId: u1.id, employeeCode: `EMP-N-${suffix}`, fullName: 'S1 Admin', phone: '+919876543211', joiningDate: new Date('2025-01-01') },
    });

    const auth1 = await loginCookie(app, u1.email, password);

    const crossDispatch = await request(app)
      .post('/api/v1/notifications/dispatch')
      .set('Cookie', auth1.cookie)
      .set('X-CSRF-Token', auth1.csrf)
      .send({ recipientUserIds: [u2.id], title: 'Spam', body: 'Cross-tenant', channel: 'in_app' });
    expect(crossDispatch.status).toBe(400);

    const crossMsg = await request(app)
      .post('/api/v1/notifications/messages')
      .set('Cookie', auth1.cookie)
      .set('X-CSRF-Token', auth1.csrf)
      .send({ recipientUserId: u2.id, subject: 'Hi', body: 'Cross-tenant' });
    expect(crossMsg.status).toBe(400);

    const smsDispatch = await request(app)
      .post('/api/v1/notifications/dispatch')
      .set('Cookie', auth1.cookie)
      .set('X-CSRF-Token', auth1.csrf)
      .send({ recipientUserIds: [u1.id], title: 'Test', body: 'SMS test', channel: 'sms' });
    expect(smsDispatch.status).toBe(201);
    const delivery = await prisma.notificationDelivery.findFirst({
      where: { schoolId: s1.id, channel: 'sms', notificationId: smsDispatch.body.items[0].notificationId },
    });
    expect(delivery?.recipient).toBe('+919876543211');
  });

  it('should map Prisma errors to 400/404/409, block cross-school staff userId, block activated license overwrite, and enforce exam grading bounds', async () => {
    // 1. Prisma error mapping in errorHandler
    const invokeErr = (code: string) => {
      let statusCode = 0;
      let body: { error?: { code?: string } } = {};
      const res = {
        status: (s: number) => {
          statusCode = s;
          return res;
        },
        json: (b: typeof body) => {
          body = b;
          return res;
        },
      };
      const err = new Prisma.PrismaClientKnownRequestError('db error', { code, clientVersion: '6.4.1' });
      errorHandler(err, { requestId: 'r1' } as never, res as never, () => undefined);
      return { statusCode, code: body.error?.code };
    };
    expect(invokeErr('P2002').statusCode).toBe(409);
    expect(invokeErr('P2025').statusCode).toBe(404);
    expect(invokeErr('P2023').statusCode).toBe(400);
    expect(resolveFailedDeliveryStatus(1, 3)).toBe('queued');
    expect(resolveFailedDeliveryStatus(2, 3)).toBe('queued');
    expect(resolveFailedDeliveryStatus(3, 3)).toBe('failed');

    if (!dbReady) return;
    const app = createApp();
    const suffix = `sf-${Date.now()}`;
    const password = 'AuditPassword123!';
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
    const allPerms = await prisma.permission.findMany();

    const [s1, s2] = await Promise.all([
      prisma.school.create({ data: { name: `SF1 ${suffix}`, slug: `sf1-${suffix}` } }),
      prisma.school.create({ data: { name: `SF2 ${suffix}`, slug: `sf2-${suffix}` } }),
    ]);
    createdSchoolIds.push(s1.id, s2.id);
    await prisma.documentSequence.create({
      data: { schoolId: s1.id, docType: 'employee', scopeKey: 'default', prefix: 'EMP-', nextNumber: 1 },
    });
    const [r1, r2] = await Promise.all([
      seedDefaultRolesForSchool(prisma, s1.id, allPerms),
      seedDefaultRolesForSchool(prisma, s2.id, allPerms),
    ]);
    const [admin1, otherUser, stuUser] = await Promise.all([
      prisma.user.create({ data: { email: `sf1-${suffix}@test.local`, fullName: 'SF1 Admin', passwordHash } }),
      prisma.user.create({ data: { email: `sf2-${suffix}@test.local`, fullName: 'SF2 User', passwordHash } }),
      prisma.user.create({ data: { email: `sfstu-${suffix}@test.local`, fullName: 'SF Stu', passwordHash } }),
    ]);
    createdUserIds.push(admin1.id, otherUser.id, stuUser.id);
    const [m1, m2] = await Promise.all([
      prisma.schoolMembership.create({ data: { schoolId: s1.id, userId: admin1.id } }),
      prisma.schoolMembership.create({ data: { schoolId: s2.id, userId: otherUser.id } }),
    ]);
    await prisma.userRole.createMany({
      data: [
        { schoolMembershipId: m1.id, schoolId: s1.id, roleId: r1 },
        { schoolMembershipId: m2.id, schoolId: s2.id, roleId: r2 },
      ],
    });
    const auth1 = await loginCookie(app, admin1.email, password);

    // 2. Staff creation rejects userId from another school
    const badStaff = await request(app)
      .post('/api/v1/staff')
      .set('Cookie', auth1.cookie)
      .set('X-CSRF-Token', auth1.csrf)
      .send({ fullName: 'Cross Staff', joiningDate: '2026-01-01', userId: otherUser.id });
    expect(badStaff.status).toBe(400);

    // 3. Online exam evaluation rejects marks > max and keeps 'submitted' while another answer is ungraded
    const year = await prisma.academicYear.create({
      data: { schoolId: s1.id, name: '2026', startDate: new Date('2026-01-01'), endDate: new Date('2026-12-31'), isCurrent: true },
    });
    const cls = await prisma.schoolClass.create({ data: { schoolId: s1.id, name: 'G2', code: 'G2' } });
    const subj = await prisma.subject.create({ data: { schoolId: s1.id, name: 'Eng', code: 'ENG' } });
    const stu = await prisma.student.create({
      data: { schoolId: s1.id, userId: stuUser.id, admissionNumber: `SF-${suffix}`, firstName: 'E', lastName: 'Kid', dateOfBirth: new Date('2015-01-01'), gender: 'male' },
    });
    const bank = await prisma.questionBank.create({ data: { schoolId: s1.id, subjectId: subj.id, name: 'Bank' } });
    const [q1, q2] = await Promise.all([
      prisma.question.create({ data: { schoolId: s1.id, bankId: bank.id, questionType: 'descriptive', prompt: 'Q1', marks: 5 } }),
      prisma.question.create({ data: { schoolId: s1.id, bankId: bank.id, questionType: 'descriptive', prompt: 'Q2', marks: 5 } }),
    ]);
    const oe = await prisma.onlineExam.create({
      data: {
        schoolId: s1.id,
        academicYearId: year.id,
        classId: cls.id,
        subjectId: subj.id,
        title: 'Desc Exam',
        durationMinutes: 60,
        startsAt: new Date(Date.now() - 60_000),
        endsAt: new Date(Date.now() + 3600_000),
        questions: { create: [{ questionId: q1.id, sortOrder: 0 }, { questionId: q2.id, sortOrder: 1 }] },
      },
    });
    const attempt = await prisma.examAttempt.create({
      data: { schoolId: s1.id, onlineExamId: oe.id, studentId: stu.id, expiresAt: new Date(Date.now() + 3600_000), status: 'submitted', submittedAt: new Date() },
    });
    const [a1, a2] = await Promise.all([
      prisma.examAnswer.create({ data: { schoolId: s1.id, attemptId: attempt.id, questionId: q1.id, answerText: 'Ans 1' } }),
      prisma.examAnswer.create({ data: { schoolId: s1.id, attemptId: attempt.id, questionId: q2.id, answerText: 'Ans 2' } }),
    ]);

    const overMax = await request(app)
      .patch(`/api/v1/online-exams/answers/${a1.id}/evaluate`)
      .set('Cookie', auth1.cookie)
      .set('X-CSRF-Token', auth1.csrf)
      .send({ marksAwarded: 9 });
    expect(overMax.status).toBe(400);

    const partialEval = await request(app)
      .patch(`/api/v1/online-exams/answers/${a1.id}/evaluate`)
      .set('Cookie', auth1.cookie)
      .set('X-CSRF-Token', auth1.csrf)
      .send({ marksAwarded: 4 });
    expect(partialEval.status).toBe(200);
    const afterPartial = await prisma.examAttempt.findUniqueOrThrow({ where: { id: attempt.id } });
    expect(afterPartial.status).toBe('submitted');

    const finalEval = await request(app)
      .patch(`/api/v1/online-exams/answers/${a2.id}/evaluate`)
      .set('Cookie', auth1.cookie)
      .set('X-CSRF-Token', auth1.csrf)
      .send({ marksAwarded: 3 });
    expect(finalEval.status).toBe(200);
    const afterFinal = await prisma.examAttempt.findUniqueOrThrow({ where: { id: attempt.id } });
    expect(afterFinal.status).toBe('evaluated');
    expect(Number(afterFinal.totalScore)).toBe(7);

    // 4. Platform license issue rejects overwriting an already-activated WhatsApp request
    const prevMode = env.APP_MODE;
    env.APP_MODE = 'saas';
    const superUser = await prisma.user.create({
      data: { email: `sfsuper-${suffix}@test.local`, fullName: 'SF Super', passwordHash, isPlatformAdmin: true },
    });
    createdUserIds.push(superUser.id);
    const superAuth = await loginCookie(app, superUser.email, password);
    const activatedLic = await prisma.subscriptionLicense.create({
      data: {
        schoolId: s1.id,
        requestCode: `WA-ACT-${suffix}`,
        installationId: 'SMS-INST-AAAA-BBBB-CCCC',
        planCode: 'PRO',
        durationDays: 30,
        orderType: 'whatsapp',
        status: 'activated',
      },
    });
    try {
      const overwriteRes = await request(app)
        .post('/api/v1/platform/licenses/issue')
        .set('Cookie', superAuth.cookie)
        .set('X-CSRF-Token', superAuth.csrf)
        .send({
          requestId: activatedLic.id,
          installationId: 'SMS-INST-AAAA-BBBB-CCCC',
          planName: 'PRO',
          durationDays: 30,
        });
      expect(overwriteRes.status).toBe(409);
    } finally {
      await prisma.subscriptionLicense.deleteMany({ where: { id: activatedLic.id } });
      env.APP_MODE = prevMode;
    }
  });
});
