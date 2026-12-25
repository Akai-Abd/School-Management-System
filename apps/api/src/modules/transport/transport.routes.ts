import type { Prisma } from '@prisma/client';
import { Router, type Request } from 'express';
import {
  assignTransportSchema,
  bulkTransportAttendanceSchema,
  createRouteSchema,
  createVehicleSchema,
  routeStopInputSchema,
  updateRouteSchema,
  updateRouteStopSchema,
  updateVehicleSchema,
} from '@school-erp/contracts';
import { recordAuditLog } from '../../lib/audit.js';
import { Errors } from '../../lib/errors.js';
import { prisma } from '../../lib/prisma.js';
import { requireAuth, requireCsrf, requireModule, requirePermission, requireSchoolContext } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';

export function assertVehicleCapacity(capacity: number, activeAssignments: number): void {
  if (activeAssignments >= capacity) {
    throw Errors.conflict(`Vehicle capacity (${capacity}) reached`);
  }
}

async function resolveCallerDriverStaffId(req: Request): Promise<string | null> {
  const staff = await req.tenantPrisma!.staff.findFirst({
    where: { userId: req.auth!.userId, deletedAt: null },
    select: { id: true },
  });
  return staff?.id ?? null;
}

async function syncRouteDrivers(
  tx: Prisma.TransactionClient,
  schoolId: string,
  routeId: string,
  driverStaffIds: string[],
): Promise<void> {
  const uniqueIds = [...new Set(driverStaffIds)];
  if (uniqueIds.length > 0) {
    const found = await tx.staff.findMany({
      where: { id: { in: uniqueIds }, schoolId, deletedAt: null },
      select: { id: true },
    });
    if (found.length !== uniqueIds.length) {
      throw Errors.badRequest('One or more selected driver staff members were not found');
    }
  }
  await tx.transportRouteDriver.deleteMany({ where: { schoolId, routeId } });
  if (uniqueIds.length > 0) {
    await tx.transportRouteDriver.createMany({
      data: uniqueIds.map((staffId, idx) => ({
        schoolId,
        routeId,
        staffId,
        isPrimary: idx === 0,
      })),
    });
  }
}

export const transportRouter = Router();
transportRouter.use(requireAuth, requireSchoolContext, requireModule('transport'));

transportRouter.get('/vehicles', requirePermission('transport.view'), async (req, res, next) => {
  try {
    const vehicles = await req.tenantPrisma!.vehicle.findMany({ orderBy: { registrationNumber: 'asc' } });
    const driverIds = [...new Set(vehicles.map((v) => v.driverStaffId).filter((id): id is string => Boolean(id)))];
    const drivers = driverIds.length
      ? await req.tenantPrisma!.staff.findMany({
          where: { id: { in: driverIds }, deletedAt: null },
          select: { id: true, fullName: true, phone: true },
        })
      : [];
    const driverById = new Map(drivers.map((d) => [d.id, d]));

    res.json({
      items: vehicles.map((v) => {
        const driver = v.driverStaffId ? driverById.get(v.driverStaffId) ?? null : null;
        return { ...v, driverName: driver?.fullName ?? null, driverPhone: driver?.phone ?? null };
      }),
    });
  } catch (err) {
    next(err);
  }
});

