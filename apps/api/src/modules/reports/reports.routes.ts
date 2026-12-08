import ExcelJS from 'exceljs';
import { Router } from 'express';
import { recordAuditLog } from '../../lib/audit.js';
import { requireAuth, requirePermission, requireSchoolContext } from '../../middleware/auth.js';

export function escapeSpreadsheetCell(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

export const reportsRouter = Router();
reportsRouter.use(requireAuth, requireSchoolContext);

reportsRouter.get('/students.xlsx', requirePermission('students.view'), async (req, res, next) => {
  try {
    const schoolId = req.auth!.activeSchoolId!;
    const students = await req.tenantPrisma!.student.findMany({
      where: { deletedAt: null },
      include: {
        enrollments: {
          where: { status: 'active' },
          include: { schoolClass: true, section: true },
        },
        guardians: { include: { guardian: true } },
      },
      orderBy: { admissionNumber: 'asc' },
    });

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Students');
    sheet.columns = [
      { header: 'Admission #', key: 'admissionNumber', width: 16 },
      { header: 'First Name', key: 'firstName', width: 18 },
      { header: 'Last Name', key: 'lastName', width: 18 },
      { header: 'Class', key: 'className', width: 16 },
      { header: 'Section', key: 'sectionName', width: 12 },
      { header: 'Primary Guardian', key: 'guardian', width: 24 },
      { header: 'Guardian Phone', key: 'phone', width: 16 },
      { header: 'Status', key: 'status', width: 12 },
    ];

    for (const s of students) {
      const enr = s.enrollments[0];
      const g = s.guardians[0]?.guardian;
      sheet.addRow({
        admissionNumber: escapeSpreadsheetCell(s.admissionNumber),
        firstName: escapeSpreadsheetCell(s.firstName),
        lastName: escapeSpreadsheetCell(s.lastName),
        className: escapeSpreadsheetCell(enr?.schoolClass.name ?? ''),
        sectionName: escapeSpreadsheetCell(enr?.section.name ?? ''),
        guardian: escapeSpreadsheetCell(g?.fullName ?? ''),
        phone: escapeSpreadsheetCell(g?.phone ?? ''),
        status: escapeSpreadsheetCell(s.status),
      });
    }

    await recordAuditLog({
      schoolId,
      actorUserId: req.auth!.userId,
      action: 'report.students_exported',
      entityType: 'student',
      ipAddress: req.ip,
      requestId: req.requestId,
    });

    const buffer = await workbook.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="students.xlsx"');
    res.send(Buffer.from(buffer));
  } catch (err) {
    next(err);
  }
});

export const meRouter = Router();
meRouter.use(requireAuth, requireSchoolContext);

meRouter.get('/portal', async (req, res, next) => {
  try {
    const userId = req.auth!.userId;
    const isStudentOnly = req.auth!.roles.includes('student') && !req.auth!.roles.includes('parent') && !req.auth!.roles.includes('school_admin');

    const [settings, guardianLinks, ownStudents] = await Promise.all([
      req.tenantPrisma!.schoolSetting.findFirst({}),
      req.tenantPrisma!.guardian.findMany({
        where: { userId, deletedAt: null },
        include: { students: { select: { studentId: true } } },
      }),
      req.tenantPrisma!.student.findMany({ where: { userId, deletedAt: null }, select: { id: true } }),
    ]);

    const studentIds = [
      ...new Set([
        ...guardianLinks.flatMap((g) => g.students.map((st) => st.studentId)),
        ...ownStudents.map((s) => s.id),
      ]),
    ];

    if (studentIds.length === 0) {
      return res.json({ students: [] });
    }

    const canViewFees = !isStudentOnly || Boolean(settings?.studentFeeViewEnabled);
    const canViewTransport = req.auth!.enabledModules.has('transport');

    const [students, attendances, marks, invoices, subjects, staffList, transportAssignments] = await Promise.all([
      req.tenantPrisma!.student.findMany({
        where: { id: { in: studentIds }, deletedAt: null },
        include: {
          enrollments: {
            where: { status: 'active' },
            include: { schoolClass: true, section: true },
          },
        },
      }),
      req.tenantPrisma!.studentAttendance.findMany({ where: { studentId: { in: studentIds } } }),
      req.tenantPrisma!.mark.findMany({
        where: { studentId: { in: studentIds }, examSubject: { exam: { isPublished: true } } },
        include: { examSubject: { include: { exam: true } } },
      }),
      canViewFees
        ? req.tenantPrisma!.invoice.findMany({
            where: { studentId: { in: studentIds } },
            include: { items: true },
            orderBy: { dueDate: 'desc' },
          })
        : Promise.resolve([]),
      req.tenantPrisma!.subject.findMany({ select: { id: true, name: true } }),
      req.tenantPrisma!.staff.findMany({ select: { id: true, fullName: true, phone: true } }),
      canViewTransport
        ? req.tenantPrisma!.transportAssignment.findMany({
            where: { studentId: { in: studentIds }, isActive: true },
            include: {
              route: {
                include: {
                  vehicle: true,
                  routeDrivers: { orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] },
                },
              },
              stop: true,
            },
          })
        : Promise.resolve([]),
    ]);

    const sectionIds = [...new Set(students.flatMap((st) => st.enrollments.map((e) => e.sectionId)))];
    const [homeworks, timetableEntries] = sectionIds.length
      ? await Promise.all([
          req.tenantPrisma!.homework.findMany({
            where: { sectionId: { in: sectionIds } },
            include: { submissions: { where: { studentId: { in: studentIds } } } },
            orderBy: { dueDate: 'desc' },
            take: 50,
          }),
          req.tenantPrisma!.timetableEntry.findMany({
            where: { sectionId: { in: sectionIds } },
            include: { period: true, classroom: true },
            orderBy: [{ dayOfWeek: 'asc' }, { period: { periodNumber: 'asc' } }],
          }),
        ])
      : [[], []];

    const subjectById = new Map(subjects.map((s) => [s.id, s.name]));
    const staffById = new Map(staffList.map((s) => [s.id, s]));
    const transportByStudentId = new Map(transportAssignments.map((t) => [t.studentId, t]));

    return res.json({
      students: students.map((st) => {
        const stAtt = attendances.filter((a) => a.studentId === st.id);
        const present = stAtt.filter((a) => a.status === 'present' || a.status === 'late').length;
        const stMarks = marks.filter((m) => m.studentId === st.id);
        const stInvoices = invoices.filter((i) => i.studentId === st.id);
        const activeSectionId = st.enrollments[0]?.sectionId;
        const stHomework = activeSectionId
          ? homeworks.filter((h) => h.sectionId === activeSectionId)
          : [];
        const stTimetable = activeSectionId
          ? timetableEntries.filter((t) => t.sectionId === activeSectionId)
          : [];

        return {
          id: st.id,
          admissionNumber: st.admissionNumber,
          name: `${st.firstName} ${st.lastName}`,
          enrollment: st.enrollments[0]
            ? `${st.enrollments[0].schoolClass.name} - ${st.enrollments[0].section.name}`
            : '—',
          attendanceSummary: { total: stAtt.length, present },
          publishedResultsCount: stMarks.length,
          examResults: stMarks.map((m) => ({
            examName: m.examSubject.exam.name,
            subjectName: subjectById.get(m.examSubject.subjectId) ?? m.examSubject.subjectId,
            status: m.status,
            marksObtained: m.marksObtained ? Number(m.marksObtained) : null,
            maxMarks: Number(m.examSubject.maxMarks),
            passingMarks: Number(m.examSubject.passingMarks),
          })),
          invoices: stInvoices.map((inv) => ({
            id: inv.id,
            invoiceNumber: inv.invoiceNumber,
            dueDate: inv.dueDate,
            totalAmount: Number(inv.totalAmount),
            discountAmount: Number(inv.discountAmount),
            paidAmount: Number(inv.paidAmount),
            status: inv.status,
            items: inv.items.map((it) => ({
              description: it.description,
              amount: Number(it.amount),
            })),
          })),
          homework: stHomework.map((hw) => {
            const sub = hw.submissions.find((s) => s.studentId === st.id);
            return {
              id: hw.id,
              title: hw.title,
              description: hw.description,
              subjectName: subjectById.get(hw.subjectId) ?? hw.subjectId,
              dueDate: hw.dueDate,
              maxMarks: hw.maxMarks ? Number(hw.maxMarks) : null,
              submitted: Boolean(sub),
              marksAwarded: sub?.marksAwarded ? Number(sub.marksAwarded) : null,
            };
          }),
          timetable: stTimetable.map((t) => ({
            dayOfWeek: t.dayOfWeek,
            periodName: t.period.name,
            startTime: t.period.startTime,
            endTime: t.period.endTime,
            subjectName: subjectById.get(t.subjectId) ?? t.subjectId,
            teacherName: staffById.get(t.staffId)?.fullName ?? '',
            classroomName: t.classroom?.name ?? '',
          })),
          transport: (() => {
            const tr = transportByStudentId.get(st.id);
            if (!tr) return null;
            const routeDriverIds = tr.route.routeDrivers.map((rd) => rd.staffId);
            const fallbackDriverId = tr.route.vehicle?.driverStaffId;
            const effectiveIds = routeDriverIds.length > 0 ? routeDriverIds : fallbackDriverId ? [fallbackDriverId] : [];
            const resolvedDrivers = effectiveIds
              .map((id) => staffById.get(id))
              .filter((d): d is NonNullable<typeof d> => Boolean(d));
            const primaryDriver = resolvedDrivers[0];
            return {
              routeName: tr.route.name,
              stopName: tr.stop.name,
              pickupTime: tr.stop.pickupTime,
              dropTime: tr.stop.dropTime,
              monthlyFee: Number(tr.stop.monthlyFee),
              vehicleNumber: tr.route.vehicle?.registrationNumber ?? null,
              driverName: resolvedDrivers.length > 1 ? resolvedDrivers.map((d) => d.fullName).join(', ') : (primaryDriver?.fullName ?? null),
              driverPhone: primaryDriver?.phone ?? null,
              drivers: resolvedDrivers.map((d) => ({ id: d.id, fullName: d.fullName, phone: d.phone })),
            };
          })(),
        };
      }),
    });
  } catch (err) {
    next(err);
  }
});
