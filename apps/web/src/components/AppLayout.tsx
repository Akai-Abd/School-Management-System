import { useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { formatRoleLabel, useAuth } from '../context/AuthContext';
import { ThemeToggle } from './ThemeToggle';

interface NavItem {
  label: string;
  to: string;
  icon: string;
  permission?: string;
  moduleKey?: string;
  saasAdminOnly?: boolean;
}

interface NavGroup {
  section: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    section: 'Overview',
    items: [{ label: 'Dashboard', to: '/', icon: 'bi-speedometer2' }],
  },
  {
    section: 'Academics',
    items: [
      { label: 'Academic Sessions', to: '/academic', icon: 'bi-calendar3', permission: 'academic.view', moduleKey: 'academic' },
      { label: 'Students', to: '/students', icon: 'bi-people', permission: 'students.view', moduleKey: 'students' },
      { label: 'Attendance', to: '/attendance', icon: 'bi-calendar-check', permission: 'attendance.view', moduleKey: 'attendance' },
      { label: 'Timetable', to: '/timetable', icon: 'bi-table', permission: 'timetable.view', moduleKey: 'timetable' },
      { label: 'Examinations', to: '/exams', icon: 'bi-journal-check', permission: 'exams.view', moduleKey: 'exams' },
      { label: 'Online Exams', to: '/online-exams', icon: 'bi-laptop', permission: 'exams.view', moduleKey: 'online_exams' },
      { label: 'Homework', to: '/homework', icon: 'bi-book', permission: 'homework.view', moduleKey: 'homework' },
    ],
  },
  {
    section: 'Campus',
    items: [
      { label: 'Library', to: '/library', icon: 'bi-bookshelf', permission: 'library.view', moduleKey: 'library' },
      { label: 'Transport', to: '/transport', icon: 'bi-bus-front', permission: 'transport.view', moduleKey: 'transport' },
      { label: 'Hostel', to: '/hostel', icon: 'bi-building', permission: 'hostel.view', moduleKey: 'hostel' },
    ],
  },
  {
    section: 'Finance & HR',
    items: [
      { label: 'Fees & Billing', to: '/fees', icon: 'bi-receipt', permission: 'fees.view', moduleKey: 'fees' },
      { label: 'Accounting', to: '/accounting', icon: 'bi-journal-richtext', permission: 'accounting.view', moduleKey: 'accounting' },
      { label: 'Staff Records', to: '/staff', icon: 'bi-person-badge', permission: 'staff.view', moduleKey: 'staff' },
    ],
  },
  {
    section: 'Configuration',
    items: [
      { label: 'School Settings', to: '/settings', icon: 'bi-gear', permission: 'schools.view' },
      { label: 'Subscription', to: '/settings?tab=billing', icon: 'bi-credit-card', permission: 'schools.view' },
      { label: 'Website Manager', to: '/website', icon: 'bi-globe', permission: 'website.view', moduleKey: 'website' },
      { label: 'Notifications', to: '/notifications', icon: 'bi-bell', moduleKey: 'communications' },
    ],
  },
  {
    section: 'Platform',
    items: [
      { label: 'Schools', to: '/platform', icon: 'bi-buildings', saasAdminOnly: true },
      { label: 'Subscription Plans', to: '/platform?tab=plans', icon: 'bi-layers', saasAdminOnly: true },
      { label: 'Licenses & WhatsApp', to: '/platform?tab=licenses', icon: 'bi-key', saasAdminOnly: true },
      { label: 'Platform Audit Logs', to: '/platform?tab=audit', icon: 'bi-journal-text', saasAdminOnly: true },
    ],
  },
  {
    section: 'System',
    items: [
      { label: 'Users & Admins', to: '/settings?tab=users', icon: 'bi-people-fill', permission: 'users.view' },
      { label: 'Roles & Permissions', to: '/settings?tab=roles', icon: 'bi-shield-check', permission: 'roles.view' },
      { label: 'Audit Logs', to: '/settings?tab=audit', icon: 'bi-clipboard-check', permission: 'audit_logs.view' },
    ],
  },
];

