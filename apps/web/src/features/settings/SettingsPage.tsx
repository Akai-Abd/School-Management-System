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

  const settingsQuery = useQuery({
    queryKey: ['settings'],
    queryFn: () => apiFetch<SettingsResponse>('/api/v1/settings'),
    enabled: tab !== 'billing',
  });

  const rolesQuery = useQuery({
    queryKey: ['roles'],
    queryFn: () => apiFetch<{ items: RoleItem[] }>('/api/v1/roles'),
    enabled: tab === 'roles' || tab === 'users',
  });

  const usersQuery = useQuery({
    queryKey: ['users'],
    queryFn: () => apiFetch<UsersResponse>('/api/v1/users'),
    enabled: tab === 'users' && hasPermission('users.view'),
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
  });

  const sendInvite = useMutation({
    mutationFn: () =>
      apiFetch<{ email: string; devInviteToken?: string }>('/api/v1/users/invite', {
        method: 'POST',
        body: JSON.stringify({ email: inviteEmail, roleId: inviteRoleId }),
      }),
    onSuccess: async (res) => {
      setInviteEmail('');
      setNotice(
        res.devInviteToken
          ? `Invitation created for ${res.email}. Dev token: ${res.devInviteToken}`
          : `Invitation sent to ${res.email}.`,
      );
      await queryClient.invalidateQueries({ queryKey: ['users'] });
    },
    onError: (err) => setNotice(err instanceof ApiClientError ? err.message : 'Failed to invite user'),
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
      <div className="d-flex justify-content-between align-items-center mb-3">
        <h1 className="h3 mb-0">School Settings & Administration</h1>
        {school && (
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
          <div className="mt-4">
            <button type="submit" className="btn btn-primary" disabled={updateSettings.isPending}>
              {updateSettings.isPending ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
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
      )}

      {tab === 'roles' && (
        <div className="card border-0 shadow-sm p-4">
          {rolesQuery.isLoading ? (
            <LoadingState label="Loading roles..." />
          ) : (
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
                    <td>{r.isSystem ? 'System' : 'Custom'}</td>
                    <td>{r.permissionCodes.length}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'users' && (
        <div className="card border-0 shadow-sm p-4">
          {hasPermission('users.create') && (
            <form
              className="row g-2 mb-4"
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
          )}
          {usersQuery.isLoading ? (
            <LoadingState label="Loading users..." />
          ) : !usersQuery.data?.items.length ? (
            <EmptyState title="No Users" description="No active school members found." />
          ) : (
            <table className="table table-sm mb-0">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Roles</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {usersQuery.data.items.map((u) => (
                  <tr key={u.membershipId}>
                    <td>{u.user.fullName}</td>
                    <td>{u.user.email}</td>
                    <td>{u.roles.map((r) => r.name).join(', ') || '—'}</td>
                    <td>{u.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'audit' && (
        <div className="card border-0 shadow-sm p-4">
          {auditQuery.isLoading ? (
            <LoadingState label="Loading audit logs..." />
          ) : !auditQuery.data?.items.length ? (
            <EmptyState title="No Audit Entries" description="Sensitive actions will appear here." />
          ) : (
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
                <h2 className="h6 mb-3">Current Subscription</h2>
                <div className="row g-3 small">
                  <div className="col-md-3">
                    <div className="text-muted">Plan</div>
                    <div className="fw-semibold">{billingQuery.data.subscription?.plan.name ?? 'Unassigned'}</div>
                  </div>
                  <div className="col-md-3">
                    <div className="text-muted">Status</div>
                    <div className="fw-semibold text-uppercase">{billingQuery.data.subscription?.status ?? 'none'}</div>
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
                      {billingQuery.data.subscription?.endsAt
                        ? ` · ${new Date(billingQuery.data.subscription.endsAt).toLocaleDateString()}`
                        : ''}
                    </div>
                  </div>
                </div>
              </div>

              {billingQuery.data.appMode === 'saas' && (
                <div className="card border-0 shadow-sm p-4">
                  <h2 className="h6 mb-3">Available Plans (INR / Month)</h2>
                  {!billingQuery.data.razorpayConfigured && (
                    <div className="alert alert-warning py-2 small">
                      Paid plan checkout requires Razorpay keys on the server; contact your platform administrator or configure Razorpay keys.
                    </div>
                  )}
                  <div className="row g-3">
                    {billingQuery.data.plans.map((p) => {
                      const isCurrent = billingQuery.data.subscription?.plan.id === p.id && billingQuery.data.subscription?.status === 'active';
                      const isPaid = Number(p.priceMonthlyInr) > 0;
                      return (
                        <div className="col-md-4" key={p.id}>
                          <div className="border rounded p-3 h-100 d-flex flex-column justify-content-between">
                            <div>
                              <div className="fw-semibold">{p.name}</div>
                              <div className="h5 my-1">₹{p.priceMonthlyInr}<span className="small text-muted">/mo</span></div>
                              <div className="small text-muted mb-2">
                                Up to {p.maxStudents} students · {p.maxStaff} staff
                              </div>
                            </div>
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              disabled={isCurrent || startCheckout.isPending || (isPaid && !billingQuery.data.razorpayConfigured)}
                              onClick={() => startCheckout.mutate(p.id)}
                            >
                              {isCurrent ? 'Current Active Plan' : isPaid ? 'Subscribe via Razorpay' : 'Activate Free Plan'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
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
