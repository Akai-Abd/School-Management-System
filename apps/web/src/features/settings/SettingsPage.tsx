import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { apiFetch, ApiClientError } from '../../api/client';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import { useAuth } from '../../context/AuthContext';

interface SettingsResponse {
  school: { id: string; name: string; slug: string; status: string; timezone: string; currency: string };
  settings: {
    locale: string;
    dateFormat: 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'YYYY-MM-DD';
    workingDays: string[];
    roundingPolicy: string;
    studentFeeViewEnabled: boolean;
    discountApprovalAmount: string | null;
  };
  modules: Array<{ moduleKey: string; isEnabled: boolean }>;
  sequences: Array<{ id: string; docType: string; scopeKey: string; prefix: string; nextNumber: number }>;
}

interface RoleItem {
  id: string;
  key: string;
  name: string;
  isSystem: boolean;
  permissionCodes: string[];
}

interface UsersResponse {
  items: Array<{
    membershipId: string;
    status: string;
    user: { id: string; email: string; fullName: string; isActive: boolean };
    roles: Array<{ id: string; key: string; name: string }>;
  }>;
  pendingInvites: Array<{ id: string; email: string; roleId: string; expiresAt: string }>;
}

interface AuditResponse {
  items: Array<{
    id: string;
    action: string;
    entityType: string;
    createdAt: string;
    actor: { fullName: string; email: string } | null;
  }>;
  total: number;
}

type TabKey = 'general' | 'modules' | 'sequences' | 'roles' | 'users' | 'audit' | 'billing';
const VALID_TABS = new Set<TabKey>(['general', 'modules', 'sequences', 'roles', 'users', 'audit', 'billing']);

interface BillingResponse {
  appMode: 'saas' | 'standalone';
  razorpayConfigured: boolean;
  whatsappConfigured: boolean;
  whatsappConfig: {
    whatsappNumber: string;
    paymentInstructions: string;
  };
  installationId: string;
  activeLicense: {
    hasActiveLicense: boolean;
    planCode: string | null;
    expiresAt: string | null;
  };
  requests: Array<{
    id: string;
    requestCode: string;
    planId: string | null;
    planCode: string;
    durationDays: number;
    amountInr: string;
    status: string;
    createdAt: string;
  }>;
  subscription: {
    status: string;
    endsAt: string | null;
    plan: { id: string; code: string; name: string; maxStudents: number; maxStaff: number; priceMonthlyInr: string };
  } | null;
  usage: { students: number; staff: number };
  plans: Array<{
    id: string;
    code: string;
    name: string;
    maxStudents: number;
    maxStaff: number;
    enabledModulesJson: string[];
    priceMonthlyInr: string;
  }>;
}

interface WhatsappRequestResult {
  request: { requestCode: string; planCode: string; durationDays: number; amountInr: string };
  installationId: string;
  whatsappUrl: string | null;
  whatsappMessage: string;
  paymentInstructions: string;
}

