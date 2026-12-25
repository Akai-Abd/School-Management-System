import { Router } from 'express';
import {
  generatePayrollRunSchema,
  postPayrollRunSchema,
  upsertSalaryStructureSchema,
} from '@school-erp/contracts';
import { recordAuditLog } from '../../lib/audit.js';
import { Errors } from '../../lib/errors.js';
import { buildPayslipPdf } from '../../lib/pdf.js';
import { nextDocumentNumber, prisma } from '../../lib/prisma.js';
import { requireAuth, requireCsrf, requireModule, requirePermission, requireSchoolContext } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';

export function computePayslipAmounts(input: {
  basicPay: number;
  allowances: number;
  deductions: number;
  absentDays: number;
  daysInMonth: number;
}): { gross: number; totalDeductions: number; netPay: number } {
  const gross = Math.round((input.basicPay + input.allowances) * 100) / 100;
  const absenceCut =
    input.absentDays > 0 && input.daysInMonth > 0
      ? Math.round(((input.basicPay / input.daysInMonth) * input.absentDays) * 100) / 100
      : 0;
  const totalDeductions = Math.round((input.deductions + absenceCut) * 100) / 100;
  const netPay = Math.max(0, Math.round((gross - totalDeductions) * 100) / 100);
  return { gross, totalDeductions, netPay };
}

function getMonthRange(month: string): { start: Date; end: Date; daysInMonth: number } {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const start = new Date(Date.UTC(y, m - 1, 1));
  const end = new Date(Date.UTC(y, m, 0));
  return { start, end, daysInMonth: end.getUTCDate() };
}

export const payrollRouter = Router();
payrollRouter.use(requireAuth, requireSchoolContext, requireModule('staff'));

