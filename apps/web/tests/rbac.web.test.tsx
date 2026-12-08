import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AcceptInvitePage } from '../src/features/auth/AcceptInvitePage';
import { FaqPage } from '../src/features/auth/FaqPage';
import { LoginPage } from '../src/features/auth/LoginPage';
import { UserGuidePage } from '../src/features/auth/UserGuidePage';
import { AttendancePage } from '../src/features/attendance/AttendancePage';
import { ExamsPage } from '../src/features/exams/ExamsPage';
import { FeesPage } from '../src/features/fees/FeesPage';
import { TransportPage } from '../src/features/operations/TransportPage';
import { SettingsPage } from '../src/features/settings/SettingsPage';
import { StaffPage } from '../src/features/staff/StaffPage';
import { StudentsPage } from '../src/features/students/StudentsPage';
import { WebsitePage } from '../src/features/website/WebsitePage';

const authState = {
  permissions: new Set<string>(),
  modules: new Set<string>(['academic', 'students', 'staff', 'attendance', 'exams', 'fees', 'website', 'imports']),
  schoolSlug: 'demo-school',
};

vi.mock('../src/context/AuthContext', () => ({
  useAuth: () => ({
    session: null,
    activeMembership: {
      schoolId: 'school-1',
      schoolName: 'Demo School',
      schoolSlug: authState.schoolSlug,
      roles: ['custom'],
      permissions: [...authState.permissions],
      enabledModules: [...authState.modules],
    },
    isLoading: false,
    login: vi.fn(),
    quickSignin: vi.fn(),
    logout: vi.fn(),
    switchSchool: vi.fn(),
    hasPermission: (code: string) => authState.permissions.has(code),
    isModuleEnabled: (key: string) => authState.modules.has(key),
  }),
}));

