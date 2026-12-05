import { Router, type Request } from 'express';
import { requireAuth, requireSchoolContext } from '../../middleware/auth.js';

export const dashboardsRouter = Router();
dashboardsRouter.use(requireAuth, requireSchoolContext);

export async function buildDashboardSummary(
  auth: NonNullable<Request['auth']>,
  db: NonNullable<Request['tenantPrisma']>,
) {
  const can = (perm: string, mod: string) =>
    auth.enabledModules.has(mod) &&
    (auth.roles.includes('school_admin') || auth.permissions.has(perm));

  const [
    totalStudents,
    totalStaff,
    pendingLeaves,
    invoices,
    payments,
    totalBooks,
    availableBookCopies,
    activeRoutes,
    occupiedBeds,
    totalBeds,
  ] = await Promise.all([
    can('students.view', 'students') ? db.student.count({ where: { deletedAt: null, status: 'active' } }) : 0,
    can('staff.view', 'staff') ? db.staff.count({ where: { deletedAt: null, status: 'active' } }) : 0,
    can('attendance.view', 'attendance') ? db.leaveRequest.count({ where: { status: 'pending' } }) : 0,
    can('fees.view', 'fees')
      ? db.invoice.findMany({ where: { status: { not: 'cancelled' } }, select: { totalAmount: true, discountAmount: true, paidAmount: true } })
      : [],
    can('fees.view', 'fees')
      ? db.payment.findMany({ where: { instrumentStatus: { not: 'bounced' } }, select: { amount: true } })
      : [],
    can('library.view', 'library') ? db.book.count({}) : 0,
    can('library.view', 'library') ? db.bookCopy.count({ where: { status: 'available' } }) : 0,
    can('transport.view', 'transport') ? db.transportRoute.count({}) : 0,
    can('hostel.view', 'hostel') ? db.hostelBed.count({ where: { isOccupied: true } }) : 0,
    can('hostel.view', 'hostel') ? db.hostelBed.count({}) : 0,
  ]);

  const feeCollected = payments.reduce((s, p) => s + Number(p.amount), 0);
  const feeOutstanding = invoices.reduce(
    (s, i) => s + Math.max(0, Number(i.totalAmount) - Number(i.discountAmount) - Number(i.paidAmount)),
    0,
  );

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
    res.json(await buildDashboardSummary(req.auth!, req.tenantPrisma!));
  } catch (err) {
    next(err);
  }
});
