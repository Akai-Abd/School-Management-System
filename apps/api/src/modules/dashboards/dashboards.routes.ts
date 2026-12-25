import { Router, type Request } from 'express';
import { resolveRecordScope, type RecordScope } from '../../lib/scope.js';
import { requireAuth, requireSchoolContext } from '../../middleware/auth.js';

export const dashboardsRouter = Router();
dashboardsRouter.use(requireAuth, requireSchoolContext);

export async function buildDashboardSummary(
  auth: NonNullable<Request['auth']>,
  db: NonNullable<Request['tenantPrisma']>,
  scope?: RecordScope,
) {
  const can = (perm: string, mod: string) =>
    auth.enabledModules.has(mod) &&
    (auth.roles.includes('school_admin') || auth.permissions.has(perm));

  const isRestricted = Boolean(scope?.isRestricted);
  const readableStudentIds = scope ? [...scope.readableStudentIds] : [];
  const directStudentIds = scope ? [...scope.directStudentIds] : [];

  let canViewScopedFees = can('fees.view', 'fees');
  if (canViewScopedFees && isRestricted && scope?.isStudentOnly) {
    const settings = await db.schoolSetting.findFirst({ select: { studentFeeViewEnabled: true } });
    canViewScopedFees = Boolean(settings?.studentFeeViewEnabled);
  }
  const canQueryFees = canViewScopedFees && (!isRestricted || directStudentIds.length > 0);
  const feeStudentFilter = isRestricted ? { studentId: { in: directStudentIds } } : {};

  const leaveWhere = isRestricted
    ? {
        status: 'pending' as const,
        OR: [
          ...(readableStudentIds.length > 0 ? [{ studentId: { in: readableStudentIds } }] : []),
          ...(scope?.teacherStaffId ? [{ staffId: scope.teacherStaffId }] : []),
        ],
      }
    : { status: 'pending' as const };
  const hasLeaveScope = !isRestricted || readableStudentIds.length > 0 || Boolean(scope?.teacherStaffId);

  const [
    totalStudents,
    totalStaff,
    pendingLeaves,
    invAgg,
    payAgg,
    totalBooks,
    availableBookCopies,
    activeRoutes,
    occupiedBeds,
    totalBeds,
  ] = await Promise.all([
    can('students.view', 'students')
      ? isRestricted && readableStudentIds.length === 0
        ? 0
        : db.student.count({
            where: {
              deletedAt: null,
              status: 'active',
              ...(isRestricted ? { id: { in: readableStudentIds } } : {}),
            },
          })
      : 0,
    !isRestricted && can('staff.view', 'staff') ? db.staff.count({ where: { deletedAt: null, status: 'active' } }) : 0,
    can('attendance.view', 'attendance') && hasLeaveScope ? db.leaveRequest.count({ where: leaveWhere }) : 0,
    canQueryFees
      ? db.invoice.aggregate({
          where: { status: { not: 'cancelled' }, ...feeStudentFilter },
          _sum: { totalAmount: true, discountAmount: true, paidAmount: true },
        })
      : null,
    canQueryFees
      ? db.payment.aggregate({
          where: { instrumentStatus: { not: 'bounced' }, ...feeStudentFilter },
          _sum: { amount: true },
        })
      : null,
    can('library.view', 'library') ? db.book.count({}) : 0,
    can('library.view', 'library') ? db.bookCopy.count({ where: { status: 'available' } }) : 0,
    can('transport.view', 'transport') ? db.transportRoute.count({}) : 0,
    can('hostel.view', 'hostel') ? db.hostelBed.count({ where: { isOccupied: true } }) : 0,
    can('hostel.view', 'hostel') ? db.hostelBed.count({}) : 0,
  ]);

  const feeCollected = Number(payAgg?._sum.amount ?? 0);
  const feeOutstanding = invAgg
    ? Math.max(
        0,
        Number(invAgg._sum.totalAmount ?? 0) -
          Number(invAgg._sum.discountAmount ?? 0) -
          Number(invAgg._sum.paidAmount ?? 0),
      )
    : 0;

  return {
    roles: auth.roles,
    metrics: {
      totalStudents,
      totalStaff,
      pendingLeaves,
      feeCollected,
      feeOutstanding,
      totalBooks,
      availableBookCopies,
      activeRoutes,
      occupiedBeds,
      totalBeds,
    },
  };
}

dashboardsRouter.get('/summary', async (req, res, next) => {
  try {
    const scope = await resolveRecordScope(req);
    res.json(await buildDashboardSummary(req.auth!, req.tenantPrisma!, scope));
  } catch (err) {
    next(err);
  }
});
