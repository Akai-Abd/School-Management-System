import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CONFIGURABLE_MODULE_KEYS, PERMISSION_ACTIONS } from '@school-erp/contracts';
import { AuthCardLayout } from './AuthCardLayout';

interface RoleGuide {
  key: string;
  label: string;
  scope: string;
  defaultPermissions: string[];
  summary: string;
  capabilities: string[];
  routes: string;
}

const ROLE_GUIDES: RoleGuide[] = [
  {
    key: 'super_admin',
    label: 'Superadmin',
    scope: 'Platform-wide (SaaS mode only; no standing school membership)',
    defaultPermissions: ['Platform Admin (isPlatformAdmin)'],
    summary: 'Operates the multi-school SaaS platform, subscriptions, licenses, and temporary support access.',
    capabilities: [
      'Onboard, edit, activate, suspend, or archive tenant schools.',
      'Create and update subscription plans, quotas, and school billing assignments.',
      'Issue and transfer offline ECDSA-signed platform licenses and configure WhatsApp billing contact.',
      'Review platform-wide audit logs and issue time-limited Support Access Grants to assist a school as school_admin.',
    ],
    routes: '/platform (Schools, Plans, Licenses & WhatsApp, Platform Audit Logs)',
  },
  {
    key: 'school_admin',
    label: 'School Administrator',
    scope: 'Unrestricted within assigned school (bypasses individual permission checks)',
    defaultPermissions: ['All school permissions across all 21 modules'],
    summary: 'Full operational, academic, financial, HR, website, and RBAC control for the active school.',
    capabilities: [
      'Configure School Settings (name, timezone, currency, date format, student fee visibility), toggle the 17 school modules, customize document sequences, manage billing/subscriptions, and verify offline licenses.',
      'Invite or create users, build custom roles with granular module.action permissions, assign roles, export school JSON backups, and inspect Audit Logs.',
      'Manage Academic Years/Terms/Classes/Sections/Subjects, Student Admissions/Promotions/CSV Imports, Staff/Departments/Designations/Payroll, Attendance, Timetable, Exams/Online Exams, Fees, Accounting, Library, Transport, Hostel, and Public Website.',
    ],
    routes: 'All school routes (/ through /settings)',
  },
  {
    key: 'teacher',
    label: 'Teacher',
    scope: 'Scoped to sections assigned as Class Teacher or Subject Teacher (lifted if holding a broader role)',
    defaultPermissions: [
      'students.view',
      'academic.view',
      'attendance.* (view, create, update, archive, approve, reject, export, publish, manage)',
      'timetable.view',
      'exams.* (all actions)',
      'homework.* (all actions)',
    ],
    summary: 'Runs classroom academics, attendance, assessments, and homework for assigned sections.',
    capabilities: [
      'View academic years, classes, subjects, timetable entries, and students in assigned sections.',
      'Mark and correct bulk student attendance and approve or reject student leave requests.',
      'Create examinations, enter marks, build question banks and online exams, evaluate subjective answers, and publish exam results & report cards.',
      'Publish homework assignments and evaluate student submissions; view and send school messages/notifications.',
    ],
    routes: '/, /academic, /students, /attendance, /timetable, /exams, /online-exams, /homework, /notifications',
  },
  {
    key: 'parent',
    label: 'Parent / Guardian',
    scope: 'Scoped strictly to linked children via StudentGuardian records',
    defaultPermissions: [
      'students.view',
      'attendance.view',
      'timetable.view',
      'exams.view',
      'homework.view',
      'fees.view',
      'communications.view',
    ],
    summary: 'Monitors linked children’s attendance, timetable, exam results, homework, fees, and school notices.',
    capabilities: [
      'View Parent/Student Portal overview with linked children, class/section, attendance, transport, and hostel summary.',
      'Inspect linked children’s profiles, guardian/medical details, attendance summary, timetable, homework, and published report cards (JSON/PDF).',
      'View fee invoices, payment history, and downloadable receipts, plus read school announcements and messages.',
    ],
    routes: '/ (Portal), /students, /attendance, /timetable, /exams, /homework, /fees, /notifications',
  },
  {
    key: 'student',
    label: 'Student',
    scope: 'Scoped strictly to own student record',
    defaultPermissions: [
      'academic.view',
      'attendance.view',
      'timetable.view',
      'exams.view',
      'homework.view',
      'library.view',
    ],
    summary: 'Accesses personal schedule, attendance, homework, online exams, report cards, and library records.',
    capabilities: [
      'View Student Portal dashboard, personal timetable, academic calendar, and attendance summary.',
      'Attempt scheduled online exams (start attempt, auto-save/save answers, submit) and view published exam results & report cards.',
      'View homework assignments (submit work when homework.create is granted) and view library book catalog & personal book issues.',
      'View own fee invoices/receipts only when the school admin enables "Student Fee View" in School Settings (and fees.view is granted).',
    ],
    routes: '/ (Portal), /academic, /attendance, /timetable, /exams, /online-exams, /homework, /library, /notifications',
  },
  {
    key: 'accountant',
    label: 'Accountant',
    scope: 'Unrestricted within active school for permitted modules',
    defaultPermissions: [
      'students.view',
      'fees.* (all actions)',
      'accounting.* (all actions)',
      'reports.view',
    ],
    summary: 'Manages fee billing, collections, refunds, double-entry accounting, and financial statements.',
    capabilities: [
      'Create fee types and fee structures, generate single or bulk student invoices, record payments, download PDF receipts, mark bounced payments, and send fee reminders.',
      'Request and approve/reject fee refunds (fees.approve).',
      'Manage Chart of Accounts (or seed defaults), fiscal years, accounting periods (open/close via accounting.approve), posting rules, manual/reversing journals, sync financial events, and view Trial Balance / P&L / Balance Sheet statements.',
      'View student list and export student directory to Excel (/api/v1/reports/students.xlsx).',
    ],
    routes: '/, /students, /fees, /accounting, /notifications',
  },
  {
    key: 'librarian',
    label: 'Librarian',
    scope: 'Unrestricted within active school for permitted modules',
    defaultPermissions: ['students.view', 'library.* (all actions)'],
    summary: 'Maintains the school book catalog, circulation issues, due dates, fines, and returns.',
    capabilities: [
      'Browse student directory to verify borrowers.',
      'Add and manage books (title, author, ISBN, total & available copies).',
      'Issue books to students or staff and record returns with overdue tracking.',
    ],
    routes: '/, /students, /library, /notifications',
  },
  {
    key: 'driver',
    label: 'Transportation',
    scope: 'Unrestricted within transport view/update',
    defaultPermissions: ['transport.view', 'transport.update'],
    summary: 'Views assigned fleet/routes/students and records daily boarding and drop-off attendance.',
    capabilities: [
      'View vehicles, transport routes (including multi-driver assignments), stops, and student route assignments.',
      'Mark daily bulk boarding and drop-off transport attendance (transport.update).',
      'Note: creating, editing, or deleting vehicles, routes, stops, and student assignments requires transport.create.',
    ],
    routes: '/, /transport, /notifications',
  },
  {
    key: 'hostel_warden',
    label: 'Hostel Warden',
    scope: 'Unrestricted within active school for permitted modules',
    defaultPermissions: ['students.view', 'hostel.* (all actions)'],
    summary: 'Oversees residential hostels, rooms, bed capacity, student allocations, and check-outs.',
    capabilities: [
      'View student directory for resident verification.',
      'Create hostels and rooms with bed capacities.',
      'Allocate beds to students and mark allocations vacated on checkout.',
    ],
    routes: '/, /students, /hostel, /notifications',
  },
  {
    key: 'custom',
    label: 'Custom Roles',
    scope: 'Unrestricted across permitted modules (holding a custom role alongside teacher/student/parent lifts scoping)',
    defaultPermissions: ['Configured per role in Settings → Roles & Permissions'],
    summary: 'Admin-defined roles combining any permissions from the 21 modules × 9 actions matrix.',
    capabilities: [
      'Created and edited by users with roles.create / roles.update (e.g., Registrar, HR Manager, Exam Controller, Receptionist).',
      'Multiple roles can be assigned to one user; effective permissions are the union of all active assigned roles.',
    ],
    routes: 'Depends on assigned permissions and enabled school modules',
  },
];

