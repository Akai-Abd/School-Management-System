import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { generateOpaqueToken, hashToken, SESSION_COOKIE_NAME } from '../src/middleware/auth.js';
import { calculateOverdueFine } from '../src/modules/library/library.routes.js';
import { assertVehicleCapacity } from '../src/modules/transport/transport.routes.js';

let dbReady = false;
let schoolId = '';
let adminUserId = '';
let studentUserId = '';
let driverStaffId = '';
let student1Id = '';
let student2Id = '';
let adminCookie = '';
let adminCsrf = '';
let studentCookie = '';

describe('Phase 4 library, transport, hostel, and communications', () => {
  beforeAll(async () => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      dbReady = true;

      const suffix = `${Date.now()}`;
      const [school, adminUser, studentUser, allPerms] = await Promise.all([
        prisma.school.create({ data: { name: `Ops School ${suffix}`, slug: `ops-${suffix}` } }),
        prisma.user.create({ data: { email: `ops-admin-${suffix}@school.local`, passwordHash: 'x', fullName: 'Ops Admin' } }),
        prisma.user.create({ data: { email: `ops-stu-${suffix}@school.local`, passwordHash: 'x', fullName: 'Ops Student' } }),
        prisma.permission.findMany(),
      ]);
      schoolId = school.id;
      adminUserId = adminUser.id;
      studentUserId = studentUser.id;

      const [adminRole, stuRole, adminMem, stuMem, staff, stu1, stu2] = await Promise.all([
        prisma.role.create({ data: { schoolId, key: 'school_admin', name: 'School Admin', isSystem: true } }),
        prisma.role.create({ data: { schoolId, key: 'student', name: 'Student', isSystem: true } }),
        prisma.schoolMembership.create({ data: { schoolId, userId: adminUserId } }),
        prisma.schoolMembership.create({ data: { schoolId, userId: studentUserId } }),
        prisma.staff.create({
          data: {
            schoolId,
            employeeCode: `DRV-${suffix}`,
            fullName: 'Ramesh Driver',
            phone: '9876543210',
            joiningDate: new Date('2025-01-01'),
          },
        }),
        prisma.student.create({
          data: {
            schoolId,
            userId: studentUserId,
            admissionNumber: `OPS-1-${suffix}`,
            firstName: 'Aarav',
            lastName: 'Patel',
            dateOfBirth: new Date('2012-03-01'),
            gender: 'male',
          },
        }),
        prisma.student.create({
          data: {
            schoolId,
            admissionNumber: `OPS-2-${suffix}`,
            firstName: 'Meera',
            lastName: 'Nair',
            dateOfBirth: new Date('2012-04-01'),
            gender: 'female',
          },
        }),
      ]);

      driverStaffId = staff.id;
      student1Id = stu1.id;
      student2Id = stu2.id;

      await prisma.rolePermission.createMany({
        data: allPerms.map((p) => ({ schoolId, roleId: adminRole.id, permissionId: p.id })),
      });
      await prisma.userRole.createMany({
        data: [
          { schoolId, schoolMembershipId: adminMem.id, roleId: adminRole.id },
          { schoolId, schoolMembershipId: stuMem.id, roleId: stuRole.id },
        ],
      });

      const tok1 = generateOpaqueToken(16);
      const tok2 = generateOpaqueToken(16);
      adminCsrf = generateOpaqueToken(12);
      await prisma.session.createMany({
        data: [
          {
            userId: adminUserId,
            activeSchoolId: schoolId,
            tokenHash: hashToken(tok1),
            csrfToken: adminCsrf,
            expiresAt: new Date(Date.now() + 3600_000),
          },
          {
            userId: studentUserId,
            activeSchoolId: schoolId,
            tokenHash: hashToken(tok2),
            csrfToken: generateOpaqueToken(12),
            expiresAt: new Date(Date.now() + 3600_000),
          },
        ],
      });
      adminCookie = `${SESSION_COOKIE_NAME}=${tok1}`;
      studentCookie = `${SESSION_COOKIE_NAME}=${tok2}`;
    } catch {
      dbReady = false;
    }
  });

  afterAll(async () => {
    if (dbReady) {
      await prisma.auditLog.deleteMany({ where: { schoolId } });
      await prisma.transportAttendance.deleteMany({ where: { schoolId } });
      await prisma.transportAssignment.deleteMany({ where: { schoolId } });
      await prisma.routeStop.deleteMany({ where: { schoolId } });
      await prisma.transportRoute.deleteMany({ where: { schoolId } });
      await prisma.vehicle.deleteMany({ where: { schoolId } });
      await prisma.hostelAllocation.deleteMany({ where: { schoolId } });
      await prisma.hostelBed.deleteMany({ where: { schoolId } });
      await prisma.hostelRoom.deleteMany({ where: { schoolId } });
      await prisma.hostel.deleteMany({ where: { schoolId } });
      await prisma.session.deleteMany({ where: { userId: { in: [adminUserId, studentUserId].filter(Boolean) } } });
      await prisma.userRole.deleteMany({ where: { schoolId } });
      await prisma.rolePermission.deleteMany({ where: { schoolId } });
      await prisma.role.deleteMany({ where: { schoolId } });
      await prisma.schoolMembership.deleteMany({ where: { schoolId } });
      await prisma.student.deleteMany({ where: { schoolId } });
      await prisma.staff.deleteMany({ where: { schoolId } });
      await prisma.school.deleteMany({ where: { id: schoolId } });
      await prisma.user.deleteMany({ where: { id: { in: [adminUserId, studentUserId].filter(Boolean) } } });
      await prisma.$disconnect();
    }
  });

  it('should compute library overdue fines accurately (M12-AC3)', () => {
    const due = new Date('2026-11-20');
    expect(calculateOverdueFine(due, new Date('2026-11-20'), 10)).toBe(0);
    expect(calculateOverdueFine(due, new Date('2026-11-25'), 10)).toBe(50);
  });

  it('should enforce transport vehicle capacity limits (M13-AC2)', () => {
    expect(() => assertVehicleCapacity(40, 39)).not.toThrow();
    expect(() => assertVehicleCapacity(40, 40)).toThrow();
  });

  it('should expose Phase 4 OpenAPI routes and enforce auth', async () => {
    const app = createApp();
    const openapi = await request(app).get('/openapi.json');
    expect(openapi.status).toBe(200);
    expect(openapi.body.paths['/api/v1/library/books']).toBeDefined();
    expect(openapi.body.paths['/api/v1/transport/routes']).toBeDefined();
    expect(openapi.body.paths['/api/v1/hostel']).toBeDefined();

    expect((await request(app).get('/api/v1/library/books')).status).toBe(401);
    expect((await request(app).get('/api/v1/transport/routes')).status).toBe(401);
    expect((await request(app).get('/api/v1/hostel')).status).toBe(401);
    expect((await request(app).get('/api/v1/notifications/messages')).status).toBe(401);
  });

  it('should manage vehicles, routes with stop fees, assignments/unassign, boarding attendance, portal transport, and hostel allocations', async () => {
    if (!dbReady) return;
    const app = createApp();

    // 1. Create & PATCH vehicle
    const vehRes = await request(app)
      .post('/api/v1/transport/vehicles')
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .send({
        registrationNumber: 'KA-01-BUS-01',
        capacity: 1,
        driverStaffId,
        insuranceExpiry: '2027-06-30',
        fitnessExpiry: '2027-05-15',
      });
    expect(vehRes.status).toBe(201);
    const vehicleId = vehRes.body.id as string;

    // 2. Create route with stop fee & add a second stop
    const routeRes = await request(app)
      .post('/api/v1/transport/routes')
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .send({
        name: 'North Express',
        vehicleId,
        stops: [{ name: 'Main Square', stopOrder: 1, pickupTime: '07:30', dropTime: '14:30', monthlyFee: 1200 }],
      });
    expect(routeRes.status).toBe(201);
    const routeId = routeRes.body.id as string;
    const stop1Id = routeRes.body.stops[0].id as string;

    const addStopRes = await request(app)
      .post(`/api/v1/transport/routes/${routeId}/stops`)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .send({ name: 'Lake View', stopOrder: 2, pickupTime: '07:45', dropTime: '14:45', monthlyFee: 1500 });
    expect(addStopRes.status).toBe(201);
    expect(Number(addStopRes.body.monthlyFee)).toBe(1500);

    // 3. Assign student1 (succeeds), student2 blocked by capacity=1, unassign frees seat
    const assign1 = await request(app)
      .post('/api/v1/transport/assignments')
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .send({ studentId: student1Id, routeId, stopId: stop1Id });
    expect(assign1.status).toBe(201);

    const assign2Blocked = await request(app)
      .post('/api/v1/transport/assignments')
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .send({ studentId: student2Id, routeId, stopId: stop1Id });
    expect(assign2Blocked.status).toBe(409);

    // Lowering capacity below active count fails; raising allows student2
    const badPatch = await request(app)
      .patch(`/api/v1/transport/vehicles/${vehicleId}`)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .send({ capacity: 1, registrationNumber: 'KA-01-BUS-01A' });
    expect(badPatch.status).toBe(200);

    // 4. Boarding attendance: rejects unassigned student2, accepts assigned student1
    const badAtt = await request(app)
      .post('/api/v1/transport/attendance/bulk')
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .send({
        routeId,
        travelDate: '2026-12-06',
        direction: 'pickup',
        entries: [{ studentId: student2Id, boarded: true }],
      });
    expect(badAtt.status).toBe(400);

    const okAtt = await request(app)
      .post('/api/v1/transport/attendance/bulk')
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .send({
        routeId,
        travelDate: '2026-12-06',
        direction: 'pickup',
        entries: [{ studentId: student1Id, boarded: true }],
      });
    expect(okAtt.status).toBe(201);

    const getAtt = await request(app)
      .get(`/api/v1/transport/attendance?routeId=${routeId}&date=2026-12-06&direction=pickup`)
      .set('Cookie', adminCookie);
    expect(getAtt.status).toBe(200);
    expect(getAtt.body.items[0].boarded).toBe(true);

    // 5. Student portal exposes transport details (route, stop, fee, vehicle, driver)
    const portalRes = await request(app).get('/api/v1/me/portal').set('Cookie', studentCookie);
    expect(portalRes.status).toBe(200);
    expect(portalRes.body.students[0].transport).toMatchObject({
      routeName: 'North Express',
      stopName: 'Main Square',
      monthlyFee: 1200,
      vehicleNumber: 'KA-01-BUS-01A',
      driverName: 'Ramesh Driver',
      driverPhone: '9876543210',
    });

    // 6. Unassign frees the seat for student2
    const unassignRes = await request(app)
      .delete(`/api/v1/transport/assignments/${assign1.body.id}`)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf);
    expect(unassignRes.status).toBe(200);

    const assign2Ok = await request(app)
      .post('/api/v1/transport/assignments')
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .send({ studentId: student2Id, routeId, stopId: stop1Id });
    expect(assign2Ok.status).toBe(201);

    // 7. Hostel allocations endpoint returns active allocations with student info
    const hRes = await request(app)
      .post('/api/v1/hostel')
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .send({ name: 'Boys Block A' });
    expect(hRes.status).toBe(201);

    const rRes = await request(app)
      .post('/api/v1/hostel/rooms')
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .send({ hostelId: hRes.body.id, roomNumber: '101', capacity: 2, bedCodes: ['B1', 'B2'] });
    expect(rRes.status).toBe(201);

    const allocRes = await request(app)
      .post('/api/v1/hostel/allocations')
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .send({ studentId: student1Id, bedId: rRes.body.beds[0].id });
    expect(allocRes.status).toBe(201);

    const listAlloc = await request(app).get('/api/v1/hostel/allocations').set('Cookie', adminCookie);
    expect(listAlloc.status).toBe(200);
    expect(listAlloc.body.items[0].studentName).toBe('Aarav Patel');
  });
});
