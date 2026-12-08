import type { Request } from 'express';

const SCOPED_ONLY_ROLES = new Set(['teacher', 'student', 'parent']);

export interface RecordScope {
  isRestricted: boolean;
  isStudentOnly: boolean;
  isTeacher: boolean;
  teacherStaffId: string | null;
  teacherSectionIds: Set<string>;
  directStudentIds: Set<string>;
  readableStudentIds: Set<string>;
  readableSectionIds: Set<string>;
}

/**
 * Resolves record-level access scope for teacher, student, and parent users.
 * School admins and any user holding a broader staff/custom role are unrestricted within the tenant.
 */
export async function resolveRecordScope(req: Request): Promise<RecordScope> {
  const auth = req.auth!;
  const db = req.tenantPrisma!;

  const isUnrestricted =
    auth.roles.includes('school_admin') || auth.roles.some((role) => !SCOPED_ONLY_ROLES.has(role));

  if (isUnrestricted) {
    return {
      isRestricted: false,
      isStudentOnly: false,
      isTeacher: auth.roles.includes('teacher'),
      teacherStaffId: null,
      teacherSectionIds: new Set(),
      directStudentIds: new Set(),
      readableStudentIds: new Set(),
      readableSectionIds: new Set(),
    };
  }

  const isStudent = auth.roles.includes('student');
  const isParent = auth.roles.includes('parent');
  const isTeacher = auth.roles.includes('teacher');
  const isStudentOnly = isStudent && !isParent && !isTeacher;

  const [ownStudents, guardianLinks, teacherStaff] = await Promise.all([
    isStudent
      ? db.student.findMany({ where: { userId: auth.userId, deletedAt: null }, select: { id: true } })
      : [],
    isParent
      ? db.studentGuardian.findMany({
          where: { guardian: { userId: auth.userId, deletedAt: null } },
          select: { studentId: true },
        })
      : [],
    isTeacher
      ? db.staff.findFirst({ where: { userId: auth.userId, deletedAt: null }, select: { id: true } })
      : null,
  ]);

  const directStudentIds = new Set<string>([
    ...ownStudents.map((s) => s.id),
    ...guardianLinks.map((g) => g.studentId),
  ]);

  const teacherSectionIds = new Set<string>();
  if (teacherStaff) {
    const [classTeachers, subjectAssignments] = await Promise.all([
      db.classTeacher.findMany({ where: { staffId: teacherStaff.id }, select: { sectionId: true } }),
      db.teacherAssignment.findMany({ where: { staffId: teacherStaff.id }, select: { sectionId: true } }),
    ]);
    for (const ct of classTeachers) teacherSectionIds.add(ct.sectionId);
    for (const ta of subjectAssignments) teacherSectionIds.add(ta.sectionId);
  }

  const [directEnrollments, sectionEnrollments] = await Promise.all([
    directStudentIds.size > 0
      ? db.studentEnrollment.findMany({
          where: { studentId: { in: [...directStudentIds] }, status: 'active' },
          select: { sectionId: true },
        })
      : [],
    teacherSectionIds.size > 0
      ? db.studentEnrollment.findMany({
          where: { sectionId: { in: [...teacherSectionIds] }, status: 'active' },
          select: { studentId: true },
        })
      : [],
  ]);

  const readableStudentIds = new Set<string>([
    ...directStudentIds,
    ...sectionEnrollments.map((e) => e.studentId),
  ]);
  const readableSectionIds = new Set<string>([
    ...teacherSectionIds,
    ...directEnrollments.map((e) => e.sectionId),
  ]);

  return {
    isRestricted: true,
    isStudentOnly,
    isTeacher,
    teacherStaffId: teacherStaff?.id ?? null,
    teacherSectionIds,
    directStudentIds,
    readableStudentIds,
    readableSectionIds,
  };
}