const MODULE_MATRIX: Array<{ module: string; configurable: boolean; route: string; controls: string }> = [
  { module: 'schools', configurable: false, route: '/settings', controls: 'School profile, date/fee settings (update), module toggles & license/billing (manage), JSON export (export).' },
  { module: 'users', configurable: false, route: '/settings?tab=users', controls: 'View users/invites, invite by email or create directly (create), cancel invites & assign roles (update).' },
  { module: 'roles', configurable: false, route: '/settings?tab=roles', controls: 'View permission catalog & roles, create custom roles, edit role permission sets.' },
  { module: 'audit_logs', configurable: false, route: '/settings?tab=audit', controls: 'Read immutable school audit trail for security, role, staff, and financial actions.' },
  { module: 'files', configurable: false, route: 'Attachments API', controls: 'Upload (create), download (view), and archive attachments across modules.' },
  { module: 'students', configurable: true, route: '/students', controls: 'Student directory, guardians, medical notes, admissions (create), status/promotions (update), Excel export.' },
  { module: 'staff', configurable: true, route: '/staff', controls: 'Departments & designations (independent catalogs), staff profiles, teacher class/subject assignments, salary structures, payroll runs & PDF payslips.' },
  { module: 'academic', configurable: true, route: '/academic', controls: 'Academic years (set current), terms, school calendar events, classes, sections, subjects, and subject groups.' },
  { module: 'attendance', configurable: true, route: '/attendance', controls: 'Bulk student/staff attendance, record corrections (update), leave requests (create), leave approvals (approve).' },
  { module: 'timetable', configurable: true, route: '/timetable', controls: 'Bell periods, classrooms, and weekly class-section-subject-teacher schedule entries.' },
  { module: 'exams', configurable: true, route: '/exams', controls: 'Exam schedules, subject max/pass marks, marks entry (update), publishing (publish), JSON & PDF report cards.' },
  { module: 'online_exams', configurable: true, route: '/online-exams', controls: 'Question banks & questions (exams.create), online exam windows, student attempts (start/save/submit), subjective grading (exams.update).' },
  { module: 'homework', configurable: true, route: '/homework', controls: 'Publish homework (create), student submissions (create), teacher evaluation & feedback (update).' },
  { module: 'fees', configurable: true, route: '/fees', controls: 'Fee types/structures, single & bulk invoices, payment collection, PDF receipts, bounce reversal, refunds (approve), reminders.' },
  { module: 'accounting', configurable: true, route: '/accounting', controls: 'Chart of accounts, fiscal years, period close (approve), posting rules, journals & reversals, fee/payroll sync, statements.' },
  { module: 'library', configurable: true, route: '/library', controls: 'Book catalog (create), issue tracking (create), and book return/fine recording (update).' },
  { module: 'transport', configurable: true, route: '/transport', controls: 'Vehicles, multi-driver routes, stops, student assignments (create), and daily boarding/drop attendance (update).' },
  { module: 'hostel', configurable: true, route: '/hostel', controls: 'Hostels, rooms, bed allocations (create), and vacate/check-out actions (update).' },
  { module: 'communications', configurable: true, route: '/notifications', controls: 'Read own notifications & direct messages; broadcast school-wide/role announcements (communications.create).' },
  { module: 'reports', configurable: true, route: '/students, /accounting', controls: 'Reporting summaries and student/financial exports.' },
  { module: 'website', configurable: true, route: '/website, /public', controls: 'Public website settings, custom pages, news, events, inquiries, admissions review & conversion to student (students.create).' },
  { module: 'imports', configurable: true, route: '/students', controls: 'CSV bulk import preview & commit for rapid student/data onboarding (imports.create).' },
];