payrollRouter.get('/structures', requirePermission('staff.view'), async (req, res, next) => {
  try {
    const items = await req.tenantPrisma!.staffSalaryStructure.findMany({
      include: { staff: { select: { id: true, employeeCode: true, fullName: true, status: true } } },
      orderBy: { updatedAt: 'desc' },
    });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

payrollRouter.put('/structures/:staffId', requireCsrf, requirePermission('staff.update'), validateBody(upsertSalaryStructureSchema), async (req, res, next) => {
  try {
    const schoolId = req.auth!.activeSchoolId!;
    const staff = await req.tenantPrisma!.staff.findFirst({
      where: { id: req.params.staffId, deletedAt: null },
    });
    if (!staff) throw Errors.notFound('Staff member not found');

    const saved = await prisma.staffSalaryStructure.upsert({
      where: { staffId_schoolId: { staffId: staff.id, schoolId } },
      update: {
        basicPay: req.body.basicPay,
        allowances: req.body.allowances,
        deductions: req.body.deductions,
      },
      create: {
        schoolId,
        staffId: staff.id,
        basicPay: req.body.basicPay,
        allowances: req.body.allowances,
        deductions: req.body.deductions,
      },
    });
    res.json(saved);
  } catch (err) {
    next(err);
  }
});

payrollRouter.get('/runs', requirePermission('staff.view'), async (req, res, next) => {
  try {
    const items = await req.tenantPrisma!.payrollRun.findMany({
      include: {
        payslips: {
          include: { staff: { select: { employeeCode: true, fullName: true } } },
        },
      },
      orderBy: { month: 'desc' },
      take: 24,
    });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

payrollRouter.post('/runs', requireCsrf, requirePermission('staff.update'), validateBody(generatePayrollRunSchema), async (req, res, next) => {
  try {
    const schoolId = req.auth!.activeSchoolId!;
    const month = req.body.month as string;

    const existing = await req.tenantPrisma!.payrollRun.findFirst({ where: { month } });
    if (existing) throw Errors.conflict(`Payroll run for ${month} already exists`);

    const structures = await req.tenantPrisma!.staffSalaryStructure.findMany({
      include: { staff: { select: { id: true, status: true, deletedAt: true } } },
    });
    const activeStructures = structures.filter((s) => s.staff.deletedAt === null && s.staff.status === 'active');
    if (activeStructures.length === 0) {
      throw Errors.badRequest('No active staff salary structures configured');
    }

    const { start, end, daysInMonth } = getMonthRange(month);
    const attendances = await req.tenantPrisma!.staffAttendance.findMany({
      where: {
        staffId: { in: activeStructures.map((s) => s.staffId) },
        attendanceDate: { gte: start, lte: end },
      },
    });

    const slipRows = activeStructures.map((s) => {
      const att = attendances.filter((a) => a.staffId === s.staffId);
      const presentDays = att.filter((a) => a.status === 'present' || a.status === 'late').length;
      const absentDays = att.filter((a) => a.status === 'absent').length;
      const calc = computePayslipAmounts({
        basicPay: Number(s.basicPay),
        allowances: Number(s.allowances),
        deductions: Number(s.deductions),
        absentDays,
        daysInMonth,
      });
      return {
        staffId: s.staffId,
        basicPay: Number(s.basicPay),
        allowances: Number(s.allowances),
        deductions: calc.totalDeductions,
        netPay: calc.netPay,
        gross: calc.gross,
        presentDays,
        absentDays,
      };
    });

    const totalGross = Math.round(slipRows.reduce((sum, r) => sum + r.gross, 0) * 100) / 100;
    const totalDeductions = Math.round(slipRows.reduce((sum, r) => sum + r.deductions, 0) * 100) / 100;
    const totalNet = Math.round(slipRows.reduce((sum, r) => sum + r.netPay, 0) * 100) / 100;

    const run = await prisma.payrollRun.create({
      data: {
        schoolId,
        month,
        status: 'draft',
        totalGross,
        totalDeductions,
        totalNet,
        createdByUserId: req.auth!.userId,
        payslips: {
          create: slipRows.map(({ gross: _g, ...row }) => row),
        },
      },
      include: {
        payslips: { include: { staff: { select: { employeeCode: true, fullName: true } } } },
      },
    });

    await recordAuditLog({
      schoolId,
      actorUserId: req.auth!.userId,
      action: 'payroll.generated',
      entityType: 'payroll_run',
      entityId: run.id,
      metadata: { month, count: slipRows.length, totalNet },
      ipAddress: req.ip,
      requestId: req.requestId,
    });

    res.status(201).json(run);
  } catch (err) {
    next(err);
  }
});

payrollRouter.post('/runs/:id/post', requireCsrf, requirePermission('accounting.create'), validateBody(postPayrollRunSchema), async (req, res, next) => {
  try {
    const schoolId = req.auth!.activeSchoolId!;
    const run = await req.tenantPrisma!.payrollRun.findFirst({ where: { id: req.params.id } });
    if (!run) throw Errors.notFound('Payroll run not found');
    if (run.status === 'posted') throw Errors.conflict('Payroll run is already posted');

    const [expenseAcc, payableAcc] = await Promise.all([
      req.tenantPrisma!.account.findFirst({ where: { id: req.body.expenseAccountId } }),
      req.tenantPrisma!.account.findFirst({ where: { id: req.body.payableAccountId } }),
    ]);
    if (!expenseAcc || !payableAcc) throw Errors.badRequest('Accounting accounts not found in school');

    const entryDate = new Date();
    const closedPeriod = await req.tenantPrisma!.accountingPeriod.findFirst({
      where: { isClosed: true, startDate: { lte: entryDate }, endDate: { gte: entryDate } },
    });
    if (closedPeriod) throw Errors.forbidden(`Accounting period '${closedPeriod.name}' is closed`);

    const totalNet = Number(run.totalNet);
    if (totalNet <= 0) throw Errors.badRequest('Payroll run net amount must be positive to post');

    const updated = await prisma.$transaction(async (tx) => {
      const claimed = await tx.payrollRun.updateMany({
        where: { id: run.id, schoolId, status: 'draft' },
        data: { status: 'posted' },
      });
      if (claimed.count === 0) {
        throw Errors.conflict('Payroll run is already posted');
      }
      const journalNumber = await nextDocumentNumber(tx, schoolId, 'journal');
      const journal = await tx.journalEntry.create({
        data: {
          schoolId,
          journalNumber,
          entryDate,
          description: `Staff payroll for ${run.month}`,
          createdByUserId: req.auth!.userId,
          lines: {
            create: [
              { accountId: expenseAcc.id, debit: totalNet, credit: 0, memo: `Payroll ${run.month}` },
              { accountId: payableAcc.id, debit: 0, credit: totalNet, memo: `Payroll ${run.month}` },
            ],
          },
        },
      });
      await tx.payslip.updateMany({
        where: { schoolId, payrollRunId: run.id },
        data: { paidAt: entryDate },
      });
      return tx.payrollRun.update({
        where: { id: run.id },
        data: { journalEntryId: journal.id },
      });
    });

    res.json(updated);
  } catch (err) {
    next(err);
  }
});

payrollRouter.get('/payslips/:id.pdf', requirePermission('staff.view'), async (req, res, next) => {
  try {
    const schoolId = req.auth!.activeSchoolId!;
    const slip = await req.tenantPrisma!.payslip.findFirst({
      where: { id: req.params.id },
      include: {
        payrollRun: true,
        staff: { select: { employeeCode: true, fullName: true } },
      },
    });
    if (!slip) throw Errors.notFound('Payslip not found');

    const school = await prisma.school.findUnique({ where: { id: schoolId }, select: { name: true } });
    const pdf = await buildPayslipPdf({
      schoolName: school?.name ?? 'School ERP',
      month: slip.payrollRun.month,
      employeeCode: slip.staff.employeeCode,
      staffName: slip.staff.fullName,
      basicPay: String(slip.basicPay),
      allowances: String(slip.allowances),
      deductions: String(slip.deductions),
      netPay: String(slip.netPay),
      presentDays: slip.presentDays,
      absentDays: slip.absentDays,
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="payslip-${slip.staff.employeeCode}-${slip.payrollRun.month}.pdf"`);
    res.send(pdf);
  } catch (err) {
    next(err);
  }
});