const SETTINGS_TAB_LINKS = new Set(['users', 'roles', 'audit', 'billing']);
const PLATFORM_TAB_LINKS = new Set(['plans', 'licenses', 'audit']);
const ALL_NAV_ITEMS = NAV_GROUPS.flatMap((g) => g.items);

export function resolveNavKey(pathname: string, search: string): string {
  const searchTab = new URLSearchParams(search).get('tab');
  if (pathname === '/settings' && searchTab && SETTINGS_TAB_LINKS.has(searchTab)) {
    return `/settings?tab=${searchTab}`;
  }
  if (pathname === '/platform' && searchTab && PLATFORM_TAB_LINKS.has(searchTab)) {
    return `/platform?tab=${searchTab}`;
  }
  return pathname;
}

export function resolvePageTitle(effectiveKey: string): string {
  return ALL_NAV_ITEMS.find((item) => item.to === effectiveKey)?.label ?? (effectiveKey === '/' ? 'Dashboard' : 'Page');
}

export function getVisibleNavGroups(opts: {
  isSaasAdmin: boolean;
  hasPermission: (code: string) => boolean;
  isModuleEnabled: (moduleKey: string) => boolean;
}) {
  return NAV_GROUPS.map((group) => ({
    section: group.section,
    items: group.items.filter(
      (item) =>
        (!item.saasAdminOnly || opts.isSaasAdmin) &&
        (!item.permission || opts.hasPermission(item.permission)) &&
        (!item.moduleKey || opts.isModuleEnabled(item.moduleKey)),
    ),
  })).filter((group) => group.items.length > 0);
}

