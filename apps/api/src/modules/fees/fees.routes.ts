import crypto from 'node:crypto';
import { Router } from 'express';
import {
  bulkGenerateInvoicesSchema,
  collectPaymentSchema,
  createFeeStructureSchema,
  createFeeTypeSchema,
  createInvoiceSchema,
  decideRefundSchema,
  requestRefundSchema,
  sendFeeRemindersSchema,
} from '@school-erp/contracts';
import type { Request } from 'express';
import { recordAuditLog } from '../../lib/audit.js';
import { Prisma } from '@prisma/client';
import { Errors } from '../../lib/errors.js';
import { notifyStudentGuardians } from '../../lib/messaging.js';
import { buildReceiptPdf } from '../../lib/pdf.js';
import { nextDocumentNumber, prisma, withTenantTx } from '../../lib/prisma.js';
import { resolveRecordScope } from '../../lib/scope.js';
import { requireAuth, requireCsrf, requireModule, requirePermission, requireSchoolContext } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';

export function computeInvoiceStatus(totalAmount: number, discountAmount: number, paidAmount: number): 'paid' | 'partial' | 'unpaid' {
  const netDue = Math.max(0, totalAmount - discountAmount);
  if (paidAmount >= netDue && netDue > 0) return 'paid';
  if (paidAmount > 0) return 'partial';
  return 'unpaid';
}

export function validatePaymentAllocation(
  paymentAmount: number,
  allocations: Array<{ invoiceId: string; amount: number }>,
  invoiceRemainingById: Map<string, number>,
): number {
  let allocatedTotal = 0;
  for (const alloc of allocations) {
    const remaining = invoiceRemainingById.get(alloc.invoiceId);
    if (remaining === undefined) throw Errors.badRequest(`Invoice ${alloc.invoiceId} not found`);
    if (alloc.amount > remaining) {
      throw Errors.badRequest(`Allocation ${alloc.amount} exceeds invoice remaining balance ${remaining}`);
    }
    allocatedTotal += alloc.amount;
  }
  if (allocatedTotal > paymentAmount) {
    throw Errors.badRequest(`Total allocations (${allocatedTotal}) cannot exceed payment amount (${paymentAmount})`);
  }
  return Math.round((paymentAmount - allocatedTotal) * 100) / 100;
}

export function assertDifferentApprover(requestedByUserId: string, approverUserId: string): void {
  if (requestedByUserId === approverUserId) {
    throw Errors.forbidden('Maker-checker policy: requester cannot approve their own request');
  }
}

async function resolveFeeScope(req: Request): Promise<{ isRestricted: boolean; studentIds: string[] }> {
  const scope = await resolveRecordScope(req);
  if (!scope.isRestricted) return { isRestricted: false, studentIds: [] };
  if (scope.isStudentOnly) {
    const settings = await req.tenantPrisma!.schoolSetting.findFirst({
      select: { studentFeeViewEnabled: true },
    });
    if (!settings?.studentFeeViewEnabled) {
      return { isRestricted: true, studentIds: [] };
    }
  }
  return { isRestricted: true, studentIds: [...scope.directStudentIds] };
}

export const feesRouter = Router();
feesRouter.use(requireAuth, requireSchoolContext, requireModule('fees'));

