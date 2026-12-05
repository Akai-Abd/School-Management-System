import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { deliverExternalNotification } from '../src/lib/messaging.js';
import { prisma } from '../src/lib/prisma.js';
import { generateOpaqueToken, hashToken, SESSION_COOKIE_NAME } from '../src/middleware/auth.js';
import { verifyRazorpayPaymentSignature } from '../src/modules/fees/fees.routes.js';
import { computePayslipAmounts } from '../src/modules/payroll/payroll.routes.js';
import { splitStudentName } from '../src/modules/website/website.routes.js';

let dbReady = false;
let schoolId = '';
let adminUserId = '';
let parentUserId = '';
let adminCookie = '';
let adminCsrf = '';
let parentCookie = '';
let parentCsrf = '';
const origKeySecret = env.RAZORPAY_KEY_SECRET;

async function createSessionForUser(userId: string, activeSchoolId: string) {
  const rawToken = generateOpaqueToken();
  const csrfToken = generateOpaqueToken(16);
  await prisma.session.create({
    data: {
      userId,
      activeSchoolId,
      tokenHash: hashToken(rawToken),
      csrfToken,
      expiresAt: new Date(Date.now() + 3600_000),
    },
  });
  return { cookie: `${SESSION_COOKIE_NAME}=${rawToken}`, csrf: csrfToken };
}

