import { Router } from 'express';
import { createBookSchema, issueBookSchema } from '@school-erp/contracts';
import { recordAuditLog } from '../../lib/audit.js';
import { Errors } from '../../lib/errors.js';
import { prisma } from '../../lib/prisma.js';
import { requireAuth, requireCsrf, requireModule, requirePermission, requireSchoolContext } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';

export function calculateOverdueFine(dueDate: Date, returnedAt: Date, dailyRate = 10): number {
  const dueDay = Date.UTC(dueDate.getUTCFullYear(), dueDate.getUTCMonth(), dueDate.getUTCDate());
  const returnDay = Date.UTC(returnedAt.getUTCFullYear(), returnedAt.getUTCMonth(), returnedAt.getUTCDate());
  const overdueDays = Math.max(0, Math.floor((returnDay - dueDay) / (24 * 60 * 60 * 1000)));
  return Math.round(overdueDays * dailyRate * 100) / 100;
}

export const libraryRouter = Router();
libraryRouter.use(requireAuth, requireSchoolContext, requireModule('library'));

libraryRouter.get('/books', requirePermission('library.view'), async (req, res, next) => {
  try {
    const items = await req.tenantPrisma!.book.findMany({
      include: { copies: { include: { issues: { where: { returnedAt: null } } } } },
      orderBy: { title: 'asc' },
    });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

libraryRouter.post('/books', requireCsrf, requirePermission('library.create'), validateBody(createBookSchema), async (req, res, next) => {
  try {
    const schoolId = req.auth!.activeSchoolId!;
    const created = await prisma.book.create({
      data: {
        schoolId,
        title: req.body.title,
        author: req.body.author,
        publisher: req.body.publisher,
        isbn: req.body.isbn,
        copies: {
          create: req.body.accessionNumbers.map((accessionNumber: string) => ({ accessionNumber })),
        },
      },
      include: { copies: true },
    });
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

libraryRouter.get('/issues', requirePermission('library.view'), async (req, res, next) => {
  try {
    const issues = await req.tenantPrisma!.bookIssue.findMany({
      include: { copy: { include: { book: true } } },
      orderBy: { issuedAt: 'desc' },
      take: 100,
    });
    const studentIds = [...new Set(issues.map((i) => i.studentId).filter((id): id is string => Boolean(id)))];
    const staffIds = [...new Set(issues.map((i) => i.staffId).filter((id): id is string => Boolean(id)))];
    const [students, staff] = await Promise.all([
      studentIds.length
        ? req.tenantPrisma!.student.findMany({
            where: { id: { in: studentIds }, deletedAt: null },
            select: { id: true, firstName: true, lastName: true, admissionNumber: true },
          })
        : [],
      staffIds.length
        ? req.tenantPrisma!.staff.findMany({
            where: { id: { in: staffIds }, deletedAt: null },
            select: { id: true, fullName: true, employeeCode: true },
          })
        : [],
    ]);
    const studentById = new Map(students.map((s) => [s.id, `${s.firstName} ${s.lastName} (${s.admissionNumber})`]));
    const staffById = new Map(staff.map((s) => [s.id, `${s.fullName} (${s.employeeCode})`]));

    res.json({
      items: issues.map((iss) => ({
        ...iss,
        borrowerName: iss.studentId
          ? studentById.get(iss.studentId) ?? iss.studentId
          : iss.staffId
            ? staffById.get(iss.staffId) ?? iss.staffId
            : '—',
      })),
    });
  } catch (err) {
    next(err);
  }
});

libraryRouter.post('/issues', requireCsrf, requirePermission('library.create'), validateBody(issueBookSchema), async (req, res, next) => {
  try {
    const schoolId = req.auth!.activeSchoolId!;
    if (req.body.borrowerType === 'student') {
      const student = await req.tenantPrisma!.student.findFirst({
        where: { id: req.body.studentId, deletedAt: null },
        select: { id: true },
      });
      if (!student) throw Errors.notFound('Student not found');
    } else if (req.body.borrowerType === 'staff') {
      const staff = await req.tenantPrisma!.staff.findFirst({
        where: { id: req.body.staffId, deletedAt: null },
        select: { id: true },
      });
      if (!staff) throw Errors.notFound('Staff member not found');
    }

    const issue = await prisma.$transaction(async (tx) => {
      const [copy] = await tx.$queryRaw<Array<{ id: string; status: string }>>`
        SELECT id, status FROM book_copies
        WHERE id = ${req.body.copyId}::uuid AND school_id = ${schoolId}::uuid
        FOR UPDATE
      `;
      if (!copy) throw Errors.notFound('Book copy not found');
      if (copy.status !== 'available') throw Errors.conflict('Book copy is not available for issue');

      await tx.bookCopy.update({ where: { id: copy.id }, data: { status: 'issued' } });
      return tx.bookIssue.create({
        data: {
          schoolId,
          copyId: copy.id,
          borrowerType: req.body.borrowerType,
          studentId: req.body.studentId,
          staffId: req.body.staffId,
          dueDate: new Date(req.body.dueDate),
        },
      });
    });

    res.status(201).json(issue);
  } catch (err) {
    next(err);
  }
});

libraryRouter.post('/issues/:id/return', requireCsrf, requirePermission('library.update'), async (req, res, next) => {
  try {
    const schoolId = req.auth!.activeSchoolId!;
    const issueId = req.params.id;
    if (!issueId) throw Errors.badRequest('Issue ID is required');

    const returnedAt = new Date();
    const { fineAmount } = await prisma.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<Array<{ id: string; copy_id: string; due_date: Date; returned_at: Date | null }>>`
        SELECT id, copy_id, due_date, returned_at FROM book_issues
        WHERE id = ${issueId}::uuid AND school_id = ${schoolId}::uuid
        FOR UPDATE
      `;
      if (!locked) throw Errors.notFound('Book issue not found');
      if (locked.returned_at) throw Errors.badRequest('Book has already been returned');

      const fine = calculateOverdueFine(locked.due_date, returnedAt);
      await tx.bookIssue.update({
        where: { id: locked.id },
        data: { returnedAt, fineAmount: fine, finePaid: fine === 0 },
      });
      await tx.bookCopy.update({
        where: { id: locked.copy_id },
        data: { status: 'available' },
      });
      return { fineAmount: fine };
    });

    if (fineAmount > 0) {
      await recordAuditLog({
        schoolId,
        actorUserId: req.auth!.userId,
        action: 'library.fine_assessed',
        entityType: 'book_issue',
        entityId: issueId,
        metadata: { fineAmount },
        ipAddress: req.ip,
        requestId: req.requestId,
      });
    }

    res.json({ returnedAt, fineAmount });
  } catch (err) {
    next(err);
  }
});