feesRouter.get('/fee-types', requirePermission('fees.view'), async (req, res, next) => {
  try {
    const items = await req.tenantPrisma!.feeType.findMany({ orderBy: { name: 'asc' } });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

feesRouter.post('/fee-types', requireCsrf, requirePermission('fees.create'), validateBody(createFeeTypeSchema), async (req, res, next) => {
  try {
    const created = await req.tenantPrisma!.feeType.create({
      data: { schoolId: req.auth!.activeSchoolId!, ...req.body },
    });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

feesRouter.get('/fee-structures', requirePermission('fees.view'), async (req, res, next) => {
  try {
    const items = await req.tenantPrisma!.feeStructure.findMany({
      include: { items: { include: { feeType: true } } },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

feesRouter.post('/fee-structures', requireCsrf, requirePermission('fees.create'), validateBody(createFeeStructureSchema), async (req, res, next) => {
  try {
    const schoolId = req.auth!.activeSchoolId!;
    const created = await prisma.feeStructure.create({
      data: {
        schoolId,
        academicYearId: req.body.academicYearId,
        classId: req.body.classId,
        name: req.body.name,
        items: {
          create: req.body.items.map((it: { feeTypeId: string; amount: number }) => ({
            feeTypeId: it.feeTypeId,
            amount: it.amount,
          })),
        },
      },
      include: { items: true },
    });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

feesRouter.get('/invoices', requirePermission('fees.view'), async (req, res, next) => {
  try {
    const feeScope = await resolveFeeScope(req);
    const items = await req.tenantPrisma!.invoice.findMany({
      where: feeScope.isRestricted ? { studentId: { in: feeScope.studentIds } } : undefined,
      include: { items: true },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

feesRouter.post('/invoices', requireCsrf, requirePermission('fees.create'), validateBody(createInvoiceSchema), async (req, res, next) => {
  try {
    const scope = await resolveRecordScope(req);
    if (scope.isRestricted) throw Errors.forbidden('Only finance staff can create invoices');
    const schoolId = req.auth!.activeSchoolId!;
    const totalAmount = req.body.items.reduce((sum: number, item: { amount: number }) => sum + item.amount, 0);
    if (req.body.discountAmount > totalAmount) {
      throw Errors.badRequest('Discount cannot exceed invoice total');
    }

    const created = await prisma.$transaction(async (tx) => {
      const invoiceNumber = await nextDocumentNumber(tx, schoolId, 'invoice');
      const invoice = await tx.invoice.create({
        data: {
          schoolId,
          studentId: req.body.studentId,
          academicYearId: req.body.academicYearId,
          invoiceNumber,
          dueDate: new Date(req.body.dueDate),
          totalAmount,
          discountAmount: req.body.discountAmount,
          status: computeInvoiceStatus(totalAmount, req.body.discountAmount, 0),
          items: {
            create: req.body.items.map((it: { feeTypeId: string; description: string; amount: number }) => ({
              feeTypeId: it.feeTypeId,
              description: it.description,
              amount: it.amount,
            })),
          },
        },
        include: { items: true },
      });

      await tx.financialEvent.create({
        data: {
          schoolId,
          eventType: 'invoice.created',
          entityType: 'invoice',
          entityId: invoice.id,
          amount: totalAmount - req.body.discountAmount,
          payload: { invoiceNumber },
          actorUserId: req.auth!.userId,
        },
      });
      return invoice;
    });

    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

feesRouter.get('/payments', requirePermission('fees.view'), async (req, res, next) => {
  try {
    const feeScope = await resolveFeeScope(req);
    const items = await req.tenantPrisma!.payment.findMany({
      where: feeScope.isRestricted ? { studentId: { in: feeScope.studentIds } } : undefined,
      include: { allocations: true, credits: true, refunds: true },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

feesRouter.post('/payments', requireCsrf, requirePermission('fees.create'), validateBody(collectPaymentSchema), async (req, res, next) => {
  try {
    const scope = await resolveRecordScope(req);
    if (scope.isRestricted) throw Errors.forbidden('Only finance staff can collect payments');
    const schoolId = req.auth!.activeSchoolId!;
    const idempotencyKey = req.header('idempotency-key');
    const routeKey = 'POST:/api/v1/fees/payments';
    const requestHash = crypto.createHash('sha256').update(JSON.stringify(req.body)).digest('hex');

    const txOutcome = await withTenantTx(schoolId, async (tx) => {
      if (idempotencyKey) {
        const existing = await tx.idempotencyKey.findUnique({
          where: { schoolId_key_route: { schoolId, key: idempotencyKey, route: routeKey } },
        });
        if (existing) {
          if (existing.requestHash !== requestHash) {
            throw Errors.conflict('Idempotency key reused with a different payload');
          }
          return { statusCode: existing.statusCode, body: existing.responseJson };
        }
      }

      const invoiceIds = [...new Set(req.body.allocations.map((a: { invoiceId: string }) => a.invoiceId) as string[])].sort();
      if (invoiceIds.length > 0) {
        await tx.$queryRaw`
          SELECT id FROM invoices
          WHERE id IN (${Prisma.join(invoiceIds.map((id) => Prisma.sql`${id}::uuid`))})
            AND school_id = ${schoolId}::uuid
          ORDER BY id
          FOR UPDATE
        `;
      }
      const invoices = invoiceIds.length
        ? await tx.invoice.findMany({ where: { id: { in: invoiceIds }, schoolId, studentId: req.body.studentId } })
        : [];
      const remainingById = new Map<string, number>();
      for (const inv of invoices) {
        const net = Number(inv.totalAmount) - Number(inv.discountAmount);
        remainingById.set(inv.id, Math.max(0, net - Number(inv.paidAmount)));
      }

      const creditRemainder = validatePaymentAllocation(req.body.amount, req.body.allocations, remainingById);
      const receiptNumber = await nextDocumentNumber(tx, schoolId, 'receipt');

      const payment = await tx.payment.create({
        data: {
          schoolId,
          studentId: req.body.studentId,
          receiptNumber,
          paymentDate: new Date(req.body.paymentDate),
          amount: req.body.amount,
          mode: req.body.mode,
          referenceNo: req.body.referenceNo,
          instrumentStatus: req.body.mode === 'cheque' ? 'received' : 'cleared',
          createdByUserId: req.auth!.userId,
        },
      });

      const paidByInvoice = new Map(invoices.map((i) => [i.id, Number(i.paidAmount)]));
      for (const alloc of req.body.allocations as Array<{ invoiceId: string; amount: number }>) {
        await tx.paymentAllocation.create({
          data: { schoolId, paymentId: payment.id, invoiceId: alloc.invoiceId, amount: alloc.amount },
        });
        const inv = invoices.find((i) => i.id === alloc.invoiceId)!;
        const newPaid = (paidByInvoice.get(inv.id) ?? Number(inv.paidAmount)) + alloc.amount;
        paidByInvoice.set(inv.id, newPaid);
        const updated = await tx.invoice.updateMany({
          where: { id: inv.id, schoolId, version: inv.version },
          data: {
            paidAmount: newPaid,
            status: computeInvoiceStatus(Number(inv.totalAmount), Number(inv.discountAmount), newPaid),
            version: { increment: 1 },
          },
        });
        if (updated.count === 0) {
          throw Errors.conflict('Invoice was modified concurrently; please retry');
        }
        inv.version += 1;
      }

      if (creditRemainder > 0) {
        await tx.studentCredit.create({
          data: {
            schoolId,
            studentId: req.body.studentId,
            paymentId: payment.id,
            amount: creditRemainder,
            remainingAmount: creditRemainder,
          },
        });
      }

      await tx.financialEvent.create({
        data: {
          schoolId,
          eventType: 'payment.collected',
          entityType: 'payment',
          entityId: payment.id,
          amount: req.body.amount,
          payload: { receiptNumber, mode: req.body.mode, creditRemainder },
          actorUserId: req.auth!.userId,
        },
      });

      if (idempotencyKey) {
        await tx.idempotencyKey.create({
          data: {
            schoolId,
            key: idempotencyKey,
            route: routeKey,
            requestHash,
            statusCode: 201,
            responseJson: payment as unknown as object,
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          },
        });
      }

      return { statusCode: 201, body: payment };
    });

    return res.status(txOutcome.statusCode).json(txOutcome.body);
  } catch (err) {
    next(err);
  }
});

feesRouter.get('/payments/:id/receipt', requirePermission('fees.view'), async (req, res, next) => {
  try {
    const feeScope = await resolveFeeScope(req);
    const payment = await req.tenantPrisma!.payment.findFirst({
      where: { id: req.params.id },
      include: { allocations: { include: { invoice: true } } },
    });
    if (!payment) throw Errors.notFound('Payment not found');
    if (feeScope.isRestricted && !feeScope.studentIds.includes(payment.studentId)) {
      throw Errors.forbidden('You do not have access to this receipt');
    }
    res.json({ receipt: payment });
  } catch (err) {
    next(err);
  }
});

feesRouter.get('/payments/:id/receipt.pdf', requirePermission('fees.view'), async (req, res, next) => {
  try {
    const schoolId = req.auth!.activeSchoolId!;
    const feeScope = await resolveFeeScope(req);
    const payment = await req.tenantPrisma!.payment.findFirst({
      where: { id: req.params.id },
      include: { allocations: { include: { invoice: true } } },
    });
    if (!payment) throw Errors.notFound('Payment not found');
    if (feeScope.isRestricted && !feeScope.studentIds.includes(payment.studentId)) {
      throw Errors.forbidden('You do not have access to this receipt');
    }

    const [school, student] = await Promise.all([
      prisma.school.findUnique({ where: { id: schoolId } }),
      req.tenantPrisma!.student.findFirst({ where: { id: payment.studentId } }),
    ]);

    const pdf = await buildReceiptPdf({
      schoolName: school?.name ?? 'School ERP',
      receiptNumber: payment.receiptNumber,
      paymentDate: payment.paymentDate.toISOString().slice(0, 10),
      studentName: student ? `${student.firstName} ${student.lastName}` : payment.studentId,
      admissionNumber: student?.admissionNumber ?? '—',
      amount: String(payment.amount),
      mode: payment.mode,
      allocations: payment.allocations.map((a) => ({
        invoiceNumber: a.invoice.invoiceNumber,
        amount: String(a.amount),
      })),
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${payment.receiptNumber}.pdf"`);
    res.send(pdf);
  } catch (err) {
    next(err);
  }
});

feesRouter.post('/payments/:id/bounce', requireCsrf, requirePermission('fees.update'), async (req, res, next) => {
  try {
    const scope = await resolveRecordScope(req);
    if (scope.isRestricted) throw Errors.forbidden('Only finance staff can mark payments bounced');
    const schoolId = req.auth!.activeSchoolId!;
    const paymentId = req.params.id;
    if (!paymentId) throw Errors.badRequest('Payment ID is required');

    const payment = await req.tenantPrisma!.payment.findFirst({
      where: { id: paymentId },
      include: { allocations: { where: { isReversed: false } } },
    });
    if (!payment) throw Errors.notFound('Payment not found');
    if (payment.mode !== 'cheque' || payment.instrumentStatus === 'bounced') {
      throw Errors.badRequest('Only active cheque payments can be marked bounced');
    }

    await withTenantTx(schoolId, async (tx) => {
      const [lockedPayment] = await tx.$queryRaw<Array<{ id: string; instrument_status: string }>>`
        SELECT id, instrument_status FROM payments
        WHERE id = ${payment.id}::uuid AND school_id = ${schoolId}::uuid
        FOR UPDATE
      `;
      if (!lockedPayment || lockedPayment.instrument_status === 'bounced') {
        throw Errors.badRequest('Only active cheque payments can be marked bounced');
      }
      await tx.payment.update({ where: { id: payment.id }, data: { instrumentStatus: 'bounced' } });

      const allocInvoiceIds = [...new Set(payment.allocations.map((a) => a.invoiceId))].sort();
      if (allocInvoiceIds.length > 0) {
        await tx.$queryRaw`
          SELECT id FROM invoices
          WHERE id IN (${Prisma.join(allocInvoiceIds.map((id) => Prisma.sql`${id}::uuid`))})
            AND school_id = ${schoolId}::uuid
          ORDER BY id
          FOR UPDATE
        `;
      }

      for (const alloc of payment.allocations) {
        await tx.paymentAllocation.update({ where: { id: alloc.id }, data: { isReversed: true } });
        const inv = await tx.invoice.findFirst({ where: { id: alloc.invoiceId, schoolId } });
        if (inv) {
          const nextPaid = Math.max(0, Number(inv.paidAmount) - Number(alloc.amount));
          await tx.invoice.update({
            where: { id: inv.id },
            data: {
              paidAmount: nextPaid,
              status: computeInvoiceStatus(Number(inv.totalAmount), Number(inv.discountAmount), nextPaid),
              version: { increment: 1 },
            },
          });
        }
      }

      await tx.financialEvent.create({
        data: {
          schoolId,
          eventType: 'payment.bounced',
          entityType: 'payment',
          entityId: payment.id,
          amount: Number(payment.amount),
          payload: { receiptNumber: payment.receiptNumber },
          actorUserId: req.auth!.userId,
        },
      });
    });

    await recordAuditLog({
      schoolId,
      actorUserId: req.auth!.userId,
      action: 'payment.cheque_bounced',
      entityType: 'payment',
      entityId: payment.id,
      ipAddress: req.ip,
      requestId: req.requestId,
    });

    res.json({ bounced: true });
  } catch (err) {
    next(err);
  }
});

feesRouter.get('/refunds', requirePermission('fees.view'), async (req, res, next) => {
  try {
    const feeScope = await resolveFeeScope(req);
    const items = await req.tenantPrisma!.paymentRefund.findMany({
      where: feeScope.isRestricted ? { payment: { studentId: { in: feeScope.studentIds } } } : undefined,
      orderBy: { createdAt: 'desc' },
    });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

feesRouter.post('/refunds', requireCsrf, requirePermission('fees.create'), validateBody(requestRefundSchema), async (req, res, next) => {
  try {
    const schoolId = req.auth!.activeSchoolId!;
    const feeScope = await resolveFeeScope(req);
    const created = await withTenantTx(schoolId, async (tx) => {
      const [lockedPayment] = await tx.$queryRaw<Array<{ id: string; student_id: string; amount: string; instrument_status: string }>>`
        SELECT id, student_id, amount, instrument_status FROM payments
        WHERE id = ${req.body.paymentId}::uuid AND school_id = ${schoolId}::uuid
        FOR UPDATE
      `;
      if (!lockedPayment) throw Errors.notFound('Payment not found');
      if (feeScope.isRestricted && !feeScope.studentIds.includes(lockedPayment.student_id)) {
        throw Errors.forbidden('You can only request refunds for your linked student payments');
      }
      if (lockedPayment.instrument_status === 'bounced') throw Errors.badRequest('Cannot refund a bounced cheque');

      const existingRefunds = await tx.paymentRefund.findMany({
        where: { schoolId, paymentId: lockedPayment.id, status: { in: ['pending', 'approved'] } },
        select: { amount: true },
      });
      const alreadyRefunded = existingRefunds.reduce((sum, r) => sum + Number(r.amount), 0);
      if (req.body.amount > Number(lockedPayment.amount) - alreadyRefunded) {
        throw Errors.badRequest('Refund exceeds refundable payment balance');
      }

      return tx.paymentRefund.create({
        data: {
          schoolId,
          paymentId: lockedPayment.id,
          amount: req.body.amount,
          reason: req.body.reason,
          requestedByUserId: req.auth!.userId,
        },
      });
    });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

feesRouter.patch('/refunds/:id/decide', requireCsrf, requirePermission('fees.approve'), validateBody(decideRefundSchema), async (req, res, next) => {
  try {
    const scope = await resolveRecordScope(req);
    if (scope.isRestricted) throw Errors.forbidden('Only finance staff can decide refunds');
    const schoolId = req.auth!.activeSchoolId!;
    const refundId = req.params.id;
    if (!refundId) throw Errors.badRequest('Refund ID is required');
    const refund = await req.tenantPrisma!.paymentRefund.findFirst({ where: { id: refundId } });
    if (!refund) throw Errors.notFound('Refund request not found');
    if (refund.status !== 'pending') throw Errors.badRequest('Refund has already been decided');

    assertDifferentApprover(refund.requestedByUserId, req.auth!.userId);

    await prisma.$transaction(async (tx) => {
      const claimed = await tx.paymentRefund.updateMany({
        where: { id: refund.id, schoolId, status: 'pending' },
        data: { status: req.body.decision, approvedByUserId: req.auth!.userId },
      });
      if (claimed.count === 0) {
        throw Errors.badRequest('Refund has already been decided');
      }
      if (req.body.decision === 'approved') {
        await tx.financialEvent.create({
          data: {
            schoolId,
            eventType: 'refund.approved',
            entityType: 'payment_refund',
            entityId: refund.id,
            amount: Number(refund.amount),
            payload: { paymentId: refund.paymentId },
            actorUserId: req.auth!.userId,
          },
        });
      }
    });

    await recordAuditLog({
      schoolId,
      actorUserId: req.auth!.userId,
      action: `refund.${req.body.decision}`,
      entityType: 'payment_refund',
      entityId: refund.id,
      ipAddress: req.ip,
      requestId: req.requestId,
    });

    res.json({ status: req.body.decision });
  } catch (err) {
    next(err);
  }
});

feesRouter.get('/summary', requirePermission('fees.view'), async (req, res, next) => {
  try {
    const feeScope = await resolveFeeScope(req);
    const studentFilter = feeScope.isRestricted ? { studentId: { in: feeScope.studentIds } } : {};
    const [invAgg, payAgg, refAgg] = await Promise.all([
      req.tenantPrisma!.invoice.aggregate({
        where: { status: { not: 'cancelled' }, ...studentFilter },
        _sum: { totalAmount: true, discountAmount: true, paidAmount: true },
      }),
      req.tenantPrisma!.payment.aggregate({
        where: { instrumentStatus: { not: 'bounced' }, ...studentFilter },
        _sum: { amount: true },
      }),
      req.tenantPrisma!.paymentRefund.aggregate({
        where: {
          status: 'approved',
          ...(feeScope.isRestricted ? { payment: { studentId: { in: feeScope.studentIds } } } : {}),
        },
        _sum: { amount: true },
      }),
    ]);

    const totalInvoiced = Number(invAgg._sum.totalAmount ?? 0) - Number(invAgg._sum.discountAmount ?? 0);
    const totalCollected = Number(payAgg._sum.amount ?? 0);
    const totalRefunded = Number(refAgg._sum.amount ?? 0);
    const totalOutstanding = Math.max(0, totalInvoiced - Number(invAgg._sum.paidAmount ?? 0));

    res.json({ totalInvoiced, totalCollected, totalRefunded, totalOutstanding });
  } catch (err) {
    next(err);
  }
});

feesRouter.post('/invoices/bulk', requireCsrf, requirePermission('fees.create'), validateBody(bulkGenerateInvoicesSchema), async (req, res, next) => {
  try {
    const scope = await resolveRecordScope(req);
    if (scope.isRestricted) throw Errors.forbidden('Only finance staff can generate bulk invoices');
    const schoolId = req.auth!.activeSchoolId!;
    const { feeStructureId, academicYearId, classId, dueDate, discountAmount } = req.body;

    const structure = await req.tenantPrisma!.feeStructure.findFirst({
      where: { id: feeStructureId, academicYearId },
      include: { items: { include: { feeType: true } } },
    });
    if (!structure) throw Errors.notFound('Fee structure not found for selected academic year');

    const totalAmount = structure.items.reduce((sum, it) => sum + Number(it.amount), 0);
    if (discountAmount > totalAmount) {
      throw Errors.badRequest('Discount cannot exceed fee structure total');
    }

    const targetClassId = classId ?? structure.classId ?? undefined;
    const enrollments = await req.tenantPrisma!.studentEnrollment.findMany({
      where: {
        academicYearId,
        status: 'active',
        ...(targetClassId ? { classId: targetClassId } : {}),
      },
      select: { studentId: true },
    });

    const studentIds = [...new Set(enrollments.map((e) => e.studentId))];
    if (studentIds.length === 0) {
      return res.status(201).json({ createdCount: 0, skippedCount: 0 });
    }

    const dueDateObj = new Date(dueDate);
    const existingInvoices = await req.tenantPrisma!.invoice.findMany({
      where: {
        academicYearId,
        dueDate: dueDateObj,
        studentId: { in: studentIds },
        status: { not: 'cancelled' },
      },
      select: { studentId: true, items: { select: { description: true } } },
    });
    const alreadyBilled = new Set(
      existingInvoices
        .filter((inv) => inv.items.some((it) => it.description.startsWith(`${structure.name}:`)))
        .map((inv) => inv.studentId),
    );
    const toBill = studentIds.filter((id) => !alreadyBilled.has(id));

    await prisma.$transaction(async (tx) => {
      for (const studentId of toBill) {
        const invoiceNumber = await nextDocumentNumber(tx, schoolId, 'invoice');
        const invoice = await tx.invoice.create({
          data: {
            schoolId,
            studentId,
            academicYearId,
            invoiceNumber,
            dueDate: dueDateObj,
            totalAmount,
            discountAmount,
            status: computeInvoiceStatus(totalAmount, discountAmount, 0),
            items: {
              create: structure.items.map((it) => ({
                feeTypeId: it.feeTypeId,
                description: `${structure.name}: ${it.feeType.name}`,
                amount: it.amount,
              })),
            },
          },
        });
        await tx.financialEvent.create({
          data: {
            schoolId,
            eventType: 'invoice.created',
            entityType: 'invoice',
            entityId: invoice.id,
            amount: totalAmount - discountAmount,
            payload: { invoiceNumber, bulk: true, feeStructureId },
            actorUserId: req.auth!.userId,
          },
        });
      }
    });

    res.status(201).json({ createdCount: toBill.length, skippedCount: studentIds.length - toBill.length });
  } catch (err) {
    next(err);
  }
});

feesRouter.post('/reminders', requireCsrf, requirePermission('fees.create'), validateBody(sendFeeRemindersSchema), async (req, res, next) => {
  try {
    const scope = await resolveRecordScope(req);
    if (scope.isRestricted) throw Errors.forbidden('Only finance staff can send fee reminders');
    const schoolId = req.auth!.activeSchoolId!;
    const cutoff = new Date(Date.now() + Number(req.body.includeUpcomingDays) * 86_400_000);
    const dueInvoices = await req.tenantPrisma!.invoice.findMany({
      where: {
        status: { in: ['unpaid', 'partial'] },
        dueDate: { lte: cutoff },
      },
      orderBy: { dueDate: 'asc' },
    });

    const byStudent = new Map<string, { count: number; totalRemaining: number; earliestDue: Date }>();
    for (const inv of dueInvoices) {
      const rem = Math.max(0, Number(inv.totalAmount) - Number(inv.discountAmount) - Number(inv.paidAmount));
      if (rem <= 0) continue;
      const curr = byStudent.get(inv.studentId) ?? { count: 0, totalRemaining: 0, earliestDue: inv.dueDate };
      curr.count += 1;
      curr.totalRemaining += rem;
      if (inv.dueDate < curr.earliestDue) curr.earliestDue = inv.dueDate;
      byStudent.set(inv.studentId, curr);
    }

    const result = await notifyStudentGuardians({
      schoolId,
      studentIds: [...byStudent.keys()],
      category: 'fee_due',
      channel: req.body.channel,
      buildMessage: (student) => {
        const info = byStudent.get(student.id)!;
        return {
          title: `Fee Reminder: ${student.firstName} ${student.lastName}`,
          body: `${info.count} invoice(s) totaling ${info.totalRemaining.toFixed(2)} due by ${info.earliestDue.toISOString().slice(0, 10)}.`,
        };
      },
    });

    res.json({ studentsNotified: byStudent.size, ...result });
  } catch (err) {
    next(err);
  }
});
