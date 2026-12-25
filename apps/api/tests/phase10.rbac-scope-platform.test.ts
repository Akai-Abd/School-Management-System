import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { prisma } from '../src/lib/prisma.js';
import { getSubscriptionState } from '../src/lib/subscription.js';
import { generateOpaqueToken, hashToken, SESSION_COOKIE_NAME } from '../src/middleware/auth.js';

let dbReady = false;
const origMode = env.APP_MODE;
let superUserId = '';
let superCookie = '';
let superCsrf = '';
let onboardedSchoolId = '';
let onboardedAdminUserId = '';
let createdPlanId = '';
const createdUserIds: string[] = [];

async function makeSession(userId: string, activeSchoolId: string | null) {
  const token = generateOpaqueToken(16);
  const csrf = generateOpaqueToken(12);
  await prisma.session.create({
    data: {
      userId,
      activeSchoolId,
      tokenHash: hashToken(token),
      csrfToken: csrf,
      expiresAt: new Date(Date.now() + 3600_000),
    },
  });
  return { cookie: `${SESSION_COOKIE_NAME}=${token}`, csrf };
}

describe('Phase 10 onboarding RBAC, record scoping, SaaS grace period, and platform CRUD', () => {
  beforeAll(async () => {
    env.APP_MODE = 'saas';
    try {
      await prisma.$queryRaw`SELECT 1`;
      dbReady = true;

      const suffix = `${Date.now()}`;
      const superUser = await prisma.user.create({
        data: {
          email: `p10-super-${suffix}@school.local`,
          passwordHash: 'hash',
          fullName: 'P10 Super Admin',
          isPlatformAdmin: true,
        },
      });
      superUserId = superUser.id;
      createdUserIds.push(superUserId);

      const sess = await makeSession(superUserId, null);
      superCookie = sess.cookie;
      superCsrf = sess.csrf;
    } catch {
      dbReady = false;
    }
  });

  afterAll(async () => {
    env.APP_MODE = origMode;
    if (!dbReady) return;

    if (onboardedSchoolId) {
      await prisma.$transaction([
        prisma.platformAuditLog.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.auditLog.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.paymentAllocation.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.payment.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.invoiceItem.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.invoice.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.feeType.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.homeworkSubmission.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.homework.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.studentAttendance.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.attendanceSession.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.leaveRequest.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.classTeacher.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.teacherAssignment.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.studentGuardian.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.guardian.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.studentEnrollment.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.student.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.staff.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.classSubject.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.subject.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.section.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.schoolClass.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.academicYear.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.schoolModule.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.schoolSetting.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.documentSequence.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.schoolSubscription.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.userRole.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.rolePermission.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.role.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.schoolMembership.deleteMany({ where: { schoolId: onboardedSchoolId } }),
        prisma.school.deleteMany({ where: { id: onboardedSchoolId } }),
      ]);
    }
    if (createdPlanId) {
      await prisma.platformAuditLog.deleteMany({ where: { actorUserId: superUserId } });
      await prisma.subscriptionPlan.deleteMany({ where: { id: createdPlanId } });
    }
    if (createdUserIds.length > 0) {
      await prisma.session.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  it('should evaluate SaaS grace period read-only and blocked subscription states', () => {
    const now = new Date('2026-12-09T00:00:00Z');
    expect(getSubscriptionState({ status: 'active', endsAt: null }, now).mode).toBe('full');
    expect(getSubscriptionState({ status: 'active', endsAt: new Date('2026-12-05T00:00:00Z') }, now).mode).toBe('read_only');
    expect(getSubscriptionState({ status: 'active', endsAt: new Date('2026-11-30T00:00:00Z') }, now).mode).toBe('blocked');
    expect(getSubscriptionState({ status: 'past_due', endsAt: new Date('2026-12-07T00:00:00Z') }, now).mode).toBe('read_only');
    expect(getSubscriptionState({ status: 'past_due', endsAt: new Date('2026-11-30T00:00:00Z') }, now).mode).toBe('blocked');
    expect(getSubscriptionState({ status: 'cancelled', endsAt: null }, now).mode).toBe('blocked');
  });

  it('should seed role permissions on onboarding, support plan/school PATCH, enforce record scoping, and enforce grace read-only mode', async () => {
    if (!dbReady) return;
    const app = createApp();
    const suffix = `${Date.now()}`;

    // 1. Create plan & onboard school
    const planRes = await request(app)
      .post('/api/v1/platform/plans')
      .set('Cookie', superCookie)
      .set('X-CSRF-Token', superCsrf)
      .send({
        code: `P10_${suffix}`,
        name: 'Starter Plan',
        maxStudents: 50,
        maxStaff: 10,
        priceMonthlyInr: 499,
        enabledModules: ['students', 'staff', 'academic', 'attendance', 'homework', 'fees'],
      });
    expect(planRes.status).toBe(201);
    createdPlanId = planRes.body.id;

    const onboardRes = await request(app)
      .post('/api/v1/platform/schools')
      .set('Cookie', superCookie)
      .set('X-CSRF-Token', superCsrf)
      .send({
        name: `P10 School ${suffix}`,
        slug: `p10-school-${suffix}`,
        adminName: 'P10 Admin',
        adminEmail: `p10-admin-${suffix}@school.local`,
        adminPassword: 'StrongPassword123!',
        planId: createdPlanId,
        trialDays: 14,
      });
    expect(onboardRes.status).toBe(201);
    onboardedSchoolId = onboardRes.body.id;

    const adminUser = await prisma.user.findFirstOrThrow({ where: { email: `p10-admin-${suffix}@school.local` } });
    onboardedAdminUserId = adminUser.id;
    createdUserIds.push(onboardedAdminUserId);
    const adminSess = await makeSession(onboardedAdminUserId, onboardedSchoolId);

    // Verify all school roles got default RolePermission rows on onboarding
    const roles = await prisma.role.findMany({
      where: { schoolId: onboardedSchoolId },
      include: { _count: { select: { rolePermissions: true } } },
    });
    const byKey = new Map(roles.map((r) => [r.key, r._count.rolePermissions]));
    expect(byKey.get('teacher') ?? 0).toBeGreaterThan(0);
    expect(byKey.get('parent') ?? 0).toBeGreaterThan(0);
    expect(byKey.get('student') ?? 0).toBeGreaterThan(0);
    expect(byKey.get('accountant') ?? 0).toBeGreaterThan(0);
    expect(byKey.get('librarian') ?? 0).toBeGreaterThan(0);
    expect(byKey.get('driver') ?? 0).toBeGreaterThan(0);
    expect(byKey.get('hostel_warden') ?? 0).toBeGreaterThan(0);

    // 2. PATCH /platform/plans/:id & PATCH /platform/schools/:id
    const patchPlan = await request(app)
      .patch(`/api/v1/platform/plans/${createdPlanId}`)
      .set('Cookie', superCookie)
      .set('X-CSRF-Token', superCsrf)
      .send({ name: 'Starter Plus', maxStudents: 120, enabledModules: ['students', 'staff', 'academic', 'attendance', 'homework', 'fees', 'reports'] });
    expect(patchPlan.status).toBe(200);
    expect(patchPlan.body.name).toBe('Starter Plus');
    expect(patchPlan.body.maxStudents).toBe(120);

    const reportsMod = await prisma.schoolModule.findUnique({
      where: { schoolId_moduleKey: { schoolId: onboardedSchoolId, moduleKey: 'reports' } },
    });
    expect(reportsMod?.isEnabled).toBe(true);

    const patchSchool = await request(app)
      .patch(`/api/v1/platform/schools/${onboardedSchoolId}`)
      .set('Cookie', superCookie)
      .set('X-CSRF-Token', superCsrf)
      .send({ name: `P10 Updated ${suffix}`, currency: 'usd', timezone: 'UTC' });
    expect(patchSchool.status).toBe(200);
    expect(patchSchool.body.currency).toBe('USD');
    expect(patchSchool.body.timezone).toBe('UTC');

    // 3. Record-level scoping setup: 2 sections, 2 students, teacher in secA, parent of stuA, stuB user
    const [year, cls, sub] = await Promise.all([
      prisma.academicYear.create({
        data: {
          schoolId: onboardedSchoolId,
          name: '2026-27',
          startDate: new Date('2026-04-01'),
          endDate: new Date('2027-03-31'),
          isCurrent: true,
        },
      }),
      prisma.schoolClass.create({ data: { schoolId: onboardedSchoolId, name: 'Grade 5', code: 'G5' } }),
      prisma.subject.create({ data: { schoolId: onboardedSchoolId, name: 'Math', code: 'MATH' } }),
    ]);
    const [secA, secB] = await Promise.all([
      prisma.section.create({ data: { schoolId: onboardedSchoolId, classId: cls.id, name: 'A' } }),
      prisma.section.create({ data: { schoolId: onboardedSchoolId, classId: cls.id, name: 'B' } }),
    ]);

    const [teacherUser, parentUser, studentBUser] = await Promise.all([
      prisma.user.create({ data: { email: `p10-t-${suffix}@school.local`, passwordHash: 'x', fullName: 'Teacher A' } }),
      prisma.user.create({ data: { email: `p10-p-${suffix}@school.local`, passwordHash: 'x', fullName: 'Parent A' } }),
      prisma.user.create({ data: { email: `p10-s-${suffix}@school.local`, passwordHash: 'x', fullName: 'Student B' } }),
    ]);
    createdUserIds.push(teacherUser.id, parentUser.id, studentBUser.id);

    const roleMap = new Map(roles.map((r) => [r.key, r.id]));
    const [tMem, pMem, sMem] = await Promise.all([
      prisma.schoolMembership.create({ data: { schoolId: onboardedSchoolId, userId: teacherUser.id } }),
      prisma.schoolMembership.create({ data: { schoolId: onboardedSchoolId, userId: parentUser.id } }),
      prisma.schoolMembership.create({ data: { schoolId: onboardedSchoolId, userId: studentBUser.id } }),
    ]);
    await prisma.userRole.createMany({
      data: [
        { schoolId: onboardedSchoolId, schoolMembershipId: tMem.id, roleId: roleMap.get('teacher')! },
        { schoolId: onboardedSchoolId, schoolMembershipId: pMem.id, roleId: roleMap.get('parent')! },
        { schoolId: onboardedSchoolId, schoolMembershipId: sMem.id, roleId: roleMap.get('student')! },
      ],
    });

    const [staffA, stuA, stuB, guardianA] = await Promise.all([
      prisma.staff.create({
        data: {
          schoolId: onboardedSchoolId,
          userId: teacherUser.id,
          employeeCode: 'EMP-T1',
          fullName: 'Teacher A',
          joiningDate: new Date('2025-01-01'),
          isTeacher: true,
        },
      }),
      prisma.student.create({
        data: {
          schoolId: onboardedSchoolId,
          admissionNumber: 'ADM-A',
          firstName: 'Asha',
          lastName: 'One',
          dateOfBirth: new Date('2015-01-01'),
          gender: 'female',
        },
      }),
      prisma.student.create({
        data: {
          schoolId: onboardedSchoolId,
          userId: studentBUser.id,
          admissionNumber: 'ADM-B',
          firstName: 'Bala',
          lastName: 'Two',
          dateOfBirth: new Date('2015-02-01'),
          gender: 'male',
        },
      }),
      prisma.guardian.create({
        data: { schoolId: onboardedSchoolId, userId: parentUser.id, fullName: 'Parent A', phone: '9999999999' },
      }),
    ]);

    await Promise.all([
      prisma.classTeacher.create({
        data: { schoolId: onboardedSchoolId, academicYearId: year.id, sectionId: secA.id, staffId: staffA.id },
      }),
      prisma.studentEnrollment.create({
        data: { schoolId: onboardedSchoolId, studentId: stuA.id, academicYearId: year.id, classId: cls.id, sectionId: secA.id },
      }),
      prisma.studentEnrollment.create({
        data: { schoolId: onboardedSchoolId, studentId: stuB.id, academicYearId: year.id, classId: cls.id, sectionId: secB.id },
      }),
      prisma.studentGuardian.create({
        data: { schoolId: onboardedSchoolId, studentId: stuA.id, guardianId: guardianA.id, relationship: 'Mother', isPrimary: true },
      }),
    ]);

    const [hwA, hwB, feeType] = await Promise.all([
      prisma.homework.create({
        data: { schoolId: onboardedSchoolId, academicYearId: year.id, sectionId: secA.id, subjectId: sub.id, title: 'HW A', description: 'Sec A', dueDate: new Date('2026-12-20') },
      }),
      prisma.homework.create({
        data: { schoolId: onboardedSchoolId, academicYearId: year.id, sectionId: secB.id, subjectId: sub.id, title: 'HW B', description: 'Sec B', dueDate: new Date('2026-12-20') },
      }),
      prisma.feeType.create({ data: { schoolId: onboardedSchoolId, name: 'Tuition', code: 'TUIT' } }),
    ]);

    const [invA, invB, payA, payB] = await Promise.all([
      prisma.invoice.create({
        data: { schoolId: onboardedSchoolId, studentId: stuA.id, academicYearId: year.id, invoiceNumber: 'INV-A', dueDate: new Date('2026-12-20'), totalAmount: 1000, paidAmount: 1000, status: 'paid' },
      }),
      prisma.invoice.create({
        data: { schoolId: onboardedSchoolId, studentId: stuB.id, academicYearId: year.id, invoiceNumber: 'INV-B', dueDate: new Date('2026-12-20'), totalAmount: 2000, paidAmount: 2000, status: 'paid' },
      }),
      prisma.payment.create({
        data: { schoolId: onboardedSchoolId, studentId: stuA.id, receiptNumber: 'RCP-A', paymentDate: new Date('2026-12-01'), amount: 1000, mode: 'cash', createdByUserId: onboardedAdminUserId },
      }),
      prisma.payment.create({
        data: { schoolId: onboardedSchoolId, studentId: stuB.id, receiptNumber: 'RCP-B', paymentDate: new Date('2026-12-01'), amount: 2000, mode: 'cash', createdByUserId: onboardedAdminUserId },
      }),
    ]);
    expect(feeType.id).toBeTruthy();
    expect(invA.id).toBeTruthy();
    expect(invB.id).toBeTruthy();

    const [teacherSess, parentSess] = await Promise.all([
      makeSession(teacherUser.id, onboardedSchoolId),
      makeSession(parentUser.id, onboardedSchoolId),
    ]);

    // Teacher sees only Sec A student, can mark Sec A attendance, blocked on Sec B student/attendance/homework
    const tStudents = await request(app).get('/api/v1/students').set('Cookie', teacherSess.cookie);
    expect(tStudents.status).toBe(200);
    expect(tStudents.body.items.map((s: { id: string }) => s.id)).toEqual([stuA.id]);

    const tStuB = await request(app).get(`/api/v1/students/${stuB.id}`).set('Cookie', teacherSess.cookie);
    expect(tStuB.status).toBe(403);

    const tAttOk = await request(app)
      .post('/api/v1/attendance/student-bulk')
      .set('Cookie', teacherSess.cookie)
      .set('X-CSRF-Token', teacherSess.csrf)
      .send({ academicYearId: year.id, sectionId: secA.id, attendanceDate: '2026-12-05', entries: [{ studentId: stuA.id, status: 'present' }] });
    expect(tAttOk.status).toBe(201);

    const tAttForbidden = await request(app)
      .post('/api/v1/attendance/student-bulk')
      .set('Cookie', teacherSess.cookie)
      .set('X-CSRF-Token', teacherSess.csrf)
      .send({ academicYearId: year.id, sectionId: secB.id, attendanceDate: '2026-12-05', entries: [{ studentId: stuB.id, status: 'present' }] });
    expect(tAttForbidden.status).toBe(403);

    // Teacher assigned to Sec A cannot mark attendance for Sec B student even when passing sectionId = secA
    const tAttWrongStudent = await request(app)
      .post('/api/v1/attendance/student-bulk')
      .set('Cookie', teacherSess.cookie)
      .set('X-CSRF-Token', teacherSess.csrf)
      .send({ academicYearId: year.id, sectionId: secA.id, attendanceDate: '2026-12-06', entries: [{ studentId: stuB.id, status: 'absent' }] });
    expect(tAttWrongStudent.status).toBe(400);

    const tHwForbidden = await request(app)
      .post('/api/v1/homework')
      .set('Cookie', teacherSess.cookie)
      .set('X-CSRF-Token', teacherSess.csrf)
      .send({ academicYearId: year.id, sectionId: secB.id, subjectId: sub.id, title: 'Leak', description: 'Nope', dueDate: '2026-12-22' });
    expect(tHwForbidden.status).toBe(403);

    // Parent sees only stuA across students, homework, and fees
    const pStudents = await request(app).get('/api/v1/students').set('Cookie', parentSess.cookie);
    expect(pStudents.status).toBe(200);
    expect(pStudents.body.items.map((s: { id: string }) => s.id)).toEqual([stuA.id]);

    const pHw = await request(app).get('/api/v1/homework').set('Cookie', parentSess.cookie);
    expect(pHw.status).toBe(200);
    expect(pHw.body.items.map((h: { id: string }) => h.id)).toEqual([hwA.id]);
    expect(hwB.id).not.toBe(hwA.id);

    const pInvoices = await request(app).get('/api/v1/fees/invoices').set('Cookie', parentSess.cookie);
    expect(pInvoices.status).toBe(200);
    expect(pInvoices.body.items.map((i: { id: string }) => i.id)).toEqual([invA.id]);

    const pReceiptOk = await request(app).get(`/api/v1/fees/payments/${payA.id}/receipt`).set('Cookie', parentSess.cookie);
    expect(pReceiptOk.status).toBe(200);

    const pReceiptForbidden = await request(app).get(`/api/v1/fees/payments/${payB.id}/receipt`).set('Cookie', parentSess.cookie);
    expect(pReceiptForbidden.status).toBe(403);

    // Dashboard summary must be scoped for parent (own child only) and teacher (assigned sections only)
    const pDash = await request(app).get('/api/v1/dashboards/summary').set('Cookie', parentSess.cookie);
    expect(pDash.status).toBe(200);
    expect(pDash.body.metrics.totalStudents).toBe(1);
    expect(pDash.body.metrics.feeCollected).toBe(1000);
    expect(pDash.body.metrics.feeOutstanding).toBe(0);

    const tDash = await request(app).get('/api/v1/dashboards/summary').set('Cookie', teacherSess.cookie);
    expect(tDash.status).toBe(200);
    expect(tDash.body.metrics.totalStudents).toBe(1);
    expect(tDash.body.metrics.feeCollected).toBe(0);
    expect(tDash.body.metrics.totalStaff).toBe(0);

    // 4. Grace period read-only mode: expire school 2 days ago -> GET 200, PATCH 403, /auth/me has subscriptionNotice
    await prisma.schoolSubscription.update({
      where: { schoolId: onboardedSchoolId },
      data: { status: 'active', endsAt: new Date(Date.now() - 2 * 86_400_000) },
    });

    const graceMe = await request(app).get('/api/v1/auth/me').set('Cookie', adminSess.cookie);
    expect(graceMe.status).toBe(200);
    expect(graceMe.body.subscriptionNotice?.mode).toBe('read_only');

    const graceGet = await request(app).get('/api/v1/settings').set('Cookie', adminSess.cookie);
    expect(graceGet.status).toBe(200);

    const graceWrite = await request(app)
      .patch('/api/v1/settings')
      .set('Cookie', adminSess.cookie)
      .set('X-CSRF-Token', adminSess.csrf)
      .send({ studentFeeViewEnabled: true });
    expect(graceWrite.status).toBe(403);

    // Expire beyond 7-day grace -> GET 403 except /billing
    await prisma.schoolSubscription.update({
      where: { schoolId: onboardedSchoolId },
      data: { status: 'active', endsAt: new Date(Date.now() - 10 * 86_400_000) },
    });
    const blockedGet = await request(app).get('/api/v1/settings').set('Cookie', adminSess.cookie);
    expect(blockedGet.status).toBe(403);
    const billingOk = await request(app).get('/api/v1/billing/subscription').set('Cookie', adminSess.cookie);
    expect(billingOk.status).toBe(200);
  });
});
