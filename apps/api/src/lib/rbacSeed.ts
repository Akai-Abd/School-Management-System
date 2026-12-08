import type { Prisma } from '@prisma/client';
import { SYSTEM_ROLE_KEYS, type SystemRoleKey } from '@school-erp/contracts';

type TxClient = Prisma.TransactionClient;

/** Default permission code prefixes assigned to each school-level system role on creation. */
export const DEFAULT_ROLE_PERMISSION_PREFIXES: Record<Exclude<SystemRoleKey, 'super_admin' | 'school_admin'>, readonly string[]> = {
  teacher: ['students.view', 'academic.view', 'attendance.', 'timetable.view', 'exams.', 'homework.'],
  parent: ['students.view', 'attendance.view', 'timetable.view', 'exams.view', 'homework.view', 'fees.view', 'communications.view'],
  student: ['academic.view', 'attendance.view', 'timetable.view', 'exams.view', 'homework.view', 'library.view'],
  accountant: ['students.view', 'fees.', 'accounting.', 'reports.view'],
  librarian: ['students.view', 'library.'],
  driver: ['transport.view', 'transport.update'],
  hostel_warden: ['students.view', 'hostel.'],
};

export function formatSystemRoleName(roleKey: string): string {
  return roleKey.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Creates all school-level system roles with default permission templates and returns school_admin role ID. */
export async function seedDefaultRolesForSchool(
  tx: TxClient,
  schoolId: string,
  allPermissions: Array<{ id: string; code: string }>,
): Promise<string> {
  let adminRoleId = '';

  for (const roleKey of SYSTEM_ROLE_KEYS) {
    if (roleKey === 'super_admin') continue;
    const role = await tx.role.create({
      data: {
        schoolId,
        key: roleKey,
        name: formatSystemRoleName(roleKey),
        isSystem: true,
      },
    });
    if (roleKey === 'school_admin') adminRoleId = role.id;

    const matching =
      roleKey === 'school_admin'
        ? allPermissions
        : allPermissions.filter((p) =>
            DEFAULT_ROLE_PERMISSION_PREFIXES[roleKey].some((prefix) => p.code.startsWith(prefix)),
          );

    if (matching.length > 0) {
      await tx.rolePermission.createMany({
        data: matching.map((p) => ({ roleId: role.id, schoolId, permissionId: p.id })),
        skipDuplicates: true,
      });
    }
  }

  return adminRoleId;
}
