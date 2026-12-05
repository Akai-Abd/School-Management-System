import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ApiClientError, apiFetch } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { EmptyState, ErrorState } from '../../components/States';

interface PortalResponse {
  students: Array<{
    id: string;
    admissionNumber: string;
    name: string;
    enrollment: string;
    attendanceSummary: { total: number; present: number };
    publishedResultsCount: number;
    invoices: Array<{ id: string }>;
  }>;
}

interface DashboardSummaryResponse {
  roles: string[];
  metrics: {
    totalStudents: number;
    totalStaff: number;
    pendingLeaves: number;
    feeCollected: number;
    feeOutstanding: number;
    totalBooks: number;
    availableBookCopies: number;
    activeRoutes: number;
    occupiedBeds: number;
    totalBeds: number;
  };
}

interface PlatformSchoolsSummaryResponse {
  items: Array<{
    id: string;
    status: string;
    usage?: { students: number; staff: number };
    subscription: { status: 'trial' | 'active' | 'past_due' | 'cancelled' } | null;
  }>;
  activeGrants: Array<{ id: string }>;
}

interface PlatformPlansSummaryResponse {
  items: Array<{ id: string; isActive: boolean }>;
}

interface DashboardCardItem {
  label: string;
  value: string;
  valueClass?: string;
  icon: string;
  tone: string;
  to: string;
  progress?: number | null;
  progressTone?: string;
  note?: string;
}

export function buildPlatformDashboardCards(
  platformSchools: PlatformSchoolsSummaryResponse['items'],
  platformGrants: PlatformSchoolsSummaryResponse['activeGrants'],
  platformPlans: PlatformPlansSummaryResponse['items'],
  fmt = new Intl.NumberFormat(),
): DashboardCardItem[] {
  const activeSchools = platformSchools.filter((s) => s.status === 'active').length;
  const inactiveSchools = platformSchools.length - activeSchools;
  const activeSubs = platformSchools.filter(
    (s) => s.subscription?.status === 'active' || s.subscription?.status === 'trial',
  ).length;
  const trialSubs = platformSchools.filter((s) => s.subscription?.status === 'trial').length;
  const attentionSubs = platformSchools.filter(
    (s) => s.subscription?.status === 'past_due' || s.subscription?.status === 'cancelled',
  ).length;
  const totalStudents = platformSchools.reduce((sum, s) => sum + (s.usage?.students ?? 0), 0);
  const totalStaff = platformSchools.reduce((sum, s) => sum + (s.usage?.staff ?? 0), 0);
  const subPct = platformSchools.length > 0 ? Math.round((activeSubs / platformSchools.length) * 100) : null;

  return [
    {
      label: 'Total Schools',
      value: fmt.format(platformSchools.length),
      icon: 'bi-buildings',
      tone: 'i-primary',
      to: '/platform',
      note: `${fmt.format(activeSchools)} active · ${fmt.format(inactiveSchools)} inactive`,
    },
    {
      label: 'Active Subscriptions',
      value: fmt.format(activeSubs),
      valueClass: activeSubs > 0 ? 'text-success' : '',
      icon: 'bi-check2-circle',
      tone: 'i-green',
      to: '/platform',
      progress: subPct,
      progressTone: 'bg-success',
      note: trialSubs > 0 ? `${fmt.format(trialSubs)} on trial` : 'Active & trial plans',
    },
    {
      label: 'Past Due / Cancelled',
      value: fmt.format(attentionSubs),
      valueClass: attentionSubs > 0 ? 'text-danger' : '',
      icon: 'bi-exclamation-triangle',
      tone: 'i-rose',
      to: '/platform',
      note: attentionSubs > 0 ? 'Needs billing follow-up' : 'All accounts current',
    },
    {
      label: 'Platform Students',
      value: fmt.format(totalStudents),
      icon: 'bi-people',
      tone: 'i-blue',
      to: '/platform',
      note: 'Active students across schools',
    },
    {
      label: 'Platform Staff',
      value: fmt.format(totalStaff),
      icon: 'bi-person-badge',
      tone: 'i-teal',
      to: '/platform',
      note: 'Active staff across schools',
    },
    {
      label: 'Support Grants',
      value: fmt.format(platformGrants.length),
      valueClass: platformGrants.length > 0 ? 'text-warning' : '',
      icon: 'bi-key',
      tone: 'i-amber',
      to: '/platform',
      note: platformGrants.length > 0 ? 'Break-glass access active' : 'No active grants',
    },
    {
      label: 'Subscription Plans',
      value: fmt.format(platformPlans.filter((p) => p.isActive).length),
      icon: 'bi-layers',
      tone: 'i-purple',
      to: '/platform?tab=plans',
      note: 'Configured SaaS tiers',
    },
    {
      label: 'Platform Audit Logs',
      value: 'View',
      icon: 'bi-journal-text',
      tone: 'i-slate',
      to: '/platform?tab=audit',
      note: 'Onboarding, billing & grants',
    },
  ];
}