export function UserGuidePage() {
  const [roleFilter, setRoleFilter] = useState('');

  const filteredRoles = ROLE_GUIDES.filter((r) => {
    const q = roleFilter.trim().toLowerCase();
    if (!q) return true;
    return (
      r.label.toLowerCase().includes(q) ||
      r.key.toLowerCase().includes(q) ||
      r.summary.toLowerCase().includes(q) ||
      r.defaultPermissions.some((p) => p.toLowerCase().includes(q)) ||
      r.capabilities.some((c) => c.toLowerCase().includes(q))
    );
  });

  return (
    <AuthCardLayout
      title="Akai User Guide, Roles & Permissions"
      subtitle="Complete reference for every role, permission module, record scope, and daily workflow."
      wide
    >
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-4 pb-3 border-bottom">
        <div className="d-flex flex-wrap gap-2">
          <Link to="/login" className="btn btn-sm btn-outline-primary">
            <i className="bi bi-arrow-left me-1" aria-hidden="true" />
            Back to Sign In
          </Link>
          <Link to="/faq" className="btn btn-sm btn-outline-secondary">
            <i className="bi bi-question-circle me-1" aria-hidden="true" />
            Read FAQ
          </Link>
        </div>
        <div className="d-flex flex-wrap gap-2 small">
          <a href="#access-model" className="text-decoration-none fw-semibold">Access Model</a>
          <span className="text-muted">·</span>
          <a href="#roles-guide" className="text-decoration-none fw-semibold">Roles ({ROLE_GUIDES.length})</a>
          <span className="text-muted">·</span>
          <a href="#modules-matrix" className="text-decoration-none fw-semibold">Modules ({MODULE_MATRIX.length})</a>
          <span className="text-muted">·</span>
          <a href="#workflows" className="text-decoration-none fw-semibold">Setup Workflows</a>
        </div>
      </div>

      <section id="access-model" className="mb-4">
        <h2 className="h5 fw-bold mb-2">1. How Access &amp; Permissions Work</h2>
        <p className="small text-muted mb-2">
          Akai enforces access at three layers on both the API and the web interface:
        </p>
        <div className="row g-2 small">
          <div className="col-md-4">
            <div className="p-3 border rounded h-100">
              <div className="fw-semibold mb-1"><i className="bi bi-layers me-1 text-primary" aria-hidden="true" />1. School &amp; Module Gate</div>
              <div className="text-muted">
                Every school can enable or disable the <strong>{CONFIGURABLE_MODULE_KEYS.length} configurable modules</strong> in School Settings. If a module is off, its pages and APIs are blocked for everyone in that school.
              </div>
            </div>
          </div>
          <div className="col-md-4">
            <div className="p-3 border rounded h-100">
              <div className="fw-semibold mb-1"><i className="bi bi-shield-check me-1 text-success" aria-hidden="true" />2. Role Permissions</div>
              <div className="text-muted">
                Permissions follow <code>module.action</code> using <strong>{PERMISSION_ACTIONS.length} actions</strong> ({PERMISSION_ACTIONS.join(', ')}). <code>school_admin</code> grants all school permissions automatically.
              </div>
            </div>
          </div>
          <div className="col-md-4">
            <div className="p-3 border rounded h-100">
              <div className="fw-semibold mb-1"><i className="bi bi-person-lock me-1 text-info" aria-hidden="true" />3. Record-Level Scope</div>
              <div className="text-muted">
                <code>teacher</code> sees only assigned sections; <code>parent</code> sees only linked children; <code>student</code> sees only their own record. Other staff/custom roles are tenant-wide on permitted modules.
              </div>
            </div>
          </div>
        </div>
      </section>

      <section id="roles-guide" className="mb-4">
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
          <h2 className="h5 fw-bold mb-0">2. All User Roles, Uses &amp; Default Permissions</h2>
          <input
            type="search"
            className="form-control form-control-sm"
            style={{ maxWidth: 260 }}
            placeholder="Filter roles or permissions..."
            aria-label="Filter roles or permissions"
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
          />
        </div>

        <div className="d-flex flex-column gap-3">
          {filteredRoles.map((role) => (
            <div key={role.key} className="border rounded p-3">
              <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-1">
                <div className="fw-bold">
                  {role.label} <code className="ms-1 small">{role.key}</code>
                </div>
                <span className="badge text-bg-light border fw-normal">{role.routes}</span>
              </div>
              <p className="small mb-2">{role.summary}</p>
              <div className="small mb-2">
                <strong>Scope:</strong> <span className="text-muted">{role.scope}</span>
              </div>
              <div className="small mb-2">
                <strong>Default Permissions:</strong>{' '}
                <span className="d-inline-flex flex-wrap gap-1 align-middle">
                  {role.defaultPermissions.map((perm) => (
                    <code key={perm} className="px-1 border rounded">{perm}</code>
                  ))}
                </span>
              </div>
              <ul className="small text-muted mb-0 ps-3">
                {role.capabilities.map((cap) => (
                  <li key={cap}>{cap}</li>
                ))}
              </ul>
            </div>
          ))}
          {filteredRoles.length === 0 && (
            <div className="small text-muted border rounded p-3">No roles matched "{roleFilter}".</div>
          )}
        </div>
      </section>

      <section id="modules-matrix" className="mb-4">
        <h2 className="h5 fw-bold mb-2">3. Complete Module &amp; Permission Reference</h2>
        <p className="small text-muted mb-2">
          Available actions per permission module: <code>{PERMISSION_ACTIONS.join(' · ')}</code>. Note that <code>online_exams</code> is a configurable module toggle guarded by <code>exams.*</code> permissions.
        </p>
        <div className="table-responsive border rounded">
          <table className="table table-sm align-middle mb-0 small">
            <thead>
              <tr>
                <th>Module</th>
                <th>Toggleable</th>
                <th>Page / Endpoint</th>
                <th>What It Controls</th>
              </tr>
            </thead>
            <tbody>
              {MODULE_MATRIX.map((row) => (
                <tr key={row.module}>
                  <td><code>{row.module}</code></td>
                  <td>{row.configurable ? 'Yes' : 'Core'}</td>
                  <td><code>{row.route}</code></td>
                  <td className="text-muted">{row.controls}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section id="workflows">
        <h2 className="h5 fw-bold mb-2">4. Recommended Setup &amp; Security Workflows</h2>
        <div className="row g-3 small">
          <div className="col-md-6">
            <div className="border rounded p-3 h-100">
              <div className="fw-semibold mb-2">New School Setup Order (School Admin)</div>
              <ol className="ps-3 mb-0 text-muted d-flex flex-column gap-1">
                <li><strong>School Settings:</strong> Set timezone, currency, date format, student fee visibility, enabled modules, and document prefixes.</li>
                <li><strong>Academic Sessions:</strong> Create an Academic Year (mark current), Terms, Classes, Sections, and Subjects.</li>
                <li><strong>Staff &amp; HR:</strong> Create Departments &amp; Designations (independent lists), register staff/teachers, assign Class &amp; Subject Teachers, and set salary structures.</li>
                <li><strong>Users &amp; Roles:</strong> Invite or create user accounts, customize roles if needed, and assign roles.</li>
                <li><strong>Students &amp; Fees:</strong> Admit or CSV-import students into sections, configure Fee Types/Structures, and generate invoices.</li>
              </ol>
            </div>
          </div>
          <div className="col-md-6">
            <div className="border rounded p-3 h-100">
              <div className="fw-semibold mb-2">Authentication, Invites &amp; Multi-School Notes</div>
              <ul className="ps-3 mb-0 text-muted d-flex flex-column gap-1">
                <li><strong>Invitations:</strong> Sent from Users &amp; Admins; invite links remain valid for <strong>7 days</strong> at <code>/accept-invite</code>.</li>
                <li><strong>Password Reset:</strong> Requested from Forgot Password; reset tokens remain valid for <strong>30 minutes</strong> at <code>/reset-password</code>.</li>
                <li><strong>Account Lockout:</strong> 5 failed sign-in attempts within 15 minutes trigger a temporary lockout.</li>
                <li><strong>MFA (2FA):</strong> When TOTP authenticator MFA is enabled on an account, sign-in prompts for the 6-digit code.</li>
                <li><strong>Multi-School:</strong> Users belonging to multiple active schools can switch active school from the top header.</li>
              </ul>
            </div>
          </div>
        </div>
      </section>
    </AuthCardLayout>
  );
}
