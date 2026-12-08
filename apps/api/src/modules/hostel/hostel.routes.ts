import { Router } from 'express';
import { allocateHostelBedSchema, createHostelRoomSchema, createHostelSchema } from '@school-erp/contracts';
import { Errors } from '../../lib/errors.js';
import { prisma } from '../../lib/prisma.js';
import { requireAuth, requireCsrf, requireModule, requirePermission, requireSchoolContext } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';

export const hostelRouter = Router();
hostelRouter.use(requireAuth, requireSchoolContext, requireModule('hostel'));

hostelRouter.get('/', requirePermission('hostel.view'), async (req, res, next) => {
  try {
    const items = await req.tenantPrisma!.hostel.findMany({
      include: {
        rooms: { include: { beds: { orderBy: { bedCode: 'asc' } } }, orderBy: { roomNumber: 'asc' } },
      },
      orderBy: { name: 'asc' },
    });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

hostelRouter.get('/allocations', requirePermission('hostel.view'), async (req, res, next) => {
  try {
    const allocations = await req.tenantPrisma!.hostelAllocation.findMany({
      where: { vacatedAt: null },
      include: { bed: { include: { room: { include: { hostel: true } } } } },
      orderBy: { allocatedAt: 'desc' },
    });
    const studentIds = [...new Set(allocations.map((a) => a.studentId))];
    const students = studentIds.length
      ? await req.tenantPrisma!.student.findMany({
          where: { id: { in: studentIds }, deletedAt: null },
          select: { id: true, admissionNumber: true, firstName: true, lastName: true },
        })
      : [];
    const studentById = new Map(students.map((s) => [s.id, s]));

    res.json({
      items: allocations.map((a) => {
        const st = studentById.get(a.studentId);
        return {
          ...a,
          studentName: st ? `${st.firstName} ${st.lastName}` : a.studentId,
          admissionNumber: st?.admissionNumber ?? '',
        };
      }),
    });
  } catch (err) {
    next(err);
  }
});

hostelRouter.post('/', requireCsrf, requirePermission('hostel.create'), validateBody(createHostelSchema), async (req, res, next) => {
  try {
    const created = await req.tenantPrisma!.hostel.create({
      data: { schoolId: req.auth!.activeSchoolId!, ...req.body },
    });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

hostelRouter.post('/rooms', requireCsrf, requirePermission('hostel.create'), validateBody(createHostelRoomSchema), async (req, res, next) => {
  try {
    const schoolId = req.auth!.activeSchoolId!;
    if (req.body.bedCodes.length > req.body.capacity) {
      throw Errors.badRequest('Number of beds cannot exceed room capacity');
    }
    const hostel = await req.tenantPrisma!.hostel.findFirst({ where: { id: req.body.hostelId } });
    if (!hostel) throw Errors.notFound('Hostel not found');
    const created = await prisma.hostelRoom.create({
      data: {
        schoolId,
        hostelId: hostel.id,
        roomNumber: req.body.roomNumber,
        capacity: req.body.capacity,
        beds: {
          create: req.body.bedCodes.map((bedCode: string) => ({ bedCode })),
        },
      },
      include: { beds: true },
    });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

hostelRouter.post('/allocations', requireCsrf, requirePermission('hostel.create'), validateBody(allocateHostelBedSchema), async (req, res, next) => {
  try {
    const schoolId = req.auth!.activeSchoolId!;
    const student = await req.tenantPrisma!.student.findFirst({
      where: { id: req.body.studentId, deletedAt: null },
      select: { id: true },
    });
    if (!student) throw Errors.notFound('Student not found');

    const allocation = await prisma.$transaction(async (tx) => {
      const [bed] = await tx.$queryRaw<Array<{ id: string; is_occupied: boolean }>>`
        SELECT id, is_occupied FROM hostel_beds
        WHERE id = ${req.body.bedId}::uuid AND school_id = ${schoolId}::uuid
        FOR UPDATE
      `;
      if (!bed) throw Errors.notFound('Bed not found');
      if (bed.is_occupied) throw Errors.conflict('Bed is already occupied');

      const existingStudentAlloc = await tx.hostelAllocation.findFirst({
        where: { schoolId, studentId: student.id, vacatedAt: null },
      });
      if (existingStudentAlloc) throw Errors.conflict('Student already holds an active hostel allocation');

      await tx.hostelBed.update({ where: { id: bed.id }, data: { isOccupied: true } });
      return tx.hostelAllocation.create({
        data: { schoolId, studentId: student.id, bedId: bed.id },
      });
    });
    res.status(201).json(allocation);
  } catch (err) {
    next(err);
  }
});

hostelRouter.post('/allocations/:id/vacate', requireCsrf, requirePermission('hostel.update'), async (req, res, next) => {
  try {
    const allocId = req.params.id;
    if (!allocId) throw Errors.badRequest('Allocation ID is required');
    const alloc = await req.tenantPrisma!.hostelAllocation.findFirst({ where: { id: allocId } });
    if (!alloc) throw Errors.notFound('Allocation not found');
    if (alloc.vacatedAt) throw Errors.badRequest('Allocation is already vacated');

    await prisma.$transaction([
      prisma.hostelAllocation.update({ where: { id: alloc.id }, data: { vacatedAt: new Date() } }),
      prisma.hostelBed.update({ where: { id: alloc.bedId }, data: { isOccupied: false } }),
    ]);

    res.json({ vacated: true });
  } catch (err) {
    next(err);
  }
});