export function SettingsPage() {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get('tab');
  const tab: TabKey = rawTab && VALID_TABS.has(rawTab as TabKey) ? (rawTab as TabKey) : 'general';
  const setTab = (next: TabKey) => setSearchParams(next === 'general' ? {} : { tab: next });
  const [notice, setNotice] = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRoleId, setInviteRoleId] = useState('');
  const [inviteLinkOut, setInviteLinkOut] = useState<string | null>(null);
  const [directUser, setDirectUser] = useState({ fullName: '', email: '', password: '', roleId: '', staffId: '' });
  const [editingMembershipId, setEditingMembershipId] = useState<string | null>(null);
  const [editRoleId, setEditRoleId] = useState('');
  const [editStatus, setEditStatus] = useState<'active' | 'suspended'>('active');
  const [durationMonths, setDurationMonths] = useState<1 | 6 | 12>(1);
  const [contactPhone, setContactPhone] = useState('');
  const [licenseKeyInput, setLicenseKeyInput] = useState('');
  const [waResult, setWaResult] = useState<WhatsappRequestResult | null>(null);
  const [deactCodeOut, setDeactCodeOut] = useState<string | null>(null);

  const canUpdateSettings = hasPermission('schools.update');
  const canManageSchool = hasPermission('schools.manage');
  const canExportSchool = hasPermission('schools.export');

  const settingsQuery = useQuery({
    queryKey: ['settings'],
    queryFn: () => apiFetch<SettingsResponse>('/api/v1/settings'),
    enabled: tab !== 'billing',
  });

  const rolesQuery = useQuery({
    queryKey: ['roles'],
    queryFn: () => apiFetch<{ items: RoleItem[] }>('/api/v1/roles'),
    enabled: (tab === 'roles' || (tab === 'users' && hasPermission('users.create'))) && hasPermission('roles.view'),
  });

  const usersQuery = useQuery({
    queryKey: ['users'],
    queryFn: () => apiFetch<UsersResponse>('/api/v1/users'),
    enabled: tab === 'users' && hasPermission('users.view'),
  });

  const unlinkedStaffQuery = useQuery({
    queryKey: ['staff', 'users-tab'],
    queryFn: () => apiFetch<{ items: Array<{ id: string; fullName: string; email: string | null; employeeCode: string; userId?: string | null }> }>('/api/v1/staff?limit=500'),
    enabled: tab === 'users' && hasPermission('users.create') && hasPermission('staff.view'),
  });

  const auditQuery = useQuery({
    queryKey: ['audit-logs'],
    queryFn: () => apiFetch<AuditResponse>('/api/v1/audit-logs?limit=25'),
    enabled: tab === 'audit' && hasPermission('audit_logs.view'),
  });

  const billingQuery = useQuery({
    queryKey: ['billing', 'subscription'],
    queryFn: () => apiFetch<BillingResponse>('/api/v1/billing/subscription'),
    enabled: tab === 'billing',
  });

  const startCheckout = useMutation({
    mutationFn: (planId: string) =>
      apiFetch<{ activated?: boolean; checkoutUrl?: string }>('/api/v1/billing/checkout', {
        method: 'POST',
        body: JSON.stringify({ planId }),
      }),
    onSuccess: async (res) => {
      if (res.checkoutUrl) {
        window.open(res.checkoutUrl, '_blank', 'noopener,noreferrer');
        setNotice('Razorpay checkout opened. Access updates automatically once payment confirms.');
      } else if (res.activated) {
        setNotice('Free subscription plan activated.');
        await queryClient.invalidateQueries({ queryKey: ['billing', 'subscription'] });
        await queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
      }
    },
    onError: (err) => setNotice(err instanceof ApiClientError ? err.message : 'Checkout failed'),
  });

  const requestWhatsapp = useMutation({
    mutationFn: (planId: string) =>
      apiFetch<WhatsappRequestResult>('/api/v1/billing/whatsapp-request', {
        method: 'POST',
        body: JSON.stringify({
          planId,
          durationMonths,
          ...(contactPhone.trim() ? { contactPhone: contactPhone.trim() } : {}),
        }),
      }),
    onSuccess: async (res) => {
      setWaResult(res);
      if (res.whatsappUrl) {
        window.open(res.whatsappUrl, '_blank', 'noopener,noreferrer');
      }
      setNotice(`WhatsApp request ${res.request.requestCode} created. Complete payment on WhatsApp and paste your License Code below.`);
      await queryClient.invalidateQueries({ queryKey: ['billing', 'subscription'] });
    },
    onError: (err) => setNotice(err instanceof ApiClientError ? err.message : 'Could not create WhatsApp request'),
  });

  const activateLicense = useMutation({
    mutationFn: (licenseKey: string) =>
      apiFetch<{ plan: { name: string; code: string }; expiresAt: string }>('/api/v1/billing/license/activate', {
        method: 'POST',
        body: JSON.stringify({ licenseKey }),
      }),
    onSuccess: async (res) => {
      setLicenseKeyInput('');
      setDeactCodeOut(null);
      setNotice(`License activated for ${res.plan.name} (expires ${new Date(res.expiresAt).toLocaleDateString()}).`);
      await queryClient.invalidateQueries({ queryKey: ['billing', 'subscription'] });
      await queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
      await queryClient.invalidateQueries({ queryKey: ['settings'] });
    },
    onError: (err) => setNotice(err instanceof ApiClientError ? err.message : 'License activation failed'),
  });

  const deactivateLicense = useMutation({
    mutationFn: () =>
      apiFetch<{ deactivationCode: string }>('/api/v1/billing/license/deactivate', {
        method: 'POST',
      }),
    onSuccess: async (res) => {
      setDeactCodeOut(res.deactivationCode);
      setNotice('License deactivated. Share the deactivation code below with support to transfer to a new installation.');
      await queryClient.invalidateQueries({ queryKey: ['billing', 'subscription'] });
      await queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
    },
    onError: (err) => setNotice(err instanceof ApiClientError ? err.message : 'Deactivation failed'),
  });

  const updateSettings = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      apiFetch('/api/v1/settings', { method: 'PATCH', body: JSON.stringify(payload) }),
    onSuccess: async () => {
      setNotice('School settings saved.');
      await queryClient.invalidateQueries({ queryKey: ['settings'] });
    },
    onError: (err) => setNotice(err instanceof ApiClientError ? err.message : 'Failed to save settings'),
  });

  const toggleModule = useMutation({
    mutationFn: (modules: Array<{ moduleKey: string; isEnabled: boolean }>) =>
      apiFetch('/api/v1/settings/modules', { method: 'PUT', body: JSON.stringify({ modules }) }),
    onSuccess: async () => {
      setNotice('Module configuration updated.');
      await queryClient.invalidateQueries({ queryKey: ['settings'] });
      await queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
    },
    onError: (err) => setNotice(err instanceof ApiClientError ? err.message : 'Failed to update module'),
  });

  const sendInvite = useMutation({
    mutationFn: () =>
      apiFetch<{ email: string; emailSent?: boolean; invitePath?: string; devInviteToken?: string }>('/api/v1/users/invite', {
        method: 'POST',
        body: JSON.stringify({ email: inviteEmail, roleId: inviteRoleId }),
      }),
    onSuccess: async (res) => {
      setInviteEmail('');
      const fullInviteUrl = res.invitePath ? `${window.location.origin}${res.invitePath}` : null;
      setInviteLinkOut(fullInviteUrl);
      setNotice(
        res.emailSent
          ? `Invitation email sent to ${res.email}.`
          : `Invitation created for ${res.email}. Email delivery is not configured—share the invite link below.`,
      );
      await queryClient.invalidateQueries({ queryKey: ['users'] });
    },
    onError: (err) => setNotice(err instanceof ApiClientError ? err.message : 'Failed to invite user'),
  });

  const createUserDirect = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/users', {
        method: 'POST',
        body: JSON.stringify({
          fullName: directUser.fullName,
          email: directUser.email,
          password: directUser.password,
          roleId: directUser.roleId,
          ...(directUser.staffId ? { staffId: directUser.staffId } : {}),
        }),
      }),
    onSuccess: async () => {
      setDirectUser({ fullName: '', email: '', password: '', roleId: '', staffId: '' });
      setNotice('User account created and activated.');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['users'] }),
        queryClient.invalidateQueries({ queryKey: ['staff'] }),
      ]);
    },
    onError: (err) => setNotice(err instanceof ApiClientError ? err.message : 'Failed to create user'),
  });

  const revokeInvite = useMutation({
    mutationFn: (inviteId: string) => apiFetch(`/api/v1/users/invites/${inviteId}`, { method: 'DELETE' }),
    onSuccess: async () => {
      setNotice('Invitation revoked.');
      await queryClient.invalidateQueries({ queryKey: ['users'] });
    },
    onError: (err) => setNotice(err instanceof ApiClientError ? err.message : 'Failed to revoke invite'),
  });

  const updateUserRoles = useMutation({
    mutationFn: ({ membershipId, roleId, status }: { membershipId: string; roleId: string; status: 'active' | 'suspended' }) =>
      apiFetch(`/api/v1/users/${membershipId}/roles`, {
        method: 'PATCH',
        body: JSON.stringify({ roleIds: [roleId], status }),
      }),
    onSuccess: async () => {
      setEditingMembershipId(null);
      setNotice('User role and status updated.');
      await queryClient.invalidateQueries({ queryKey: ['users'] });
    },
    onError: (err) => setNotice(err instanceof ApiClientError ? err.message : 'Failed to update user'),
  });

  const school = settingsQuery.data?.school;
  const settings = settingsQuery.data?.settings;
  const modules = settingsQuery.data?.modules ?? [];
  const sequences = settingsQuery.data?.sequences ?? [];
  const settingsBlockedBySub =
    settingsQuery.isError &&
    settingsQuery.error instanceof ApiClientError &&
    settingsQuery.error.status === 403;

  return (
    <div>
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <h1 className="h3 mb-0">School Settings & Administration</h1>
        {school && canExportSchool && (
          <a href="/api/v1/settings/export.json" className="btn btn-sm btn-outline-secondary">
            Export Full School Package
          </a>
        )}
      </div>

      {notice && (
        <div className="alert alert-info py-2 d-flex justify-content-between align-items-center" role="status">
          <span>{notice}</span>
          <button type="button" className="btn-close btn-sm" aria-label="Close" onClick={() => setNotice(null)} />
        </div>
      )}

      <ul className="nav nav-tabs mb-4">
        {(
          [
            ['general', 'General'],
            ['modules', 'Modules'],
            ['sequences', 'Numbering'],
            ['roles', 'Roles'],
            ['users', 'Users & Invites'],
            ['audit', 'Audit Logs'],
            ['billing', 'Subscription'],
          ] as Array<[TabKey, string]>
        ).map(([key, label]) => (
          <li className="nav-item" key={key}>
            <button
              type="button"
              className={`nav-link ${tab === key ? 'active fw-semibold' : ''}`}
              onClick={() => setTab(key)}
            >
              {label}
            </button>
          </li>
        ))}
      </ul>

      {tab !== 'billing' && settingsQuery.isLoading && <LoadingState label="Loading school settings..." />}

      {tab !== 'billing' && !settingsQuery.isLoading && (settingsQuery.isError || !settingsQuery.data) && (
        <div className="d-flex flex-column gap-3">
          <ErrorState
            message={
              settingsQuery.error instanceof ApiClientError
                ? settingsQuery.error.message
                : 'Could not load school settings.'
            }
            onRetry={() => void settingsQuery.refetch()}
          />
          {settingsBlockedBySub && (
            <div>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setTab('billing')}>
                Open Subscription &amp; Billing
              </button>
            </div>
          )}
        </div>
      )}

      {tab === 'general' && school && settings && (
        <form
          className="card border-0 shadow-sm p-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!canUpdateSettings) return;
            const fd = new FormData(e.currentTarget);
            updateSettings.mutate({
              name: String(fd.get('name') ?? ''),
              timezone: String(fd.get('timezone') ?? ''),
              currency: String(fd.get('currency') ?? ''),
              dateFormat: String(fd.get('dateFormat') ?? 'DD/MM/YYYY'),
              studentFeeViewEnabled: fd.get('studentFeeViewEnabled') === 'on',
            });
          }}
        >
          <fieldset disabled={!canUpdateSettings}>
            <div className="row g-3">
              <div className="col-md-6">
                <label className="form-label" htmlFor="schoolName">School Name</label>
                <input id="schoolName" name="name" className="form-control" defaultValue={school.name} required />
              </div>
              <div className="col-md-3">
                <label className="form-label" htmlFor="timezone">Timezone</label>
                <input id="timezone" name="timezone" className="form-control" defaultValue={school.timezone} required />
              </div>
              <div className="col-md-3">
                <label className="form-label" htmlFor="currency">Currency</label>
                <input id="currency" name="currency" className="form-control" defaultValue={school.currency} maxLength={3} required />
              </div>
              <div className="col-md-4">
                <label className="form-label" htmlFor="dateFormat">Date Format</label>
                <select id="dateFormat" name="dateFormat" className="form-select" defaultValue={settings.dateFormat}>
                  <option value="DD/MM/YYYY">DD/MM/YYYY</option>
                  <option value="MM/DD/YYYY">MM/DD/YYYY</option>
                  <option value="YYYY-MM-DD">YYYY-MM-DD</option>
                </select>
              </div>
              <div className="col-md-8 d-flex align-items-end">
                <div className="form-check">
                  <input
                    id="studentFeeViewEnabled"
                    name="studentFeeViewEnabled"
                    type="checkbox"
                    className="form-check-input"
                    defaultChecked={settings.studentFeeViewEnabled}
                  />
                  <label className="form-check-label" htmlFor="studentFeeViewEnabled">
                    Allow students to view fee information (PRD D11)
                  </label>
                </div>
              </div>
            </div>
            {canUpdateSettings && (
              <div className="mt-4">
                <button type="submit" className="btn btn-primary" disabled={updateSettings.isPending}>
                  {updateSettings.isPending ? 'Saving...' : 'Save Settings'}
                </button>
              </div>
            )}
          </fieldset>
        </form>
      )}

      {tab === 'modules' && (
        <div className="card border-0 shadow-sm p-4">
          <p className="text-muted small">Disabling a module hides it and blocks API access without deleting data.</p>
          <div className="row g-2">
            {modules.map((m) => (
              <div className="col-md-4" key={m.moduleKey}>
                <div className="border rounded p-2 d-flex justify-content-between align-items-center">
                  <span className="text-capitalize">{m.moduleKey.replace('_', ' ')}</span>
                  <input
                    type="checkbox"
                    className="form-check-input"
                    aria-label={`Toggle ${m.moduleKey}`}
                    checked={m.isEnabled}
                    disabled={!canManageSchool || toggleModule.isPending}
                    onChange={(e) =>
                      toggleModule.mutate([{ moduleKey: m.moduleKey, isEnabled: e.target.checked }])
                    }
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'sequences' && (
        <div className="card border-0 shadow-sm p-4">
          <div className="table-responsive">
            <table className="table table-sm mb-0">
              <thead>
                <tr>
                  <th>Document Type</th>
                  <th>Prefix</th>
                  <th>Next Number</th>
                </tr>
              </thead>
              <tbody>
                {sequences.map((seq) => (
                  <tr key={seq.id}>
                    <td className="text-capitalize">{seq.docType}</td>
                    <td><code>{seq.prefix}</code></td>
                    <td>{seq.nextNumber}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'roles' && (
        <div className="card border-0 shadow-sm p-4">
          {!hasPermission('roles.view') ? (
            <EmptyState title="Access Restricted" description="Requires roles.view permission." />
          ) : rolesQuery.isLoading ? (
            <LoadingState label="Loading roles..." />
          ) : (
            <div className="table-responsive">
              <table className="table table-sm mb-0">
                <thead>
                  <tr>
                    <th>Role</th>
                    <th>Key</th>
                    <th>Type</th>
                    <th>Permissions</th>
                  </tr>
                </thead>
                <tbody>
                  {(rolesQuery.data?.items ?? []).map((r) => (
                    <tr key={r.id}>
                      <td>{r.name}</td>
                      <td><code>{r.key}</code></td>
                      <td><span className={`badge ${r.isSystem ? 'text-bg-primary' : 'text-bg-secondary'}`}>{r.isSystem ? 'System' : 'Custom'}</span></td>
                      <td>{r.permissionCodes.length}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'users' && (
        <div className="d-flex flex-column gap-3">
          {hasPermission('users.create') && (
            <div className="card border-0 shadow-sm p-4">
              <h2 className="h6 mb-3">Send User Invitation Link</h2>
              <form
                className="row g-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  sendInvite.mutate();
                }}
              >
                <div className="col-md-5">
                  <input
                    type="email"
                    className="form-control"
                    placeholder="Invite user email"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    required
                  />
                </div>
                <div className="col-md-4">
                  <select
                    className="form-select"
                    value={inviteRoleId}
                    onChange={(e) => setInviteRoleId(e.target.value)}
                    required
                  >
                    <option value="">Select role...</option>
                    {(rolesQuery.data?.items ?? []).map((r) => (
                      <option key={r.id} value={r.id}>{r.name}</option>
                    ))}
                  </select>
                </div>
                <div className="col-md-3">
                  <button type="submit" className="btn btn-primary w-100" disabled={sendInvite.isPending}>
                    Send Invite
                  </button>
                </div>
              </form>

              {inviteLinkOut && (
                <div className="alert alert-warning py-2 mt-3 mb-0 d-flex flex-wrap align-items-center justify-content-between gap-2 small">
                  <span className="text-break">Invite Link: <code>{inviteLinkOut}</code></span>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-dark py-0"
                    onClick={() => {
                      void navigator.clipboard?.writeText(inviteLinkOut);
                      setNotice('Invite link copied.');
                    }}
                  >
                    Copy Link
                  </button>
                </div>
              )}

              <hr className="my-4" />
              <h2 className="h6 mb-3">Create User Login Directly (No Email Needed)</h2>
              <form
                className="row g-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  createUserDirect.mutate();
                }}
              >
                <div className="col-md-3">
                  <input
                    className="form-control form-control-sm"
                    placeholder="Full Name"
                    value={directUser.fullName}
                    onChange={(e) => setDirectUser((p) => ({ ...p, fullName: e.target.value }))}
                    required
                  />
                </div>
                <div className="col-md-3">
                  <input
                    type="email"
                    className="form-control form-control-sm"
                    placeholder="Email"
                    value={directUser.email}
                    onChange={(e) => setDirectUser((p) => ({ ...p, email: e.target.value }))}
                    required
                  />
                </div>
                <div className="col-md-2">
                  <input
                    type="password"
                    minLength={10}
                    className="form-control form-control-sm"
                    placeholder="Password (10+ chars)"
                    value={directUser.password}
                    onChange={(e) => setDirectUser((p) => ({ ...p, password: e.target.value }))}
                    required
                  />
                </div>
                <div className="col-md-2">
                  <select
                    className="form-select form-select-sm"
                    value={directUser.roleId}
                    onChange={(e) => setDirectUser((p) => ({ ...p, roleId: e.target.value }))}
                    required
                  >
                    <option value="">Role...</option>
                    {(rolesQuery.data?.items ?? []).map((r) => (
                      <option key={r.id} value={r.id}>{r.name}</option>
                    ))}
                  </select>
                </div>
                <div className="col-md-2">
                  <select
                    className="form-select form-select-sm"
                    value={directUser.staffId}
                    onChange={(e) => {
                      const st = (unlinkedStaffQuery.data?.items ?? []).find((x) => x.id === e.target.value);
                      setDirectUser((p) => ({
                        ...p,
                        staffId: e.target.value,
                        fullName: p.fullName || st?.fullName || '',
                        email: p.email || st?.email || '',
                      }));
                    }}
                    aria-label="Link staff record"
                  >
                    <option value="">Link Staff (opt.)</option>
                    {(unlinkedStaffQuery.data?.items ?? [])
                      .filter((st) => !st.userId)
                      .map((st) => (
                        <option key={st.id} value={st.id}>{st.employeeCode} - {st.fullName}</option>
                      ))}
                  </select>
                </div>
                <div className="col-12 mt-2">
                  <button type="submit" className="btn btn-sm btn-outline-primary" disabled={createUserDirect.isPending}>
                    Create Active User
                  </button>
                </div>
              </form>
            </div>
          )}

          <div className="card border-0 shadow-sm p-4">
            <h2 className="h6 mb-3">Active School Users</h2>
            {usersQuery.isLoading ? (
              <LoadingState label="Loading users..." />
            ) : !usersQuery.data?.items.length ? (
              <EmptyState title="No Users" description="No active school members found." />
            ) : (
              <div className="table-responsive">
                <table className="table table-sm align-middle mb-0">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Email</th>
                      <th>Roles</th>
                      <th>Status</th>
                      {hasPermission('users.update') && <th>Action</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {usersQuery.data.items.map((u) => (
                      <tr key={u.membershipId}>
                        <td>{u.user.fullName}</td>
                        <td>{u.user.email}</td>
                        <td>
                          {editingMembershipId === u.membershipId ? (
                            <select
                              className="form-select form-select-sm"
                              value={editRoleId}
                              onChange={(e) => setEditRoleId(e.target.value)}
                            >
                              {(rolesQuery.data?.items ?? []).map((r) => (
                                <option key={r.id} value={r.id}>{r.name}</option>
                              ))}
                            </select>
                          ) : (
                            u.roles.map((r) => r.name).join(', ') || '—'
                          )}
                        </td>
                        <td>
                          {editingMembershipId === u.membershipId ? (
                            <select
                              className="form-select form-select-sm"
                              value={editStatus}
                              onChange={(e) => setEditStatus(e.target.value as 'active' | 'suspended')}
                            >
                              <option value="active">active</option>
                              <option value="suspended">suspended</option>
                            </select>
                          ) : (
                            <span className={`badge ${u.status === 'active' ? 'text-bg-success' : 'text-bg-secondary'}`}>{u.status}</span>
                          )}
                        </td>
                        {hasPermission('users.update') && (
                          <td>
                            {editingMembershipId === u.membershipId ? (
                              <div className="d-flex gap-1">
                                <button
                                  type="button"
                                  className="btn btn-sm btn-primary py-0"
                                  onClick={() =>
                                    updateUserRoles.mutate({
                                      membershipId: u.membershipId,
                                      roleId: editRoleId,
                                      status: editStatus,
                                    })
                                  }
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-outline-secondary py-0"
                                  onClick={() => setEditingMembershipId(null)}
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-secondary py-0"
                                onClick={() => {
                                  setEditingMembershipId(u.membershipId);
                                  setEditRoleId(u.roles[0]?.id ?? rolesQuery.data?.items[0]?.id ?? '');
                                  setEditStatus(u.status === 'suspended' ? 'suspended' : 'active');
                                }}
                              >
                                Edit
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {(usersQuery.data?.pendingInvites.length ?? 0) > 0 && (
              <div className="mt-4">
                <h3 className="h6 mb-2">Pending Invitations</h3>
                <div className="table-responsive">
                  <table className="table table-sm mb-0">
                    <thead>
                      <tr><th>Email</th><th>Role</th><th>Expires</th>{hasPermission('users.update') && <th>Action</th>}</tr>
                    </thead>
                    <tbody>
                      {usersQuery.data!.pendingInvites.map((inv) => {
                        const roleName = (rolesQuery.data?.items ?? []).find((r) => r.id === inv.roleId)?.name ?? inv.roleId;
                        return (
                          <tr key={inv.id}>
                            <td>{inv.email}</td>
                            <td>{roleName}</td>
                            <td className="small text-muted">{new Date(inv.expiresAt).toLocaleDateString()}</td>
                            {hasPermission('users.update') && (
                              <td>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-outline-danger py-0"
                                  onClick={() => revokeInvite.mutate(inv.id)}
                                >
                                  Revoke
                                </button>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'audit' && (
        <div className="card border-0 shadow-sm p-4">
          {auditQuery.isLoading ? (
            <LoadingState label="Loading audit logs..." />
          ) : !auditQuery.data?.items.length ? (
            <EmptyState title="No Audit Entries" description="Sensitive actions will appear here." />
          ) : (
            <div className="table-responsive">
              <table className="table table-sm mb-0">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Action</th>
                    <th>Entity</th>
                    <th>Actor</th>
                  </tr>
                </thead>
                <tbody>
                  {auditQuery.data.items.map((log) => (
                    <tr key={log.id}>
                      <td className="small text-muted">{new Date(log.createdAt).toLocaleString()}</td>
                      <td><code>{log.action}</code></td>
                      <td>{log.entityType}</td>
                      <td>{log.actor?.email ?? 'System'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'billing' && (
        <div className="d-flex flex-column gap-3">
          {billingQuery.isLoading ? (
            <LoadingState label="Loading subscription details..." />
          ) : billingQuery.isError || !billingQuery.data ? (
            <ErrorState message="Could not load subscription details." onRetry={() => void billingQuery.refetch()} />
          ) : (
            <>
              <div className="card border-0 shadow-sm p-4">
                <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
                  <h2 className="h6 mb-0">Current Subscription &amp; Installation ID</h2>
                  <div className="d-flex align-items-center gap-2">
                    <code className="px-2 py-1 rounded border small">{billingQuery.data.installationId}</code>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-secondary py-0"
                      onClick={() => {
                        void navigator.clipboard?.writeText(billingQuery.data.installationId);
                        setNotice('Installation ID copied.');
                      }}
                    >
                      Copy ID
                    </button>
                  </div>
                </div>
                <div className="row g-3 small">
                  <div className="col-md-3">
                    <div className="text-muted">Plan</div>
                    <div className="fw-semibold">{billingQuery.data.subscription?.plan.name ?? billingQuery.data.activeLicense.planCode ?? 'Unassigned'}</div>
                  </div>
                  <div className="col-md-3">
                    <div className="text-muted">Status</div>
                    <div className="fw-semibold text-uppercase">{billingQuery.data.subscription?.status ?? (billingQuery.data.activeLicense.hasActiveLicense ? 'licensed' : 'none')}</div>
                  </div>
                  <div className="col-md-3">
                    <div className="text-muted">Students Used</div>
                    <div className="fw-semibold">
                      {billingQuery.data.usage.students} / {billingQuery.data.subscription?.plan.maxStudents ?? '∞'}
                    </div>
                  </div>
                  <div className="col-md-3">
                    <div className="text-muted">Staff Used / Expiry</div>
                    <div className="fw-semibold">
                      {billingQuery.data.usage.staff} / {billingQuery.data.subscription?.plan.maxStaff ?? '∞'}
                      {(billingQuery.data.subscription?.endsAt ?? billingQuery.data.activeLicense.expiresAt)
                        ? ` · ${new Date((billingQuery.data.subscription?.endsAt ?? billingQuery.data.activeLicense.expiresAt)!).toLocaleDateString()}`
                        : ''}
                    </div>
                  </div>
                </div>
              </div>

              {canManageSchool && (
                <div className="card border-0 shadow-sm p-4">
                  <h2 className="h6 mb-2">Activate License Code</h2>
                <p className="small text-muted mb-3">
                  Received a signed License Code via WhatsApp? Paste it below to unlock your selected plan and modules immediately.
                </p>
                <form
                  className="d-flex flex-column gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!licenseKeyInput.trim()) return;
                    activateLicense.mutate(licenseKeyInput.trim());
                  }}
                >
                  <textarea
                    className="form-control font-monospace small"
                    rows={3}
                    placeholder="Paste License Code here..."
                    value={licenseKeyInput}
                    onChange={(e) => setLicenseKeyInput(e.target.value)}
                    required
                  />
                  <div className="d-flex flex-wrap gap-2 justify-content-between align-items-center">
                    <button type="submit" className="btn btn-sm btn-primary" disabled={activateLicense.isPending || !licenseKeyInput.trim()}>
                      {activateLicense.isPending ? 'Activating...' : 'Activate License Code'}
                    </button>
                    {billingQuery.data.activeLicense.hasActiveLicense && (
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-danger"
                        disabled={deactivateLicense.isPending}
                        onClick={() => {
                          if (window.confirm('Deactivate the current license on this school to transfer it?')) {
                            deactivateLicense.mutate();
                          }
                        }}
                      >
                        Deactivate / Transfer License
                      </button>
                    )}
                  </div>
                </form>
                {deactCodeOut && (
                  <div className="alert alert-warning mt-3 mb-0 small">
                    <div className="fw-semibold mb-1">Deactivation Code (share with support to transfer):</div>
                    <code className="d-block text-break mb-2">{deactCodeOut}</code>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-dark py-0"
                      onClick={() => void navigator.clipboard?.writeText(deactCodeOut)}
                    >
                      Copy Deactivation Code
                    </button>
                  </div>
                )}
                </div>
              )}

              {billingQuery.data.plans.length > 0 && (
                <div className="card border-0 shadow-sm p-4">
                  <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
                    <div>
                      <h2 className="h6 mb-0">Available Plans (WhatsApp License &amp; Online Billing)</h2>
                      <div className="small text-muted">Select billing duration, pay via WhatsApp, and activate with your License Code.</div>
                    </div>
                    <div className="d-flex flex-wrap align-items-center gap-2">
                      <input
                        type="tel"
                        className="form-control form-control-sm"
                        style={{ width: 200, maxWidth: '100%' }}
                        placeholder="WhatsApp # (optional)"
                        value={contactPhone}
                        onChange={(e) => setContactPhone(e.target.value)}
                      />
                      <div className="btn-group btn-group-sm" role="group" aria-label="Billing duration">
                        {([1, 6, 12] as const).map((m) => (
                          <button
                            key={m}
                            type="button"
                            className={`btn ${durationMonths === m ? 'btn-primary' : 'btn-outline-secondary'}`}
                            onClick={() => setDurationMonths(m)}
                          >
                            {m === 1 ? '1 Month' : m === 6 ? '6 Months' : '1 Year'}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {billingQuery.data.whatsappConfig.paymentInstructions && (
                    <div className="alert alert-info py-2 small mb-3">
                      <strong>Payment Instructions:</strong> {billingQuery.data.whatsappConfig.paymentInstructions}
                    </div>
                  )}

                  {waResult && (
                    <div className="alert alert-success small mb-3">
                      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-1">
                        <strong>WhatsApp Order {waResult.request.requestCode} Ready</strong>
                        <div className="d-flex gap-2">
                          {waResult.whatsappUrl && (
                            <a href={waResult.whatsappUrl} target="_blank" rel="noopener noreferrer" className="btn btn-sm btn-success py-0">
                              <i className="bi bi-whatsapp me-1" aria-hidden="true" />
                              Open WhatsApp
                            </a>
                          )}
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-success py-0"
                            onClick={() => void navigator.clipboard?.writeText(waResult.whatsappMessage)}
                          >
                            Copy Message
                          </button>
                        </div>
                      </div>
                      <pre className="mb-0 small" style={{ whiteSpace: 'pre-wrap' }}>{waResult.whatsappMessage}</pre>
                    </div>
                  )}

                  <div className="row g-3">
                    {billingQuery.data.plans.map((p) => {
                      const isCurrent = billingQuery.data.subscription?.plan.id === p.id && billingQuery.data.subscription?.status === 'active';
                      const monthly = Number(p.priceMonthlyInr);
                      const isPaid = monthly > 0;
                      const totalForDuration = Math.round(monthly * durationMonths * 100) / 100;
                      return (
                        <div className="col-md-4" key={p.id}>
                          <div className="border rounded p-3 h-100 d-flex flex-column justify-content-between">
                            <div>
                              <div className="d-flex justify-content-between align-items-center">
                                <div className="fw-semibold">{p.name}</div>
                                <span className="badge text-bg-light">{p.code}</span>
                              </div>
                              <div className="h5 my-1">
                                {isPaid ? (
                                  <>
                                    ₹{totalForDuration.toLocaleString('en-IN')}
                                    <span className="small text-muted"> / {durationMonths} mo</span>
                                  </>
                                ) : (
                                  'Free'
                                )}
                              </div>
                              <div className="small text-muted mb-2">
                                Up to {p.maxStudents} students · {p.maxStaff} staff · {p.enabledModulesJson.length} modules
                              </div>
                            </div>
                            {canManageSchool && (
                              <div className="d-grid gap-2 mt-2">
                                {isPaid && (
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-success"
                                    disabled={requestWhatsapp.isPending}
                                    onClick={() => requestWhatsapp.mutate(p.id)}
                                  >
                                    <i className="bi bi-whatsapp me-1" aria-hidden="true" />
                                    Pay via WhatsApp
                                  </button>
                                )}
                                {(!isPaid || billingQuery.data.razorpayConfigured) && billingQuery.data.appMode === 'saas' && (
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-outline-primary"
                                    disabled={isCurrent || startCheckout.isPending}
                                    onClick={() => startCheckout.mutate(p.id)}
                                  >
                                    {isCurrent ? 'Current Active Plan' : isPaid ? 'Subscribe via Razorpay' : 'Activate Free Plan'}
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {billingQuery.data.requests.length > 0 && (
                <div className="card border-0 shadow-sm p-4">
                  <h2 className="h6 mb-3">Recent WhatsApp Subscription Requests</h2>
                  <div className="table-responsive">
                    <table className="table table-sm mb-0">
                      <thead>
                        <tr>
                          <th>Ref</th>
                          <th>Plan</th>
                          <th>Duration</th>
                          <th>Amount</th>
                          <th>Status</th>
                          <th>Requested</th>
                        </tr>
                      </thead>
                      <tbody>
                        {billingQuery.data.requests.map((r) => (
                          <tr key={r.id}>
                            <td><code>{r.requestCode}</code></td>
                            <td>{r.planCode}</td>
                            <td>{r.durationDays} days</td>
                            <td>₹{r.amountInr}</td>
                            <td><span className="badge text-bg-secondary">{r.status}</span></td>
                            <td className="small text-muted">{new Date(r.createdAt).toLocaleDateString()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