export function DashboardPage() {
  const { session, activeMembership, hasPermission, isModuleEnabled } = useAuth();
  const isPlatformMode = Boolean(session?.appMode === 'saas' && session.user.isPlatformAdmin && !activeMembership);
  const isPortalRole = Boolean(
    activeMembership?.roles.some((r) => r === 'parent' || r === 'student'),
  );

  const summaryQuery = useQuery({
    queryKey: ['dashboards', 'summary'],
    queryFn: () => apiFetch<DashboardSummaryResponse>('/api/v1/dashboards/summary'),
    enabled: Boolean(activeMembership) && !isPortalRole,
  });

  const portalQuery = useQuery({
    queryKey: ['me', 'portal'],
    queryFn: () => apiFetch<PortalResponse>('/api/v1/me/portal'),
    enabled: isPortalRole && Boolean(activeMembership),
  });

  const platformSchoolsQuery = useQuery({
    queryKey: ['platform', 'schools'],
    queryFn: () => apiFetch<PlatformSchoolsSummaryResponse>('/api/v1/platform/schools'),
    enabled: isPlatformMode,
  });

  const platformPlansQuery = useQuery({
    queryKey: ['platform', 'plans'],
    queryFn: () => apiFetch<PlatformPlansSummaryResponse>('/api/v1/platform/plans'),
    enabled: isPlatformMode,
  });

  if (!activeMembership && !session?.user.isPlatformAdmin) {
    return (
      <EmptyState
        title="No Active School Context"
        description="Your account is not assigned to an active school yet. Contact your administrator."
      />
    );
  }

  const m = summaryQuery.data?.metrics;
  const fmt = new Intl.NumberFormat();
  const roleLabel =
    activeMembership?.roles.map((r) => r.replace(/_/g, ' ')).join(', ') || 'Super Admin';

  const quickActions = isPlatformMode
    ? [
        { label: 'Schools', to: '/platform', icon: 'bi-buildings' },
        { label: 'Subscription Plans', to: '/platform?tab=plans', icon: 'bi-layers' },
        { label: 'Audit Logs', to: '/platform?tab=audit', icon: 'bi-journal-text' },
      ]
    : [
        ...(session?.appMode === 'saas' && session.user.isPlatformAdmin
          ? [{ label: 'Schools', to: '/platform', icon: 'bi-buildings' }]
          : []),
        ...[
          { label: 'Students', to: '/students', icon: 'bi-people', permission: 'students.view', moduleKey: 'students' },
          { label: 'Attendance', to: '/attendance', icon: 'bi-calendar-check', permission: 'attendance.view', moduleKey: 'attendance' },
          { label: 'Fees & Billing', to: '/fees', icon: 'bi-receipt', permission: 'fees.view', moduleKey: 'fees' },
          { label: 'Website CMS', to: '/website', icon: 'bi-globe', permission: 'website.view', moduleKey: 'website' },
        ].filter((a) => hasPermission(a.permission) && isModuleEnabled(a.moduleKey)),
      ];

  const totalBilled = m ? m.feeCollected + m.feeOutstanding : 0;
  const feePct = totalBilled > 0 && m ? Math.round((m.feeCollected / totalBilled) * 100) : null;
  const hostelPct = m && m.totalBeds > 0 ? Math.round((m.occupiedBeds / m.totalBeds) * 100) : null;

  const platformSchools = platformSchoolsQuery.data?.items;
  const platformGrants = platformSchoolsQuery.data?.activeGrants ?? [];
  const platformPlans = platformPlansQuery.data?.items ?? [];
  const platformCards: DashboardCardItem[] = platformSchools
    ? buildPlatformDashboardCards(platformSchools, platformGrants, platformPlans, fmt)
    : [];

  const statCards: DashboardCardItem[] = (
    m
      ? [
          { label: 'Active Students', value: fmt.format(m.totalStudents), icon: 'bi-people', tone: 'i-primary', to: '/students', permission: 'students.view', moduleKey: 'students' },
          { label: 'Active Staff', value: fmt.format(m.totalStaff), icon: 'bi-person-badge', tone: 'i-blue', to: '/staff', permission: 'staff.view', moduleKey: 'staff' },
          {
            label: 'Fees Collected',
            value: fmt.format(m.feeCollected),
            valueClass: m.feeCollected > 0 ? 'text-success' : '',
            icon: 'bi-cash-stack',
            tone: 'i-green',
            to: '/fees',
            permission: 'fees.view',
            moduleKey: 'fees',
            progress: feePct,
            progressTone: 'bg-success',
            note: feePct !== null ? `${feePct}% of billed fees` : 'No billed fees yet',
          },
          {
            label: 'Fees Outstanding',
            value: fmt.format(m.feeOutstanding),
            valueClass: m.feeOutstanding > 0 ? 'text-danger' : '',
            icon: 'bi-exclamation-circle',
            tone: 'i-rose',
            to: '/fees',
            permission: 'fees.view',
            moduleKey: 'fees',
            note: m.feeOutstanding > 0 ? 'Pending collection' : 'All settled',
          },
          {
            label: 'Pending Leaves',
            value: fmt.format(m.pendingLeaves),
            valueClass: m.pendingLeaves > 0 ? 'text-warning' : '',
            icon: 'bi-calendar2-check',
            tone: 'i-amber',
            to: '/attendance',
            permission: 'attendance.view',
            moduleKey: 'attendance',
            note: m.pendingLeaves > 0 ? 'Awaiting review' : 'Queue clear',
          },
          {
            label: 'Library Copies',
            value: fmt.format(m.availableBookCopies),
            icon: 'bi-bookshelf',
            tone: 'i-teal',
            to: '/library',
            permission: 'library.view',
            moduleKey: 'library',
            note: `${fmt.format(m.totalBooks)} titles in catalog`,
          },
          { label: 'Transport Routes', value: fmt.format(m.activeRoutes), icon: 'bi-bus-front', tone: 'i-purple', to: '/transport', permission: 'transport.view', moduleKey: 'transport' },
          {
            label: 'Hostel Occupancy',
            value: `${fmt.format(m.occupiedBeds)}/${fmt.format(m.totalBeds)}`,
            icon: 'bi-building',
            tone: 'i-slate',
            to: '/hostel',
            permission: 'hostel.view',
            moduleKey: 'hostel',
            progress: hostelPct,
            progressTone: 'bg-primary',
            note: hostelPct !== null ? `${hostelPct}% beds occupied` : 'No beds configured',
          },
        ]
      : []
  ).filter((card) => hasPermission(card.permission) && isModuleEnabled(card.moduleKey));

  const visibleCards = isPlatformMode ? platformCards : !isPortalRole && m ? statCards : [];

  return (
    <div className="d-flex flex-column gap-4">
      <section className="welcome-banner d-flex flex-column flex-lg-row align-items-lg-center justify-content-between gap-3">
        <div>
          <h2>Welcome back, {session?.user.fullName ?? 'User'}</h2>
          <p className="d-flex flex-wrap align-items-center gap-2">
            <span>{activeMembership?.schoolName ?? 'Platform Mode'}</span>
            <span aria-hidden="true">&middot;</span>
            <span className="text-capitalize">{roleLabel}</span>
            {activeMembership && (
              <>
                <span aria-hidden="true">&middot;</span>
                {session?.user.mfaEnabled ? (
                  <span className="badge-soft bg-teal-subtle text-teal">
                    <i className="bi bi-shield-check me-1" aria-hidden="true" />
                    MFA Enabled
                  </span>
                ) : (
                  <Link to="/settings" className="text-white text-decoration-underline">
                    <i className="bi bi-shield-exclamation me-1" aria-hidden="true" />
                    Enable MFA
                  </Link>
                )}
              </>
            )}
          </p>
        </div>

        {quickActions.length > 0 && (
          <div className="welcome-actions">
            {quickActions.map((action) => (
              <Link key={action.to} to={action.to} className="welcome-pill">
                <i className={`bi ${action.icon}`} aria-hidden="true" />
                <span>{action.label}</span>
              </Link>
            ))}
          </div>
        )}
      </section>

      {isPlatformMode && platformSchoolsQuery.isError && (
        <ErrorState
          message={
            platformSchoolsQuery.error instanceof ApiClientError
              ? platformSchoolsQuery.error.message
              : 'Could not load platform overview.'
          }
          onRetry={() => void platformSchoolsQuery.refetch()}
        />
      )}

      {!isPlatformMode && !isPortalRole && summaryQuery.isError && (
        <div className="d-flex flex-column gap-2">
          <ErrorState
            message={
              summaryQuery.error instanceof ApiClientError
                ? summaryQuery.error.message
                : 'Could not load dashboard.'
            }
            onRetry={() => void summaryQuery.refetch()}
          />
          {summaryQuery.error instanceof ApiClientError &&
            summaryQuery.error.status === 403 &&
            hasPermission('schools.view') && (
              <div>
                <Link to="/settings?tab=billing" className="btn btn-sm btn-primary">
                  Manage Subscription &amp; Billing
                </Link>
              </div>
            )}
        </div>
      )}

      {isPortalRole && portalQuery.isError && (
        <ErrorState message="Could not load student portal." onRetry={() => void portalQuery.refetch()} />
      )}

      {visibleCards.length > 0 && (
        <div className="row g-3">
          {visibleCards.map((card) => (
            <div className="col-sm-6 col-xl-3" key={card.label}>
              <Link to={card.to} className="stat-card-link">
                <div className="stat-card">
                  <span className={`stat-icon ${card.tone}`}>
                    <i className={`bi ${card.icon}`} aria-hidden="true" />
                  </span>
                  <div className="flex-grow-1 min-w-0">
                    <div className="stat-label">{card.label}</div>
                    <div className={`stat-value ${card.valueClass ?? ''}`}>{card.value}</div>
                    {card.progress !== undefined && card.progress !== null && (
                      <div className="progress mt-2" aria-label={`${card.label} ${card.progress}%`}>
                        <div className={`progress-bar ${card.progressTone}`} style={{ width: `${card.progress}%` }} />
                      </div>
                    )}
                    {card.note && <div className="stat-note">{card.note}</div>}
                  </div>
                </div>
              </Link>
            </div>
          ))}
        </div>
      )}

      {!isPlatformMode && m && !isPortalRole && statCards.length === 0 && (
        <EmptyState
          title="No Dashboard Modules Available"
          description="Use the sidebar to open the sections enabled for your role."
        />
      )}

      {isPortalRole && !portalQuery.isLoading && (portalQuery.data?.students.length ?? 0) === 0 && (
        <EmptyState
          title="No Linked Student Records"
          description="No student profiles are linked to this account yet."
        />
      )}

      {isPortalRole && (portalQuery.data?.students.length ?? 0) > 0 && (
        <div className="card border-0 shadow-sm p-3">
          <h2 className="h5 mb-3">Student &amp; Parent Portal Summary</h2>
          <div className="row g-3">
            {portalQuery.data!.students.map((st) => (
              <div className="col-md-6" key={st.id}>
                <div className="border rounded p-3">
                  <div className="fw-semibold">
                    {st.name} (<code>{st.admissionNumber}</code>)
                  </div>
                  <div className="small text-muted mb-2">{st.enrollment}</div>
                  <div className="small">
                    Attendance: {st.attendanceSummary.present}/{st.attendanceSummary.total}
                  </div>
                  <div className="small">Published Exam Results: {st.publishedResultsCount}</div>
                  <div className="small">Invoices: {st.invoices.length}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