function renderWithQuery(queryClient: QueryClient, node: JSX.Element, route = '/') {
  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[route]}>{node}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('RBAC UI gating', () => {
  beforeEach(() => {
    authState.permissions = new Set();
    authState.modules = new Set(['academic', 'students', 'staff', 'attendance', 'exams', 'fees', 'website', 'imports']);
  });

  it('should show attendance summary rows for a student without students.view', () => {
    authState.permissions = new Set(['attendance.view']);
    const qc = new QueryClient();
    qc.setQueryData(['attendance', 'summary'], {
      items: [{ studentId: '11111111-2222-3333-4444-555555555555', totalDays: 20, presentDays: 18, percentage: 90 }],
    });
    qc.setQueryData(['attendance', 'leaves'], { items: [] });

    const html = renderWithQuery(qc, <AttendancePage />);
    expect(html).toContain('18 / 20');
    expect(html).toContain('90%');
    expect(html).not.toContain('No Attendance Summary');
    expect(html).not.toContain('Quick Action');
    expect(html).not.toContain('Staff Attendance');
  });

  it('should require website.create for create forms and disable inquiry select without website.update', () => {
    authState.permissions = new Set(['website.view', 'website.publish']);
    const qc = new QueryClient();
    qc.setQueryData(['website'], {
      settings: null,
      pages: [],
      admissions: [],
      inquiries: [
        { id: 'inq-1', name: 'Parent', email: 'p@example.com', phone: null, subject: 'Fees', message: 'Info?', status: 'new', createdAt: '2026-01-01T00:00:00Z' },
      ],
    });

    const readOnlyHtml = renderWithQuery(qc, <WebsitePage />);
    expect(readOnlyHtml).not.toContain('Publish News Announcement');
    expect(readOnlyHtml).not.toContain('Publish Custom Page');
    expect(readOnlyHtml).toContain('No custom pages published yet.');
    expect(readOnlyHtml).toMatch(/<select[^>]*disabled=""[^>]*aria-label="Status for Parent"/);

    authState.permissions = new Set(['website.view', 'website.create']);
    const creatorHtml = renderWithQuery(qc, <WebsitePage />);
    expect(creatorHtml).toContain('Publish News Announcement');
    expect(creatorHtml).toContain('Publish Custom Page');
  });

  it('should only show Publish Results when user has exams.publish', () => {
    const qc = new QueryClient();
    qc.setQueryData(['exams'], {
      items: [{ id: 'ex-1', name: 'Midterm', category: 'mid_term', isPublished: false, examSubjects: [] }],
    });

    authState.permissions = new Set(['exams.view', 'exams.update']);
    const graderHtml = renderWithQuery(qc, <ExamsPage />);
    expect(graderHtml).not.toContain('Create Examination');
    expect(graderHtml).not.toContain('Publish Results');
    expect(graderHtml).not.toContain('<th>Action</th>');

    authState.permissions = new Set(['exams.view', 'exams.publish']);
    const publisherHtml = renderWithQuery(qc, <ExamsPage />);
    expect(publisherHtml).toContain('Publish Results');
  });

  it('should disable General Settings inputs and hide export without schools.update/schools.export', () => {
    authState.permissions = new Set(['schools.view']);
    const qc = new QueryClient();
    qc.setQueryData(['settings'], {
      school: { id: 's1', name: 'Demo', slug: 'demo', timezone: 'Asia/Kolkata', currency: 'INR' },
      settings: { dateFormat: 'DD/MM/YYYY', studentFeeViewEnabled: false },
      modules: [],
      sequences: [],
    });

    const html = renderWithQuery(qc, <SettingsPage />, '/settings');
    expect(html).toContain('<fieldset disabled="">');
    expect(html).not.toContain('Save Settings');
    expect(html).not.toContain('Export Full School Package');
  });

  it('should gate CSV Dry-Run Validator on imports.create independently of students.create', () => {
    authState.permissions = new Set(['students.view', 'imports.create']);
    const qc = new QueryClient();
    qc.setQueryData(['students', ''], { items: [] });

    const html = renderWithQuery(qc, <StudentsPage />);
    expect(html).toContain('Bulk Student CSV Dry-Run Validator');
    expect(html).not.toContain('Admit New Student');
  });

  it('should hide Refunds Action column and creation empty-state hint without fees write permissions', () => {
    authState.permissions = new Set(['fees.view']);
    const qc = new QueryClient();
    qc.setQueryData(['fees', 'summary'], { totalBilled: '0', totalCollected: '0', totalPending: '0', overdueInvoices: 0 });
    qc.setQueryData(['fees', 'invoices'], { items: [] });
    qc.setQueryData(['fees', 'payments'], { items: [] });
    qc.setQueryData(['fees', 'refunds'], {
      items: [{ id: 'r1', amount: '100', reason: 'Duplicate', status: 'pending' }],
    });

    const html = renderWithQuery(qc, <FeesPage />);
    expect(html).toContain('No invoices available.');
    expect(html).not.toContain('Generate an invoice above.');
    expect(html).not.toContain('<th>Action</th>');
    expect(html).not.toContain('Approve');
  });

  it('should render AcceptInvitePage for onboarding invited teachers and drivers', () => {
    const qc = new QueryClient();
    const html = renderWithQuery(qc, <AcceptInvitePage />, '/accept-invite?token=demo-token-123456789012345678901234567890');
    expect(html).toContain('Accept Invitation');
    expect(html).toContain('Activate Account');
  });

  it('should gate StaffPage create/edit forms on staff.create and staff.update', () => {
    const qc = new QueryClient();
    qc.setQueryData(['staff', ''], { items: [], total: 0 });
    qc.setQueryData(['staff', 'catalogs'], {
      departments: [{ id: 'd1', name: 'Science' }],
      designations: [{ id: 'g1', name: 'Driver' }],
    });
    qc.setQueryData(['staff', 'assignments'], { classTeachers: [], teacherAssignments: [] });
    qc.setQueryData(['academic', 'years'], { items: [] });
    qc.setQueryData(['academic', 'classes'], { items: [] });
    qc.setQueryData(['academic', 'subjects'], { items: [] });
    qc.setQueryData(['payroll', 'structures'], { items: [] });
    qc.setQueryData(['payroll', 'runs'], { items: [] });

    authState.permissions = new Set(['staff.view', 'academic.view']);
    const viewerHtml = renderWithQuery(qc, <StaffPage />);
    expect(viewerHtml).not.toContain('Register Employee / Teacher');
    expect(viewerHtml).not.toContain('Delete department Science');
    expect(viewerHtml).toContain('Teacher Class &amp; Subject Assignments');

    authState.permissions = new Set(['staff.view', 'staff.create', 'staff.update', 'academic.view']);
    const adminHtml = renderWithQuery(qc, <StaffPage />);
    expect(adminHtml).toContain('Register Employee / Teacher');
    expect(adminHtml).toContain('Assign Class Teacher');
    expect(adminHtml).toContain('+ Dept');
    expect(adminHtml).toContain('Delete department Science');
    expect(adminHtml).toContain('Delete designation Driver');
  });

  it('should show driver-scoped TransportPage controls without transport.create', () => {
    authState.modules = new Set(['transport', 'staff', 'students']);
    authState.permissions = new Set(['transport.view', 'transport.update']);
    const qc = new QueryClient();
    qc.setQueryData(['transport', 'vehicles'], { items: [] });
    qc.setQueryData(['transport', 'routes'], { items: [] });

    const html = renderWithQuery(qc, <TransportPage />);
    expect(html).toContain('Boarding Checklist');
    expect(html).toContain('My Assigned Routes');
    expect(html).not.toContain('Vehicles &amp; Compliance');
    expect(html).not.toContain('Create Route, Drivers &amp; Stops');
  });

  it('should link User Guide and FAQ from LoginPage and render all system roles', () => {
    const qc = new QueryClient();
    const loginHtml = renderWithQuery(qc, <LoginPage />);
    expect(loginHtml).toContain('href="/guide"');
    expect(loginHtml).toContain('href="/faq"');

    const guideHtml = renderWithQuery(qc, <UserGuidePage />);
    for (const role of ['super_admin', 'school_admin', 'teacher', 'parent', 'student', 'accountant', 'librarian', 'driver', 'hostel_warden']) {
      expect(guideHtml).toContain(role);
    }
    expect(guideHtml).toContain('online_exams');

    const faqHtml = renderWithQuery(qc, <FaqPage />);
    expect(faqHtml).toContain('Frequently Asked Questions');
    expect(faqHtml).toContain('Invalid request origin');
  });
});