transportRouter.post('/vehicles', requireCsrf, requirePermission('transport.create'), validateBody(createVehicleSchema), async (req, res, next) => {
  try {
    if (req.body.driverStaffId) {
      const driver = await req.tenantPrisma!.staff.findFirst({
        where: { id: req.body.driverStaffId, deletedAt: null },
        select: { id: true },
      });
      if (!driver) throw Errors.badRequest('Selected driver staff member not found');
    }

    const created = await req.tenantPrisma!.vehicle.create({
      data: {
        schoolId: req.auth!.activeSchoolId!,
        registrationNumber: req.body.registrationNumber,
        capacity: req.body.capacity,
        driverStaffId: req.body.driverStaffId,
        insuranceExpiry: req.body.insuranceExpiry ? new Date(req.body.insuranceExpiry) : undefined,
        fitnessExpiry: req.body.fitnessExpiry ? new Date(req.body.fitnessExpiry) : undefined,
      },
    });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

transportRouter.patch('/vehicles/:id', requireCsrf, requirePermission('transport.create'), validateBody(updateVehicleSchema), async (req, res, next) => {
  try {
    const vehicleId = req.params.id;
    if (!vehicleId) throw Errors.badRequest('Vehicle ID is required');
    const existing = await req.tenantPrisma!.vehicle.findFirst({
      where: { id: vehicleId },
      include: { routes: { include: { assignments: { where: { isActive: true }, select: { id: true } } } } },
    });
    if (!existing) throw Errors.notFound('Vehicle not found');

    if (req.body.capacity !== undefined) {
      const maxAssigned = existing.routes.reduce((max, r) => Math.max(max, r.assignments.length), 0);
      if (req.body.capacity < maxAssigned) {
        throw Errors.conflict(`Capacity cannot be lower than active assigned students (${maxAssigned})`);
      }
    }

    if (req.body.driverStaffId) {
      const driver = await req.tenantPrisma!.staff.findFirst({
        where: { id: req.body.driverStaffId, deletedAt: null },
        select: { id: true },
      });
      if (!driver) throw Errors.badRequest('Selected driver staff member not found');
    }

    const updated = await req.tenantPrisma!.vehicle.update({
      where: { id: existing.id },
      data: {
        ...(req.body.registrationNumber !== undefined ? { registrationNumber: req.body.registrationNumber } : {}),
        ...(req.body.capacity !== undefined ? { capacity: req.body.capacity } : {}),
        ...(req.body.driverStaffId !== undefined ? { driverStaffId: req.body.driverStaffId } : {}),
        ...(req.body.insuranceExpiry !== undefined
          ? { insuranceExpiry: req.body.insuranceExpiry ? new Date(req.body.insuranceExpiry) : null }
          : {}),
        ...(req.body.fitnessExpiry !== undefined
          ? { fitnessExpiry: req.body.fitnessExpiry ? new Date(req.body.fitnessExpiry) : null }
          : {}),
        ...(req.body.isActive !== undefined ? { isActive: req.body.isActive } : {}),
      },
    });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

transportRouter.delete('/vehicles/:id', requireCsrf, requirePermission('transport.create'), async (req, res, next) => {
  try {
    const vehicleId = req.params.id;
    if (!vehicleId) throw Errors.badRequest('Vehicle ID is required');
    const existing = await req.tenantPrisma!.vehicle.findFirst({
      where: { id: vehicleId },
      include: { routes: { include: { assignments: { where: { isActive: true }, select: { id: true } } } } },
    });
    if (!existing) throw Errors.notFound('Vehicle not found');
    const activeCount = existing.routes.reduce((sum, r) => sum + r.assignments.length, 0);
    if (activeCount > 0) {
      throw Errors.conflict('Cannot delete vehicle while routes assigned to it have active students');
    }
    await req.tenantPrisma!.vehicle.delete({ where: { id: existing.id } });
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

transportRouter.get('/routes', requirePermission('transport.view'), async (req, res, next) => {
  try {
    const isManager = req.auth!.permissions.has('transport.create');
    const callerDriverStaffId = isManager ? null : await resolveCallerDriverStaffId(req);
    if (!isManager && !callerDriverStaffId) {
      return res.json({ items: [] });
    }

    const routes = await req.tenantPrisma!.transportRoute.findMany({
      where: !isManager && callerDriverStaffId
        ? {
            OR: [
              { routeDrivers: { some: { staffId: callerDriverStaffId } } },
              { vehicle: { driverStaffId: callerDriverStaffId } },
            ],
          }
        : undefined,
      include: {
        vehicle: true,
        routeDrivers: { orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] },
        stops: { orderBy: { stopOrder: 'asc' } },
        assignments: { where: { isActive: true }, include: { stop: true } },
      },
      orderBy: { name: 'asc' },
    });

    const studentIds = [...new Set(routes.flatMap((r) => r.assignments.map((a) => a.studentId)))];
    const driverIds = [
      ...new Set([
        ...routes.map((r) => r.vehicle?.driverStaffId).filter((id): id is string => Boolean(id)),
        ...routes.flatMap((r) => r.routeDrivers.map((rd) => rd.staffId)),
      ]),
    ];

    const [students, drivers] = await Promise.all([
      studentIds.length
        ? req.tenantPrisma!.student.findMany({
            where: { id: { in: studentIds }, deletedAt: null },
            select: {
              id: true,
              admissionNumber: true,
              firstName: true,
              lastName: true,
              guardians: {
                include: { guardian: { select: { fullName: true, phone: true } } },
                orderBy: { isPrimary: 'desc' },
                take: 1,
              },
            },
          })
        : [],
      driverIds.length
        ? req.tenantPrisma!.staff.findMany({
            where: { id: { in: driverIds }, deletedAt: null },
            select: { id: true, fullName: true, phone: true, employeeCode: true },
          })
        : [],
    ]);

    const studentById = new Map(students.map((s) => [s.id, s]));
    const driverById = new Map(drivers.map((d) => [d.id, d]));

    res.json({
      items: routes.map((r) => {
        const vehicleDriver = r.vehicle?.driverStaffId ? driverById.get(r.vehicle.driverStaffId) ?? null : null;
        const explicitDrivers = r.routeDrivers
          .map((rd) => {
            const st = driverById.get(rd.staffId);
            return st
              ? { staffId: st.id, fullName: st.fullName, phone: st.phone, employeeCode: st.employeeCode, isPrimary: rd.isPrimary }
              : null;
          })
          .filter((d): d is NonNullable<typeof d> => Boolean(d));
        const routeDrivers = explicitDrivers.length > 0
          ? explicitDrivers
          : vehicleDriver
            ? [{ staffId: vehicleDriver.id, fullName: vehicleDriver.fullName, phone: vehicleDriver.phone, employeeCode: vehicleDriver.employeeCode, isPrimary: true }]
            : [];
        return {
          ...r,
          drivers: routeDrivers,
          vehicle: r.vehicle
            ? { ...r.vehicle, driverName: vehicleDriver?.fullName ?? null, driverPhone: vehicleDriver?.phone ?? null }
            : null,
          assignments: r.assignments.map((a) => {
            const st = studentById.get(a.studentId);
            const g = st?.guardians[0]?.guardian;
            return {
              ...a,
              studentName: st ? `${st.firstName} ${st.lastName}` : a.studentId,
              admissionNumber: st?.admissionNumber ?? '',
              guardianPhone: g?.phone ?? null,
              guardianName: g?.fullName ?? null,
            };
          }),
        };
      }),
    });
  } catch (err) {
    next(err);
  }
});

transportRouter.post('/routes', requireCsrf, requirePermission('transport.create'), validateBody(createRouteSchema), async (req, res, next) => {
  try {
    const schoolId = req.auth!.activeSchoolId!;
    if (req.body.vehicleId) {
      const vehicle = await req.tenantPrisma!.vehicle.findFirst({ where: { id: req.body.vehicleId }, select: { id: true } });
      if (!vehicle) throw Errors.badRequest('Selected vehicle not found');
    }

    const created = await prisma.$transaction(async (tx) => {
      const route = await tx.transportRoute.create({
        data: {
          schoolId,
          name: req.body.name,
          vehicleId: req.body.vehicleId,
          stops: {
            create: req.body.stops,
          },
        },
        include: { stops: true },
      });
      if (req.body.driverStaffIds) {
        await syncRouteDrivers(tx, schoolId, route.id, req.body.driverStaffIds);
      }
      return route;
    });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

transportRouter.patch('/routes/:id', requireCsrf, requirePermission('transport.create'), validateBody(updateRouteSchema), async (req, res, next) => {
  try {
    const schoolId = req.auth!.activeSchoolId!;
    const routeId = req.params.id;
    if (!routeId) throw Errors.badRequest('Route ID is required');
    const existing = await req.tenantPrisma!.transportRoute.findFirst({
      where: { id: routeId },
      include: { assignments: { where: { isActive: true }, select: { id: true } } },
    });
    if (!existing) throw Errors.notFound('Route not found');

    if (req.body.vehicleId) {
      const vehicle = await req.tenantPrisma!.vehicle.findFirst({ where: { id: req.body.vehicleId } });
      if (!vehicle) throw Errors.badRequest('Selected vehicle not found');
      if (existing.assignments.length > vehicle.capacity) {
        throw Errors.conflict(`Vehicle capacity (${vehicle.capacity}) is below assigned students (${existing.assignments.length})`);
      }
    }

    const updated = await prisma.$transaction(async (tx) => {
      const route = await tx.transportRoute.update({
        where: { id: existing.id },
        data: {
          ...(req.body.name !== undefined ? { name: req.body.name } : {}),
          ...(req.body.vehicleId !== undefined ? { vehicleId: req.body.vehicleId } : {}),
        },
      });
      if (req.body.driverStaffIds !== undefined) {
        await syncRouteDrivers(tx, schoolId, existing.id, req.body.driverStaffIds);
      }
      return route;
    });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

transportRouter.delete('/routes/:id', requireCsrf, requirePermission('transport.create'), async (req, res, next) => {
  try {
    const routeId = req.params.id;
    if (!routeId) throw Errors.badRequest('Route ID is required');
    const existing = await req.tenantPrisma!.transportRoute.findFirst({
      where: { id: routeId },
      include: { assignments: { where: { isActive: true }, select: { id: true } } },
    });
    if (!existing) throw Errors.notFound('Route not found');
    if (existing.assignments.length > 0) {
      throw Errors.conflict('Cannot delete route while active students are assigned');
    }
    await req.tenantPrisma!.transportRoute.delete({ where: { id: existing.id } });
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

transportRouter.post('/routes/:id/stops', requireCsrf, requirePermission('transport.create'), validateBody(routeStopInputSchema), async (req, res, next) => {
  try {
    const routeId = req.params.id;
    if (!routeId) throw Errors.badRequest('Route ID is required');
    const route = await req.tenantPrisma!.transportRoute.findFirst({ where: { id: routeId }, select: { id: true } });
    if (!route) throw Errors.notFound('Route not found');

    const created = await req.tenantPrisma!.routeStop.create({
      data: {
        schoolId: req.auth!.activeSchoolId!,
        routeId: route.id,
        name: req.body.name,
        stopOrder: req.body.stopOrder,
        pickupTime: req.body.pickupTime,
        dropTime: req.body.dropTime,
        monthlyFee: req.body.monthlyFee,
      },
    });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

transportRouter.patch('/stops/:stopId', requireCsrf, requirePermission('transport.create'), validateBody(updateRouteStopSchema), async (req, res, next) => {
  try {
    const stopId = req.params.stopId;
    if (!stopId) throw Errors.badRequest('Stop ID is required');
    const existing = await req.tenantPrisma!.routeStop.findFirst({ where: { id: stopId } });
    if (!existing) throw Errors.notFound('Route stop not found');

    const updated = await req.tenantPrisma!.routeStop.update({
      where: { id: existing.id },
      data: {
        ...(req.body.name !== undefined ? { name: req.body.name } : {}),
        ...(req.body.stopOrder !== undefined ? { stopOrder: req.body.stopOrder } : {}),
        ...(req.body.pickupTime !== undefined ? { pickupTime: req.body.pickupTime } : {}),
        ...(req.body.dropTime !== undefined ? { dropTime: req.body.dropTime } : {}),
        ...(req.body.monthlyFee !== undefined ? { monthlyFee: req.body.monthlyFee } : {}),
      },
    });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

transportRouter.delete('/stops/:stopId', requireCsrf, requirePermission('transport.create'), async (req, res, next) => {
  try {
    const stopId = req.params.stopId;
    if (!stopId) throw Errors.badRequest('Stop ID is required');
    const existing = await req.tenantPrisma!.routeStop.findFirst({
      where: { id: stopId },
      include: { assignments: { where: { isActive: true }, select: { id: true } } },
    });
    if (!existing) throw Errors.notFound('Route stop not found');
    if (existing.assignments.length > 0) {
      throw Errors.conflict('Cannot delete stop while active students are assigned');
    }
    await req.tenantPrisma!.routeStop.delete({ where: { id: existing.id } });
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

transportRouter.post('/assignments', requireCsrf, requirePermission('transport.create'), validateBody(assignTransportSchema), async (req, res, next) => {
  try {
    const schoolId = req.auth!.activeSchoolId!;
    const [route, student] = await Promise.all([
      req.tenantPrisma!.transportRoute.findFirst({
        where: { id: req.body.routeId },
        include: {
          vehicle: true,
          stops: { where: { id: req.body.stopId } },
          assignments: { where: { isActive: true } },
        },
      }),
      req.tenantPrisma!.student.findFirst({ where: { id: req.body.studentId, deletedAt: null }, select: { id: true } }),
    ]);
    if (!student) throw Errors.notFound('Student not found');
    if (!route) throw Errors.notFound('Route not found');
    if (route.stops.length === 0) throw Errors.badRequest('Stop does not belong to selected route');

    const alreadyOnRoute = route.assignments.some((a) => a.studentId === req.body.studentId);
    if (!alreadyOnRoute && route.vehicle) {
      assertVehicleCapacity(route.vehicle.capacity, route.assignments.length);
    }

    const assignment = await prisma.transportAssignment.upsert({
      where: { schoolId_studentId: { schoolId, studentId: req.body.studentId } },
      update: { routeId: route.id, stopId: req.body.stopId, isActive: true },
      create: { schoolId, studentId: req.body.studentId, routeId: route.id, stopId: req.body.stopId },
    });
    res.status(201).json(assignment);
  } catch (err) {
    next(err);
  }
});

transportRouter.delete('/assignments/:id', requireCsrf, requirePermission('transport.create'), async (req, res, next) => {
  try {
    const assignmentId = req.params.id;
    if (!assignmentId) throw Errors.badRequest('Assignment ID is required');
    const existing = await req.tenantPrisma!.transportAssignment.findFirst({ where: { id: assignmentId } });
    if (!existing) throw Errors.notFound('Transport assignment not found');

    await req.tenantPrisma!.transportAssignment.update({
      where: { id: existing.id },
      data: { isActive: false },
    });
    res.json({ unassigned: true });
  } catch (err) {
    next(err);
  }
});

transportRouter.get('/attendance', requirePermission('transport.view'), async (req, res, next) => {
  try {
    const routeId = typeof req.query.routeId === 'string' ? req.query.routeId : undefined;
    const rawDate = req.query.date === undefined ? new Date().toISOString().slice(0, 10) : String(req.query.date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
      throw Errors.badRequest('Invalid date format; expected YYYY-MM-DD');
    }
    const direction = req.query.direction === 'drop' ? 'drop' : 'pickup';
    const travelDate = new Date(`${rawDate}T00:00:00.000Z`);
    if (Number.isNaN(travelDate.getTime())) {
      throw Errors.badRequest('Invalid travel date');
    }

    const isManager = req.auth!.permissions.has('transport.create');
    let allowedRouteIds: string[] | null = null;
    if (!isManager) {
      const callerDriverStaffId = await resolveCallerDriverStaffId(req);
      if (!callerDriverStaffId) {
        return res.json({ items: [] });
      }
      const assignedRoutes = await req.tenantPrisma!.transportRoute.findMany({
        where: {
          OR: [
            { routeDrivers: { some: { staffId: callerDriverStaffId } } },
            { vehicle: { driverStaffId: callerDriverStaffId } },
          ],
        },
        select: { id: true },
      });
      allowedRouteIds = assignedRoutes.map((r) => r.id);
      if (allowedRouteIds.length === 0 || (routeId && !allowedRouteIds.includes(routeId))) {
        return res.json({ items: [] });
      }
    }

    const items = await req.tenantPrisma!.transportAttendance.findMany({
      where: {
        ...(routeId ? { routeId } : allowedRouteIds ? { routeId: { in: allowedRouteIds } } : {}),
        travelDate,
        direction,
      },
      orderBy: { studentId: 'asc' },
    });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

transportRouter.post('/attendance/bulk', requireCsrf, requirePermission('transport.update'), validateBody(bulkTransportAttendanceSchema), async (req, res, next) => {
  try {
    const schoolId = req.auth!.activeSchoolId!;
    const { routeId, travelDate, direction, entries } = req.body;
    const route = await req.tenantPrisma!.transportRoute.findFirst({
      where: { id: routeId },
      include: {
        vehicle: { select: { driverStaffId: true } },
        routeDrivers: { select: { staffId: true } },
        assignments: { where: { isActive: true }, select: { studentId: true } },
      },
    });
    if (!route) throw Errors.notFound('Route not found');
    if (!req.auth!.permissions.has('transport.create')) {
      const callerDriverStaffId = await resolveCallerDriverStaffId(req);
      const isAssignedDriver = Boolean(
        callerDriverStaffId &&
          (route.routeDrivers.some((rd) => rd.staffId === callerDriverStaffId) ||
            route.vehicle?.driverStaffId === callerDriverStaffId),
      );
      if (!isAssignedDriver) {
        throw Errors.forbidden('You can only mark boarding attendance for routes assigned to you');
      }
    }

    const assignedSet = new Set(route.assignments.map((a) => a.studentId));
    const invalid = entries.filter((e: { studentId: string }) => !assignedSet.has(e.studentId));
    if (invalid.length > 0) {
      throw Errors.badRequest('One or more students are not actively assigned to this route');
    }

    const parsedDate = new Date(`${travelDate}T00:00:00.000Z`);
    const saved = await prisma.$transaction(
      entries.map((entry: { studentId: string; boarded: boolean }) =>
        prisma.transportAttendance.upsert({
          where: {
            schoolId_routeId_studentId_travelDate_direction: {
              schoolId,
              routeId,
              studentId: entry.studentId,
              travelDate: parsedDate,
              direction,
            },
          },
          update: { boarded: entry.boarded },
          create: {
            schoolId,
            routeId,
            studentId: entry.studentId,
            travelDate: parsedDate,
            direction,
            boarded: entry.boarded,
          },
        }),
      ),
    );

    await recordAuditLog({
      schoolId,
      actorUserId: req.auth!.userId,
      action: 'transport.attendance_marked',
      entityType: 'transport_route',
      entityId: routeId,
      metadata: { travelDate, direction, count: saved.length },
      ipAddress: req.ip,
      requestId: req.requestId,
    });

    res.status(201).json({ count: saved.length, items: saved });
  } catch (err) {
    next(err);
  }
});