export function AppLayout() {
  const { session, activeMembership, logout, switchSchool, hasPermission, isModuleEnabled } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const isSaasAdmin = Boolean(session?.appMode === 'saas' && session.user.isPlatformAdmin);
  const visibleGroups = getVisibleNavGroups({ isSaasAdmin, hasPermission, isModuleEnabled });

  const effectiveKey = resolveNavKey(location.pathname, location.search);
  const pageTitle = resolvePageTitle(effectiveKey);
  const publicUrl = activeMembership ? `/public/${activeMembership.schoolSlug}` : '/public/demo-school';
  const initials = (session?.user.fullName ?? 'U')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join('');

  async function handleSignOut() {
    // Wait for logout POST, then leave ProtectedShell("/") before clearing session so LandingRedirect does not fire.
    await logout(() => navigate('/login', { replace: true }));
  }

  return (
    <div className="app-shell">
      <div
        className={`sidebar-overlay ${sidebarOpen ? 'show' : ''}`}
        onClick={() => setSidebarOpen(false)}
        aria-hidden="true"
      />

      <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`} aria-label="Sidebar navigation">
        <div className="sidebar-brand">
          <img src="/assets/images/logo.svg" alt="Akai" />
          <div>
            <div className="brand-name">Akai</div>
            <div className="brand-sub">{activeMembership?.schoolName ?? (isSaasAdmin ? 'Platform Admin' : 'School ERP')}</div>
          </div>
        </div>

        <div className="sidebar-scroll">
          <nav className="sidebar-nav" aria-label="Primary navigation">
            {visibleGroups.map((group) => (
              <div key={group.section}>
                <div className="sidebar-section">{group.section}</div>
                {group.items.map((item) => (
                  <Link
                    key={item.to}
                    to={item.to}
                    className={effectiveKey === item.to ? 'active' : undefined}
                    onClick={() => setSidebarOpen(false)}
                  >
                    <i className={`bi ${item.icon}`} aria-hidden="true" />
                    <span>{item.label}</span>
                  </Link>
                ))}
              </div>
            ))}
          </nav>
        </div>

        <div className="sidebar-footer d-flex flex-column gap-2">
          {activeMembership && (
            <a href={publicUrl} target="_blank" rel="noreferrer" className="text-decoration-none text-reset d-flex align-items-center justify-content-between">
              <span>
                <i className="bi bi-globe2 me-2" aria-hidden="true" />
                Public School Website
              </span>
              <i className="bi bi-box-arrow-up-right" aria-hidden="true" />
            </a>
          )}
          <div className="d-flex align-items-center justify-content-between">
            <span className="text-truncate">{activeMembership?.schoolName ?? (isSaasAdmin ? 'Platform Mode' : 'Standalone')}</span>
            <span className="badge text-bg-success" style={{ fontSize: '.62rem' }}>Live</span>
          </div>
        </div>
      </aside>

      <div className="main-wrap">
        <header className="topbar">
          <button
            className="icon-btn d-lg-none"
            type="button"
            onClick={() => setSidebarOpen((prev) => !prev)}
            aria-label="Toggle navigation"
          >
            <i className="bi bi-list fs-5" />
          </button>

          <div className="page-heading">
            <h1>{pageTitle}</h1>
            <div className="crumbs">
              <Link to="/">Home</Link>
              {location.pathname !== '/' && (
                <>
                  <span className="sep">/</span>
                  <span>{pageTitle}</span>
                </>
              )}
            </div>
          </div>

          <div className="topbar-actions">
            {session && (session.memberships.length > 1 || (isSaasAdmin && session.memberships.length > 0)) && (
              <select
                className="form-select form-select-sm me-2"
                aria-label="Active school"
                style={{ width: 'auto', maxWidth: 210 }}
                value={session.activeSchoolId ?? ''}
                onChange={(e) => void switchSchool(e.target.value || null)}
              >
                {isSaasAdmin && <option value="">Platform Mode</option>}
                {session.memberships.map((m) => (
                  <option key={m.schoolId} value={m.schoolId}>
                    {m.schoolName}
                  </option>
                ))}
              </select>
            )}

            <ThemeToggle />

            <div className="profile-btn d-none d-sm-flex">
              <span className="avatar avatar-sm">{initials}</span>
              <div className="profile-meta">
                <strong>{session?.user.fullName}</strong>
                <span className="text-capitalize">{activeMembership?.roles[0] ? formatRoleLabel(activeMembership.roles[0]) : (isSaasAdmin ? 'Super Admin' : 'User')}</span>
              </div>
            </div>

            <button
              type="button"
              className="btn btn-sm btn-outline-secondary"
              aria-label="Sign out"
              title="Sign out"
              onClick={() => void handleSignOut()}
            >
              <i className="bi bi-box-arrow-right me-sm-1" aria-hidden="true" />
              <span className="d-none d-sm-inline">Sign out</span>
            </button>
          </div>
        </header>

        <main className="page-body">
          {session?.subscriptionNotice && session.subscriptionNotice.mode !== 'full' && (
            <div
              className={`alert ${session.subscriptionNotice.mode === 'blocked' ? 'alert-danger' : 'alert-warning'} py-2 mb-3 d-flex flex-wrap justify-content-between align-items-center gap-2`}
              role="alert"
            >
              <span>{session.subscriptionNotice.reason}</span>
              {hasPermission('schools.view') && (
                <Link
                  className={`btn btn-sm py-0 ${session.subscriptionNotice.mode === 'blocked' ? 'btn-danger' : 'btn-dark'}`}
                  to="/settings?tab=billing"
                >
                  Renew Plan
                </Link>
              )}
            </div>
          )}
          <Outlet />
        </main>

        <footer className="page-footer d-flex flex-wrap justify-content-between align-items-center gap-2">
          <span>&copy; {new Date().getFullYear()} Akai School Management System</span>
          <span>{activeMembership?.schoolName ?? (isSaasAdmin ? 'Platform Mode' : 'Standalone')}</span>
        </footer>
      </div>
    </div>
  );
}
