import { OpenAPIRegistry, OpenApiGeneratorV31, extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import {
  acceptInviteSchema,
  admitStudentSchema,
  apiErrorSchema,
  authMeResponseSchema,
  bulkGenerateInvoicesSchema,
  bulkStaffAttendanceSchema,
  bulkStudentAttendanceSchema,
  collectPaymentSchema,
  convertAdmissionSchema,
  createAccountSchema,
  createAcademicTermSchema,
  createAcademicYearSchema,
  createBookSchema,
  createClassSchema,
  createExamSchema,
  createFeeOnlineOrderSchema,
  createFeeTypeSchema,
  createHomeworkSchema,
  createHostelSchema,
  createInvoiceSchema,
  createJournalEntrySchema,
  createOnlineExamSchema,
  createQuestionBankSchema,
  createRoleSchema,
  createRouteSchema,
  createSectionSchema,
  createStaffSchema,
  assignClassTeacherSchema,
  assignSubjectTeacherSchema,
  createSubjectSchema,
  createTimetableEntrySchema,
  createUserSchema,
  generatePayrollRunSchema,
  postPayrollRunSchema,
  sendFeeRemindersSchema,
  upsertSalaryStructureSchema,
  upsertWebsitePageSchema,
  verifyFeeOnlinePaymentSchema,
  fileRecordSchema,
  forgotPasswordSchema,
  importCsvRequestSchema,
  inviteUserSchema,
  loginSchema,
  onboardSchoolSchema,
  promoteStudentSchema,
  resetPasswordSchema,
  switchSchoolSchema,
  updateDocumentSequenceSchema,
  updatePlanSchema,
  updatePlatformSchoolSchema,
  updateRoleSchema,
  updateSchoolModulesSchema,
  updateSchoolSettingsSchema,
  updateStaffSchema,
  updateUserRolesSchema,
} from '@school-erp/contracts';
import { z } from 'zod';

extendZodWithOpenApi(z);

export function buildOpenApiDocument() {
  const registry = new OpenAPIRegistry();

  registry.registerComponent('securitySchemes', 'sessionCookie', {
    type: 'apiKey',
    in: 'cookie',
    name: 'school_erp_sid',
  });

  registry.registerPath({
    method: 'get',
    path: '/healthz',
    tags: ['System'],
    summary: 'Liveness check',
    responses: {
      200: {
        description: 'Service is healthy',
        content: {
          'application/json': {
            schema: z.object({ status: z.literal('ok'), mode: z.enum(['saas', 'standalone']) }),
          },
        },
      },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/login',
    tags: ['Auth'],
    summary: 'Authenticate with email and password',
    request: {
      body: { content: { 'application/json': { schema: loginSchema } } },
    },
    responses: {
      200: { description: 'Authenticated', content: { 'application/json': { schema: authMeResponseSchema } } },
      401: { description: 'Invalid credentials', content: { 'application/json': { schema: apiErrorSchema } } },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/auth/me',
    tags: ['Auth'],
    summary: 'Get active session user and memberships',
    security: [{ sessionCookie: [] }],
    responses: {
      200: { description: 'Session state', content: { 'application/json': { schema: authMeResponseSchema } } },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/switch-school',
    tags: ['Auth'],
    summary: 'Switch active school context for current session',
    security: [{ sessionCookie: [] }],
    request: {
      body: { content: { 'application/json': { schema: switchSchoolSchema } } },
    },
    responses: {
      200: { description: 'Updated session state', content: { 'application/json': { schema: authMeResponseSchema } } },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/forgot-password',
    tags: ['Auth'],
    summary: 'Request password reset token',
    request: {
      body: { content: { 'application/json': { schema: forgotPasswordSchema } } },
    },
    responses: { 200: { description: 'Accepted' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/reset-password',
    tags: ['Auth'],
    summary: 'Reset password using token',
    request: {
      body: { content: { 'application/json': { schema: resetPasswordSchema } } },
    },
    responses: { 200: { description: 'Password updated' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/accept-invite',
    tags: ['Auth'],
    summary: 'Accept user invitation and set account password',
    request: { body: { content: { 'application/json': { schema: acceptInviteSchema } } } },
    responses: { 200: { description: 'Invitation accepted' } },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/settings',
    tags: ['Settings'],
    summary: 'Get school profile, settings, enabled modules, and numbering sequences',
    security: [{ sessionCookie: [] }],
    responses: { 200: { description: 'School settings bundle' } },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/v1/settings',
    tags: ['Settings'],
    summary: 'Update school profile and settings',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: updateSchoolSettingsSchema } } } },
    responses: { 200: { description: 'Updated' } },
  });

  registry.registerPath({
    method: 'put',
    path: '/api/v1/settings/modules',
    tags: ['Settings'],
    summary: 'Enable or disable school modules',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: updateSchoolModulesSchema } } } },
    responses: { 200: { description: 'Updated modules' } },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/v1/settings/sequences/{docType}',
    tags: ['Settings'],
    summary: 'Update document sequence prefix for future documents',
    security: [{ sessionCookie: [] }],
    request: {
      params: z.object({ docType: z.string() }),
      body: { content: { 'application/json': { schema: updateDocumentSequenceSchema } } },
    },
    responses: { 200: { description: 'Updated sequence' } },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/roles',
    tags: ['RBAC'],
    summary: 'List roles in active school',
    security: [{ sessionCookie: [] }],
    responses: { 200: { description: 'Roles list' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/roles',
    tags: ['RBAC'],
    summary: 'Create custom role in active school',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: createRoleSchema } } } },
    responses: { 201: { description: 'Role created' } },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/v1/roles/{id}',
    tags: ['RBAC'],
    summary: 'Update role name or permissions',
    security: [{ sessionCookie: [] }],
    request: {
      params: z.object({ id: z.string().uuid() }),
      body: { content: { 'application/json': { schema: updateRoleSchema } } },
    },
    responses: { 200: { description: 'Role updated' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/users/invite',
    tags: ['Users'],
    summary: 'Invite user into active school',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: inviteUserSchema } } } },
    responses: { 201: { description: 'Invitation created' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/users',
    tags: ['Users'],
    summary: 'Create active school user directly with password',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: createUserSchema } } } },
    responses: { 201: { description: 'User created' } },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/v1/users/invites/{id}',
    tags: ['Users'],
    summary: 'Revoke pending user invitation',
    security: [{ sessionCookie: [] }],
    request: { params: z.object({ id: z.string().uuid() }) },
    responses: { 200: { description: 'Invitation revoked' } },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/v1/users/{membershipId}/roles',
    tags: ['Users'],
    summary: 'Assign roles or update membership status',
    security: [{ sessionCookie: [] }],
    request: {
      params: z.object({ membershipId: z.string().uuid() }),
      body: { content: { 'application/json': { schema: updateUserRolesSchema } } },
    },
    responses: { 200: { description: 'Updated' } },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/audit-logs',
    tags: ['Audit'],
    summary: 'List school audit logs',
    security: [{ sessionCookie: [] }],
    responses: { 200: { description: 'Paginated audit logs' } },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/academic/years',
    tags: ['Academic'],
    summary: 'List academic years and terms',
    security: [{ sessionCookie: [] }],
    responses: { 200: { description: 'Academic years' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/academic/years',
    tags: ['Academic'],
    summary: 'Create academic year',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: createAcademicYearSchema } } } },
    responses: { 201: { description: 'Academic year created' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/academic/terms',
    tags: ['Academic'],
    summary: 'Create non-overlapping academic term',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: createAcademicTermSchema } } } },
    responses: { 201: { description: 'Term created' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/academic/classes',
    tags: ['Academic'],
    summary: 'Create class',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: createClassSchema } } } },
    responses: { 201: { description: 'Class created' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/academic/sections',
    tags: ['Academic'],
    summary: 'Create section under class',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: createSectionSchema } } } },
    responses: { 201: { description: 'Section created' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/academic/subjects',
    tags: ['Academic'],
    summary: 'Create subject',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: createSubjectSchema } } } },
    responses: { 201: { description: 'Subject created' } },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/staff',
    tags: ['Staff'],
    summary: 'List staff members',
    security: [{ sessionCookie: [] }],
    responses: { 200: { description: 'Paginated staff' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/staff',
    tags: ['Staff'],
    summary: 'Register staff member and optional teacher profile',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: createStaffSchema } } } },
    responses: { 201: { description: 'Staff created' } },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/v1/staff/{id}',
    tags: ['Staff'],
    summary: 'Update staff member and teacher profile',
    security: [{ sessionCookie: [] }],
    request: {
      params: z.object({ id: z.string().uuid() }),
      body: { content: { 'application/json': { schema: updateStaffSchema } } },
    },
    responses: { 200: { description: 'Staff updated' } },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/staff/assignments',
    tags: ['Staff'],
    summary: 'List class teacher and subject teacher assignments',
    security: [{ sessionCookie: [] }],
    responses: { 200: { description: 'Teacher assignments' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/staff/class-teachers',
    tags: ['Staff'],
    summary: 'Assign class teacher to section',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: assignClassTeacherSchema } } } },
    responses: { 201: { description: 'Assigned' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/staff/teacher-assignments',
    tags: ['Staff'],
    summary: 'Assign subject teacher to section',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: assignSubjectTeacherSchema } } } },
    responses: { 201: { description: 'Assigned' } },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/students',
    tags: ['Students'],
    summary: 'List students and active enrollments',
    security: [{ sessionCookie: [] }],
    responses: { 200: { description: 'Paginated students' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/students',
    tags: ['Students'],
    summary: 'Admit student with guardians and enrollment',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: admitStudentSchema } } } },
    responses: { 201: { description: 'Student admitted' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/imports/preview',
    tags: ['Imports'],
    summary: 'Dry-run validate CSV onboarding file',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: importCsvRequestSchema } } } },
    responses: { 200: { description: 'Validation summary' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/imports/commit',
    tags: ['Imports'],
    summary: 'Commit validated CSV onboarding file',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: importCsvRequestSchema } } } },
    responses: { 201: { description: 'Import committed' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/attendance/student-bulk',
    tags: ['Attendance'],
    summary: 'Record or update bulk student attendance for a section/date',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: bulkStudentAttendanceSchema } } } },
    responses: { 201: { description: 'Attendance saved' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/timetable/entries',
    tags: ['Timetable'],
    summary: 'Create conflict-free timetable slot',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: createTimetableEntrySchema } } } },
    responses: { 201: { description: 'Timetable entry created' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/exams',
    tags: ['Examinations'],
    summary: 'Create examination',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: createExamSchema } } } },
    responses: { 201: { description: 'Exam created' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/homework',
    tags: ['Homework'],
    summary: 'Create homework assignment',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: createHomeworkSchema } } } },
    responses: { 201: { description: 'Homework created' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/promotions',
    tags: ['Students'],
    summary: 'Promote, transfer, or withdraw student (with TC sequence)',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: promoteStudentSchema } } } },
    responses: { 201: { description: 'Promotion recorded' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/fees/fee-types',
    tags: ['Fees'],
    summary: 'Create fee type',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: createFeeTypeSchema } } } },
    responses: { 201: { description: 'Fee type created' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/fees/invoices',
    tags: ['Fees'],
    summary: 'Generate student fee invoice',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: createInvoiceSchema } } } },
    responses: { 201: { description: 'Invoice generated' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/fees/payments',
    tags: ['Fees'],
    summary: 'Collect fee payment and allocate to invoices (supports Idempotency-Key)',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: collectPaymentSchema } } } },
    responses: { 201: { description: 'Payment recorded' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/auth/mfa/setup',
    tags: ['Auth'],
    summary: 'Generate TOTP MFA secret and recovery codes',
    security: [{ sessionCookie: [] }],
    responses: { 200: { description: 'MFA setup details' } },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/fees/payments/{id}/receipt.pdf',
    tags: ['Fees'],
    summary: 'Download fee payment receipt PDF',
    security: [{ sessionCookie: [] }],
    request: { params: z.object({ id: z.string().uuid() }) },
    responses: { 200: { description: 'PDF receipt' } },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/exams/report-card/{studentId}.pdf',
    tags: ['Examinations'],
    summary: 'Download published report card PDF',
    security: [{ sessionCookie: [] }],
    request: { params: z.object({ studentId: z.string().uuid() }) },
    responses: { 200: { description: 'PDF report card' } },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/reports/students.xlsx',
    tags: ['Reports'],
    summary: 'Export student directory Excel workbook',
    security: [{ sessionCookie: [] }],
    responses: { 200: { description: 'Excel workbook' } },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/me/portal',
    tags: ['Portal'],
    summary: 'Get linked parent/student portal summary',
    security: [{ sessionCookie: [] }],
    responses: { 200: { description: 'Portal summary' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/accounting/accounts',
    tags: ['Accounting'],
    summary: 'Create chart-of-accounts entry',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: createAccountSchema } } } },
    responses: { 201: { description: 'Account created' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/accounting/journals',
    tags: ['Accounting'],
    summary: 'Post balanced double-entry journal',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: createJournalEntrySchema } } } },
    responses: { 201: { description: 'Journal posted' } },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/accounting/statements',
    tags: ['Accounting'],
    summary: 'Get reconciled Trial Balance, Income Statement, and Balance Sheet',
    security: [{ sessionCookie: [] }],
    responses: { 200: { description: 'Financial statements' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/library/books',
    tags: ['Library'],
    summary: 'Add book title and physical copies',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: createBookSchema } } } },
    responses: { 201: { description: 'Book created' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/transport/routes',
    tags: ['Transport'],
    summary: 'Create transport route, drivers, and stops',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: createRouteSchema } } } },
    responses: { 201: { description: 'Route created' } },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/v1/transport/routes/{id}',
    tags: ['Transport'],
    summary: 'Delete transport route',
    security: [{ sessionCookie: [] }],
    request: { params: z.object({ id: z.string().uuid() }) },
    responses: { 200: { description: 'Route deleted' } },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/v1/transport/vehicles/{id}',
    tags: ['Transport'],
    summary: 'Delete vehicle',
    security: [{ sessionCookie: [] }],
    request: { params: z.object({ id: z.string().uuid() }) },
    responses: { 200: { description: 'Vehicle deleted' } },
  });

  registry.registerPath({
    method: 'delete',
    path: '/api/v1/transport/stops/{stopId}',
    tags: ['Transport'],
    summary: 'Delete route stop',
    security: [{ sessionCookie: [] }],
    request: { params: z.object({ stopId: z.string().uuid() }) },
    responses: { 200: { description: 'Stop deleted' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/hostel',
    tags: ['Hostel'],
    summary: 'Create hostel building',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: createHostelSchema } } } },
    responses: { 201: { description: 'Hostel created' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/online-exams/banks',
    tags: ['Online Exams'],
    summary: 'Create question bank',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: createQuestionBankSchema } } } },
    responses: { 201: { description: 'Question bank created' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/online-exams',
    tags: ['Online Exams'],
    summary: 'Schedule online examination',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: createOnlineExamSchema } } } },
    responses: { 201: { description: 'Online exam created' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/website/pages',
    tags: ['Website'],
    summary: 'Create or update school website page',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: upsertWebsitePageSchema } } } },
    responses: { 201: { description: 'Page saved' } },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/dashboards/summary',
    tags: ['Dashboards'],
    summary: 'Get role-aware school KPI summary',
    security: [{ sessionCookie: [] }],
    responses: { 200: { description: 'Dashboard metrics' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/platform/schools',
    tags: ['Platform'],
    summary: 'Onboard a new school tenant (SaaS Super Admin)',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: onboardSchoolSchema } } } },
    responses: { 201: { description: 'School onboarded' } },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/v1/platform/schools/{id}',
    tags: ['Platform'],
    summary: 'Update or archive a school tenant (SaaS Super Admin)',
    security: [{ sessionCookie: [] }],
    request: {
      params: z.object({ id: z.string().uuid() }),
      body: { content: { 'application/json': { schema: updatePlatformSchoolSchema } } },
    },
    responses: { 200: { description: 'School updated' } },
  });

  registry.registerPath({
    method: 'patch',
    path: '/api/v1/platform/plans/{id}',
    tags: ['Platform'],
    summary: 'Update a SaaS subscription plan (SaaS Super Admin)',
    security: [{ sessionCookie: [] }],
    request: {
      params: z.object({ id: z.string().uuid() }),
      body: { content: { 'application/json': { schema: updatePlanSchema } } },
    },
    responses: { 200: { description: 'Plan updated' } },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/settings/export.json',
    tags: ['Settings'],
    summary: 'Export complete school data package for standalone migration/offboarding',
    security: [{ sessionCookie: [] }],
    responses: { 200: { description: 'School JSON package' } },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/files/{id}/download',
    tags: ['Files'],
    summary: 'Download or obtain signed URL for a school-owned attachment',
    security: [{ sessionCookie: [] }],
    request: { params: z.object({ id: z.string().uuid() }) },
    responses: {
      200: { description: 'Binary file or signed URL', content: { 'application/json': { schema: fileRecordSchema } } },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/fees/invoices/bulk',
    tags: ['Fees'],
    summary: 'Bulk generate invoices from a fee structure',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: bulkGenerateInvoicesSchema } } } },
    responses: { 201: { description: 'Invoices generated' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/fees/reminders',
    tags: ['Fees'],
    summary: 'Send automated reminders for due/overdue invoices',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: sendFeeRemindersSchema } } } },
    responses: { 200: { description: 'Reminders queued' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/fees/invoices/{id}/online-order',
    tags: ['Fees'],
    summary: 'Create online payment order for an invoice',
    security: [{ sessionCookie: [] }],
    request: {
      params: z.object({ id: z.string().uuid() }),
      body: { content: { 'application/json': { schema: createFeeOnlineOrderSchema } } },
    },
    responses: { 201: { description: 'Order created' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/fees/invoices/{id}/verify-online',
    tags: ['Fees'],
    summary: 'Verify Razorpay payment signature and record invoice payment',
    security: [{ sessionCookie: [] }],
    request: {
      params: z.object({ id: z.string().uuid() }),
      body: { content: { 'application/json': { schema: verifyFeeOnlinePaymentSchema } } },
    },
    responses: { 201: { description: 'Payment recorded' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/website/admissions/{id}/convert',
    tags: ['Website'],
    summary: 'Convert admission application into an enrolled student',
    security: [{ sessionCookie: [] }],
    request: {
      params: z.object({ id: z.string().uuid() }),
      body: { content: { 'application/json': { schema: convertAdmissionSchema } } },
    },
    responses: { 201: { description: 'Student enrolled' } },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/attendance/staff',
    tags: ['Attendance'],
    summary: 'List staff attendance records',
    security: [{ sessionCookie: [] }],
    responses: { 200: { description: 'Staff attendance list' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/attendance/staff-bulk',
    tags: ['Attendance'],
    summary: 'Mark bulk staff attendance',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: bulkStaffAttendanceSchema } } } },
    responses: { 201: { description: 'Staff attendance recorded' } },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/payroll/structures',
    tags: ['Payroll'],
    summary: 'List staff salary structures',
    security: [{ sessionCookie: [] }],
    responses: { 200: { description: 'Salary structures' } },
  });

  registry.registerPath({
    method: 'put',
    path: '/api/v1/payroll/structures/{staffId}',
    tags: ['Payroll'],
    summary: 'Upsert staff salary structure',
    security: [{ sessionCookie: [] }],
    request: {
      params: z.object({ staffId: z.string().uuid() }),
      body: { content: { 'application/json': { schema: upsertSalaryStructureSchema } } },
    },
    responses: { 200: { description: 'Salary structure saved' } },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/payroll/runs',
    tags: ['Payroll'],
    summary: 'List monthly payroll runs',
    security: [{ sessionCookie: [] }],
    responses: { 200: { description: 'Payroll runs' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/payroll/runs',
    tags: ['Payroll'],
    summary: 'Generate monthly payroll run from salary structures and attendance',
    security: [{ sessionCookie: [] }],
    request: { body: { content: { 'application/json': { schema: generatePayrollRunSchema } } } },
    responses: { 201: { description: 'Payroll run generated' } },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/v1/payroll/runs/{id}/post',
    tags: ['Payroll'],
    summary: 'Post payroll run to double-entry accounting',
    security: [{ sessionCookie: [] }],
    request: {
      params: z.object({ id: z.string().uuid() }),
      body: { content: { 'application/json': { schema: postPayrollRunSchema } } },
    },
    responses: { 200: { description: 'Payroll run posted' } },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/v1/payroll/payslips/{id}.pdf',
    tags: ['Payroll'],
    summary: 'Download staff payslip PDF',
    security: [{ sessionCookie: [] }],
    request: { params: z.object({ id: z.string().uuid() }) },
    responses: { 200: { description: 'PDF payslip' } },
  });

  const generator = new OpenApiGeneratorV31(registry.definitions);
  return generator.generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'School Management System API',
      version: '1.0.0',
      description: 'Multi-tenant & standalone School ERP REST API',
    },
  });
}