describe('Phase 9 school ERP features', () => {
  beforeAll(async () => {
    env.RAZORPAY_KEY_SECRET = 'rzp_test_secret_1234567890';
    try {
      await prisma.$queryRaw`SELECT 1`;
      dbReady = true;

      const suffix = `${Date.now()}`;
      const [school, adminUser, parentUser, allPerms] = await Promise.all([
        prisma.school.create({ data: { name: `Phase9 School ${suffix}`, slug: `p9-${suffix}` } }),
        prisma.user.create({ data: { email: `p9admin-${suffix}@school.local`, passwordHash: 'x', fullName: 'P9 Admin' } }),
        prisma.user.create({ data: { email: `p9parent-${suffix}@school.local`, passwordHash: 'x', fullName: 'P9 Parent' } }),
        prisma.permission.findMany(),
      ]);
      schoolId = school.id;
      adminUserId = adminUser.id;
      parentUserId = parentUser.id;

      await prisma.documentSequence.createMany({
        data: (
          [
            ['admission', 'ADM-'],
            ['employee', 'EMP-'],
            ['invoice', 'INV-'],
            ['receipt', 'RCP-'],
            ['journal', 'JRN-'],
          ] as const
        ).map(([docType, prefix]) => ({ schoolId, docType, scopeKey: 'default', prefix, nextNumber: 1 })),
      });

      const [adminRole, parentRole, adminMem, parentMem] = await Promise.all([
        prisma.role.create({ data: { schoolId, key: 'school_admin', name: 'School Admin', isSystem: true } }),
        prisma.role.create({ data: { schoolId, key: 'parent', name: 'Parent', isSystem: true } }),
        prisma.schoolMembership.create({ data: { schoolId, userId: adminUserId } }),
        prisma.schoolMembership.create({ data: { schoolId, userId: parentUserId } }),
      ]);

      await prisma.rolePermission.createMany({
        data: allPerms.map((p) => ({ schoolId, roleId: adminRole.id, permissionId: p.id })),
      });
      const parentPermCodes = new Set(['students.view', 'attendance.view', 'timetable.view', 'exams.view', 'homework.view', 'fees.view']);
      await prisma.rolePermission.createMany({
        data: allPerms.filter((p) => parentPermCodes.has(p.code)).map((p) => ({ schoolId, roleId: parentRole.id, permissionId: p.id })),
      });
      await prisma.userRole.createMany({
        data: [
          { schoolId, schoolMembershipId: adminMem.id, roleId: adminRole.id },
          { schoolId, schoolMembershipId: parentMem.id, roleId: parentRole.id },
        ],
      });

      const adminSess = await createSessionForUser(adminUserId, schoolId);
      const parentSess = await createSessionForUser(parentUserId, schoolId);
      adminCookie = adminSess.cookie;
      adminCsrf = adminSess.csrf;
      parentCookie = parentSess.cookie;
      parentCsrf = parentSess.csrf;
    } catch {
      dbReady = false;
    }
  });

  afterAll(async () => {
    env.RAZORPAY_KEY_SECRET = origKeySecret;
    if (dbReady && schoolId) {
      await prisma.$transaction([
        prisma.payslip.deleteMany({ where: { schoolId } }),
        prisma.payrollRun.deleteMany({ where: { schoolId } }),
        prisma.staffSalaryStructure.deleteMany({ where: { schoolId } }),
        prisma.staffAttendance.deleteMany({ where: { schoolId } }),
        prisma.journalEntryLine.deleteMany({ where: { schoolId } }),
        prisma.journalEntry.deleteMany({ where: { schoolId } }),
        prisma.account.deleteMany({ where: { schoolId } }),
        prisma.financialEvent.deleteMany({ where: { schoolId } }),
        prisma.paymentAllocation.deleteMany({ where: { schoolId } }),
        prisma.payment.deleteMany({ where: { schoolId } }),
        prisma.invoiceItem.deleteMany({ where: { schoolId } }),
        prisma.invoice.deleteMany({ where: { schoolId } }),
        prisma.feeStructureItem.deleteMany({ where: { schoolId } }),
        prisma.feeStructure.deleteMany({ where: { schoolId } }),
        prisma.feeType.deleteMany({ where: { schoolId } }),
        prisma.notificationDelivery.deleteMany({ where: { schoolId } }),
        prisma.notification.deleteMany({ where: { schoolId } }),
        prisma.studentAttendance.deleteMany({ where: { schoolId } }),
        prisma.attendanceSession.deleteMany({ where: { schoolId } }),
        prisma.studentGuardian.deleteMany({ where: { schoolId } }),
        prisma.guardian.deleteMany({ where: { schoolId } }),
        prisma.studentEnrollment.deleteMany({ where: { schoolId } }),
        prisma.student.deleteMany({ where: { schoolId } }),
        prisma.admissionApplication.deleteMany({ where: { schoolId } }),
        prisma.staff.deleteMany({ where: { schoolId } }),
        prisma.section.deleteMany({ where: { schoolId } }),
        prisma.schoolClass.deleteMany({ where: { schoolId } }),
        prisma.academicYear.deleteMany({ where: { schoolId } }),
        prisma.auditLog.deleteMany({ where: { schoolId } }),
        prisma.session.deleteMany({ where: { userId: { in: [adminUserId, parentUserId] } } }),
        prisma.userRole.deleteMany({ where: { schoolId } }),
        prisma.rolePermission.deleteMany({ where: { schoolId } }),
        prisma.schoolMembership.deleteMany({ where: { schoolId } }),
        prisma.role.deleteMany({ where: { schoolId } }),
        prisma.documentSequence.deleteMany({ where: { schoolId } }),
        prisma.school.deleteMany({ where: { id: schoolId } }),
        prisma.user.deleteMany({ where: { id: { in: [adminUserId, parentUserId] } } }),
      ]);
    }
  });

  it('should deliver email/sms via configured adapters and fail explicitly when unconfigured', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    const emailCfg = { ...env, EMAIL_WEBHOOK_URL: 'https://hooks.example.test/email', WEBHOOK_AUTH_TOKEN: 'tok' };
    const r1 = await deliverExternalNotification(
      { channel: 'email', recipient: 'p@school.local', title: 'Hi', body: 'Test' },
      { fetchImpl: fetchMock as unknown as typeof fetch, config: emailCfg },
    );
    expect(r1.provider).toBe('email_webhook');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const smsCfg = { ...env, TWILIO_ACCOUNT_SID: 'AC123', TWILIO_AUTH_TOKEN: 'sec', TWILIO_FROM_NUMBER: '+15550001' };
    const r2 = await deliverExternalNotification(
      { channel: 'sms', recipient: '+15559999', title: 'Alert', body: 'Absent' },
      { fetchImpl: fetchMock as unknown as typeof fetch, config: smsCfg },
    );
    expect(r2.provider).toBe('twilio');

    await expect(
      deliverExternalNotification(
        { channel: 'email', recipient: 'p@school.local', title: 'Hi', body: 'Test' },
        { fetchImpl: fetchMock as unknown as typeof fetch, config: { ...env, EMAIL_WEBHOOK_URL: undefined, RESEND_API_KEY: undefined } },
      ),
    ).rejects.toThrow(/Email provider not configured/);
  });

  it('should compute payslip amounts, verify razorpay payment signature, and split student names', () => {
    expect(computePayslipAmounts({ basicPay: 30000, allowances: 5000, deductions: 1000, absentDays: 2, daysInMonth: 30 })).toEqual({
      gross: 35000,
      totalDeductions: 3000,
      netPay: 32000,
    });

    const sig = crypto.createHmac('sha256', 'secret123').update('order_1|pay_1').digest('hex');
    expect(verifyRazorpayPaymentSignature('order_1', 'pay_1', sig, 'secret123')).toBe(true);
    expect(verifyRazorpayPaymentSignature('order_1', 'pay_1', 'bad', 'secret123')).toBe(false);

    expect(splitStudentName('Aarav Sharma')).toEqual({ firstName: 'Aarav', lastName: 'Sharma' });
    expect(splitStudentName('Aarav')).toEqual({ firstName: 'Aarav', lastName: '-' });
  });

  it('should expose Phase 9 OpenAPI routes and require auth', async () => {
    const app = createApp();
    const openapi = await request(app).get('/openapi.json');
    expect(openapi.status).toBe(200);
    expect(openapi.body.paths['/api/v1/fees/invoices/bulk']).toBeDefined();
    expect(openapi.body.paths['/api/v1/fees/reminders']).toBeDefined();
    expect(openapi.body.paths['/api/v1/payroll/runs']).toBeDefined();
    expect(openapi.body.paths['/api/v1/attendance/staff']).toBeDefined();

    expect((await request(app).get('/api/v1/payroll/runs')).status).toBe(401);
    expect((await request(app).get('/api/v1/attendance/staff')).status).toBe(401);
  });

  it('should convert admission, bulk invoice, alert on absence/dues, pay online, run payroll, and serve portal', async () => {
    if (!dbReady) return;
    const app = createApp();

    const year = await prisma.academicYear.create({
      data: { schoolId, name: '2026-27', startDate: new Date('2026-04-01'), endDate: new Date('2027-03-31'), isCurrent: true },
    });
    const cls = await prisma.schoolClass.create({ data: { schoolId, name: 'Grade 6', displayOrder: 1 } });
    const sec = await prisma.section.create({ data: { schoolId, classId: cls.id, name: 'A' } });
    const application = await prisma.admissionApplication.create({
      data: {
        schoolId,
        classId: cls.id,
        studentName: 'Meera Thapa',
        dateOfBirth: new Date('2015-05-10'),
        gender: 'female',
        guardianName: 'P9 Parent',
        phone: '+9779800000001',
        email: 'p9parent@school.local',
      },
    });

    const convRes = await request(app)
      .post(`/api/v1/website/admissions/${application.id}/convert`)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .send({ academicYearId: year.id, classId: cls.id, sectionId: sec.id });
    expect(convRes.status).toBe(201);
    const studentId = convRes.body.id as string;

    // Link guardian to parentUserId so portal & absence notifications find the user
    const sg = await prisma.studentGuardian.findFirst({ where: { schoolId, studentId } });
    await prisma.guardian.update({ where: { id: sg!.guardianId }, data: { userId: parentUserId } });

    // Bulk attendance absent -> triggers guardian notification
    const attRes = await request(app)
      .post('/api/v1/attendance/student-bulk')
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .send({
        academicYearId: year.id,
        sectionId: sec.id,
        attendanceDate: '2026-12-01',
        entries: [{ studentId, status: 'absent' }],
      });
    expect(attRes.status).toBe(201);
    const notifsAfterAbsent = await prisma.notification.findMany({ where: { schoolId, userId: parentUserId } });
    expect(notifsAfterAbsent.some((n) => n.category === 'attendance_absent')).toBe(true);

    // Fee structure + bulk invoicing (idempotent) + reminders + online signature verification
    const feeType = await prisma.feeType.create({ data: { schoolId, name: 'Tuition', code: 'TUIT' } });
    const fsRes = await request(app)
      .post('/api/v1/fees/fee-structures')
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .send({
        academicYearId: year.id,
        classId: cls.id,
        name: 'Term 1 Fee',
        items: [{ feeTypeId: feeType.id, amount: 5000 }],
      });
    expect(fsRes.status).toBe(201);
    const feeStructure = fsRes.body as { id: string };

    const bulk1 = await request(app)
      .post('/api/v1/fees/invoices/bulk')
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .send({ feeStructureId: feeStructure.id, academicYearId: year.id, dueDate: '2026-11-15' });
    expect(bulk1.status).toBe(201);
    expect(bulk1.body.createdCount).toBe(1);

    const bulk2 = await request(app)
      .post('/api/v1/fees/invoices/bulk')
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .send({ feeStructureId: feeStructure.id, academicYearId: year.id, dueDate: '2026-11-15' });
    expect(bulk2.body.createdCount).toBe(0);
    expect(bulk2.body.skippedCount).toBe(1);

    const remRes = await request(app)
      .post('/api/v1/fees/reminders')
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .send({ channel: 'in_app', includeUpcomingDays: 0 });
    expect(remRes.status).toBe(200);
    expect(remRes.body.studentsNotified).toBe(1);

    const inv = await prisma.invoice.findFirstOrThrow({ where: { schoolId, studentId } });
    const orderId = 'order_test_1';
    const paymentId = 'pay_test_1';
    const signature = crypto.createHmac('sha256', env.RAZORPAY_KEY_SECRET!).update(`${orderId}|${paymentId}`).digest('hex');

    const payRes = await request(app)
      .post(`/api/v1/fees/invoices/${inv.id}/verify-online`)
      .set('Cookie', parentCookie)
      .set('X-CSRF-Token', parentCsrf)
      .send({ razorpayOrderId: orderId, razorpayPaymentId: paymentId, razorpaySignature: signature });
    expect(payRes.status).toBe(201);

    // Portal + parent report card PDF access
    const portalRes = await request(app).get('/api/v1/me/portal').set('Cookie', parentCookie);
    expect(portalRes.status).toBe(200);
    expect(portalRes.body.students[0].invoices[0].status).toBe('paid');
    expect(Array.isArray(portalRes.body.students[0].homework)).toBe(true);
    expect(Array.isArray(portalRes.body.students[0].timetable)).toBe(true);

    const singleInvRes = await request(app)
      .post('/api/v1/fees/invoices')
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .send({
        studentId,
        academicYearId: year.id,
        dueDate: '2026-12-10',
        items: [{ feeTypeId: feeType.id, description: 'Admission Fee', amount: 500 }],
      });
    expect(singleInvRes.status).toBe(201);

    const pdfRes = await request(app).get(`/api/v1/exams/report-card/${studentId}.pdf`).set('Cookie', parentCookie);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');

    // Staff attendance + Payroll + Accounting posting + Payslip PDF
    const staff = await prisma.staff.create({
      data: { schoolId, employeeCode: 'EMP-1', fullName: 'Teacher One', joiningDate: new Date('2025-01-01'), isTeacher: true },
    });
    const staffAttRes = await request(app)
      .post('/api/v1/attendance/staff-bulk')
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .send({ attendanceDate: '2026-12-02', entries: [{ staffId: staff.id, status: 'absent' }] });
    expect(staffAttRes.status).toBe(201);

    const structRes = await request(app)
      .put(`/api/v1/payroll/structures/${staff.id}`)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .send({ basicPay: 31000, allowances: 2000, deductions: 500 });
    expect(structRes.status).toBe(200);

    const runRes = await request(app)
      .post('/api/v1/payroll/runs')
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .send({ month: '2026-12' });
    expect(runRes.status).toBe(201);
    expect(Number(runRes.body.totalNet)).toBe(31500);
    const slipId = runRes.body.payslips[0].id as string;

    const [expAcc, payAcc] = await Promise.all([
      prisma.account.create({ data: { schoolId, code: '5100', name: 'Salaries Expense', type: 'expense' } }),
      prisma.account.create({ data: { schoolId, code: '2100', name: 'Salaries Payable', type: 'liability' } }),
    ]);

    const postRes = await request(app)
      .post(`/api/v1/payroll/runs/${runRes.body.id}/post`)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .send({ expenseAccountId: expAcc.id, payableAccountId: payAcc.id });
    expect(postRes.status).toBe(200);
    expect(postRes.body.status).toBe('posted');

    const slipPdf = await request(app).get(`/api/v1/payroll/payslips/${slipId}.pdf`).set('Cookie', adminCookie);
    expect(slipPdf.status).toBe(200);
    expect(slipPdf.headers['content-type']).toContain('application/pdf');
  });
});
