import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { CONFIGURABLE_MODULE_KEYS } from '@school-erp/contracts';
import { apiFetch, ApiClientError } from '../../api/client';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';

interface PlanItem {
  id: string;
  code: string;
  name: string;
  maxStudents: number;
  maxStaff: number;
  enabledModulesJson: string[];
  priceMonthlyInr: string;
  razorpayPlanId: string | null;
  isActive: boolean;
}

interface SchoolItem {
  id: string;
  name: string;
  slug: string;
  status: string;
  _count: { memberships: number };
  usage?: { students: number; staff: number };
  subscription: {
    planId: string;
    status: 'trial' | 'active' | 'past_due' | 'cancelled';
    endsAt: string | null;
    plan: PlanItem;
  } | null;
}

interface SupportGrantItem {
  id: string;
  schoolId: string;
  platformUserId: string;
  reason: string;
  expiresAt: string;
}

interface PlatformAuditItem {
  id: string;
  actorUserId: string;
  schoolId: string | null;
  action: string;
  metadata: unknown;
  createdAt: string;
}

type PlatformTab = 'schools' | 'plans' | 'audit';
const VALID_PLATFORM_TABS = new Set<PlatformTab>(['schools', 'plans', 'audit']);

export function PlatformPage() {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get('tab');
  const tab: PlatformTab = rawTab && VALID_PLATFORM_TABS.has(rawTab as PlatformTab) ? (rawTab as PlatformTab) : 'schools';
  const setTab = (next: PlatformTab) => setSearchParams(next === 'schools' ? {} : { tab: next });
  const [notice, setNotice] = useState<string | null>(null);
  const [subEditorSchoolId, setSubEditorSchoolId] = useState<string | null>(null);
  const [grantSchoolId, setGrantSchoolId] = useState<string | null>(null);
  const [selectedModules, setSelectedModules] = useState<string[]>([...CONFIGURABLE_MODULE_KEYS]);

  const schoolsQuery = useQuery({
    queryKey: ['platform', 'schools'],
    queryFn: () => apiFetch<{ items: SchoolItem[]; activeGrants: SupportGrantItem[] }>('/api/v1/platform/schools'),
  });

  const plansQuery = useQuery({
    queryKey: ['platform', 'plans'],
    queryFn: () => apiFetch<{ items: PlanItem[] }>('/api/v1/platform/plans'),
  });

  const auditLogsQuery = useQuery({
    queryKey: ['platform', 'audit-logs'],
    queryFn: () => apiFetch<{ items: PlatformAuditItem[] }>('/api/v1/platform/audit-logs'),
    enabled: tab === 'audit',
  });

  const onboardSchool = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch('/api/v1/platform/schools', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: async () => {
      setNotice('School onboarded.');
      await queryClient.invalidateQueries({ queryKey: ['platform', 'schools'] });
    },
    onError: (e) => setNotice(e instanceof ApiClientError ? e.message : 'Onboarding failed'),
  });

  const toggleStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'active' | 'suspended' }) =>
      apiFetch(`/api/v1/platform/schools/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }),
    onSuccess: async () => {
      setNotice('School status updated.');
      await queryClient.invalidateQueries({ queryKey: ['platform', 'schools'] });
    },
    onError: (e) => setNotice(e instanceof ApiClientError ? e.message : 'Status update failed'),
  });

  const updateSubscription = useMutation({
    mutationFn: ({ id, ...body }: { id: string; planId: string; status: string; endsAt: string | null }) =>
      apiFetch(`/api/v1/platform/schools/${id}/subscription`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: async () => {
      setSubEditorSchoolId(null);
      setNotice('School subscription updated.');
      await queryClient.invalidateQueries({ queryKey: ['platform', 'schools'] });
    },
    onError: (e) => setNotice(e instanceof ApiClientError ? e.message : 'Subscription update failed'),
  });

  const createSupportGrant = useMutation({
    mutationFn: ({ id, reason, durationMinutes }: { id: string; reason: string; durationMinutes: number }) =>
      apiFetch(`/api/v1/platform/schools/${id}/support-grant`, {
        method: 'POST',
        body: JSON.stringify({ reason, durationMinutes }),
      }),
    onSuccess: async () => {
      setGrantSchoolId(null);
      setNotice('Support access grant created.');
      await queryClient.invalidateQueries({ queryKey: ['platform', 'schools'] });
    },
    onError: (e) => setNotice(e instanceof ApiClientError ? e.message : 'Support grant failed'),
  });

  const createPlan = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch('/api/v1/platform/plans', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: async () => {
      setNotice('Subscription plan created.');
      await queryClient.invalidateQueries({ queryKey: ['platform', 'plans'] });
    },
    onError: (e) => setNotice(e instanceof ApiClientError ? e.message : 'Plan creation failed'),
  });

  if (schoolsQuery.isLoading) return <LoadingState label="Loading SaaS schools..." />;
  if (schoolsQuery.isError) {
    const err = schoolsQuery.error;
    const message =
      err instanceof ApiClientError && err.status !== 403 && err.status !== 404
        ? `${err.message} (HTTP ${err.status})`
        : 'Platform routes require SaaS Super Admin mode.';
    return <ErrorState message={message} onRetry={() => void schoolsQuery.refetch()} />;
  }

  const plans = plansQuery.data?.items ?? [];
  const schools = schoolsQuery.data?.items ?? [];
  const activeGrants = schoolsQuery.data?.activeGrants ?? [];

  return (
    <div className="d-flex flex-column gap-4">
      <h1 className="h3 mb-0">SaaS Platform Administration</h1>

      {notice && (
        <div className="alert alert-info py-2 mb-0 d-flex justify-content-between align-items-center">
          <span>{notice}</span>
          <button type="button" className="btn-close btn-sm" aria-label="Close" onClick={() => setNotice(null)} />
        </div>
      )}

      <ul className="nav nav-tabs">
        {(
          [
            ['schools', 'Schools'],
            ['plans', 'Subscription Plans'],
            ['audit', 'Platform Audit Logs'],
          ] as Array<[PlatformTab, string]>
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

      {tab === 'schools' && (
        <div className="d-flex flex-column gap-4">
          <form
            className="card border-0 shadow-sm p-3"
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const fd = new FormData(form);
              const rawPlanId = String(fd.get('planId') ?? '');
              const rawTrial = String(fd.get('trialDays') ?? '').trim();
              onboardSchool.mutate(
                {
                  name: String(fd.get('name') ?? ''),
                  slug: String(fd.get('slug') ?? ''),
                  adminName: String(fd.get('adminName') ?? ''),
                  adminEmail: String(fd.get('adminEmail') ?? ''),
                  adminPassword: String(fd.get('adminPassword') ?? ''),
                  ...(rawPlanId ? { planId: rawPlanId } : {}),
                  ...(rawTrial ? { trialDays: Number(rawTrial) } : {}),
                },
                { onSuccess: () => form.reset() },
              );
            }}
          >
            <h2 className="h6 mb-2">Onboard New School</h2>
            <div className="row g-2">
              <div className="col-md-2"><input name="name" className="form-control form-control-sm" placeholder="School Name" required /></div>
              <div className="col-md-2"><input name="slug" className="form-control form-control-sm" placeholder="school-slug" required /></div>
              <div className="col-md-2"><input name="adminName" className="form-control form-control-sm" placeholder="Admin Name" required /></div>
              <div className="col-md-2"><input name="adminEmail" type="email" className="form-control form-control-sm" placeholder="Admin Email" required /></div>
              <div className="col-md-2"><input name="adminPassword" type="password" minLength={10} className="form-control form-control-sm" placeholder="Temp Password" required /></div>
              <div className="col-md-2">
                <select name="planId" className="form-select form-select-sm" defaultValue="">
                  <option value="">All modules (no plan)</option>
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>{p.name} (₹{p.priceMonthlyInr}/mo)</option>
                  ))}
                </select>
              </div>
              <div className="col-md-2">
                <input name="trialDays" type="number" min={0} max={365} className="form-control form-control-sm" placeholder="Trial days (opt.)" />
              </div>
              <div className="col-md-2">
                <button type="submit" className="btn btn-sm btn-primary w-100" disabled={onboardSchool.isPending}>Onboard School</button>
              </div>
            </div>
          </form>

          <div className="card border-0 shadow-sm p-3">
            {!schools.length ? (
              <EmptyState title="No Schools" description="Onboard a school above." />
            ) : (
              <div className="table-responsive">
                <table className="table table-sm align-middle mb-0">
                  <thead>
                    <tr>
                      <th>School</th>
                      <th>Plan</th>
                      <th>Subscription</th>
                      <th>Usage (Students / Staff)</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {schools.map((s) => (
                      <tr key={s.id}>
                        <td>
                          <div className="fw-semibold">{s.name}</div>
                          <code className="small">{s.slug}</code>
                        </td>
                        <td>{s.subscription?.plan.name ?? 'Unassigned'}</td>
                        <td>
                          {s.subscription ? (
                            <span className="small">
                              <span className="badge text-bg-secondary me-1">{s.subscription.status}</span>
                              {s.subscription.endsAt ? new Date(s.subscription.endsAt).toLocaleDateString() : 'No expiry'}
                            </span>
                          ) : '—'}
                        </td>
                        <td className="small">
                          {s.usage?.students ?? 0} / {s.subscription?.plan.maxStudents ?? '∞'} students
                          <br />
                          {s.usage?.staff ?? 0} / {s.subscription?.plan.maxStaff ?? '∞'} staff
                        </td>
                        <td>{s.status}</td>
                        <td>
                          <div className="d-flex flex-wrap gap-1">
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-secondary py-0"
                              onClick={() => toggleStatus.mutate({ id: s.id, status: s.status === 'active' ? 'suspended' : 'active' })}
                            >
                              {s.status === 'active' ? 'Suspend' : 'Activate'}
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-primary py-0"
                              onClick={() => setSubEditorSchoolId(subEditorSchoolId === s.id ? null : s.id)}
                            >
                              Plan
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-warning py-0"
                              onClick={() => setGrantSchoolId(grantSchoolId === s.id ? null : s.id)}
                            >
                              Support
                            </button>
                          </div>

                          {subEditorSchoolId === s.id && (
                            <form
                              className="d-flex flex-wrap gap-1 mt-2"
                              onSubmit={(e) => {
                                e.preventDefault();
                                const fd = new FormData(e.currentTarget);
                                const rawDate = String(fd.get('endsAt') ?? '').trim();
                                updateSubscription.mutate({
                                  id: s.id,
                                  planId: String(fd.get('planId') ?? ''),
                                  status: String(fd.get('status') ?? 'active'),
                                  endsAt: rawDate ? new Date(`${rawDate}T23:59:59.999Z`).toISOString() : null,
                                });
                              }}
                            >
                              <select name="planId" className="form-select form-select-sm w-auto" defaultValue={s.subscription?.planId ?? ''} required>
                                <option value="" disabled>Select plan...</option>
                                {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                              </select>
                              <select name="status" className="form-select form-select-sm w-auto" defaultValue={s.subscription?.status ?? 'active'}>
                                <option value="trial">trial</option>
                                <option value="active">active</option>
                                <option value="past_due">past_due</option>
                                <option value="cancelled">cancelled</option>
                              </select>
                              <input
                                name="endsAt"
                                type="date"
                                className="form-control form-control-sm w-auto"
                                defaultValue={s.subscription?.endsAt ? s.subscription.endsAt.slice(0, 10) : ''}
                              />
                              <button type="submit" className="btn btn-sm btn-primary py-0">Save</button>
                            </form>
                          )}

                          {grantSchoolId === s.id && (
                            <form
                              className="d-flex flex-wrap gap-1 mt-2"
                              onSubmit={(e) => {
                                e.preventDefault();
                                const fd = new FormData(e.currentTarget);
                                createSupportGrant.mutate({
                                  id: s.id,
                                  reason: String(fd.get('reason') ?? ''),
                                  durationMinutes: Number(fd.get('durationMinutes') ?? 60),
                                });
                              }}
                            >
                              <input name="reason" className="form-control form-control-sm w-auto" placeholder="Audit reason (min 5 chars)" minLength={5} required />
                              <input name="durationMinutes" type="number" min={5} max={1440} defaultValue={60} className="form-control form-control-sm w-auto" style={{ maxWidth: 90 }} />
                              <button type="submit" className="btn btn-sm btn-warning py-0">Grant</button>
                            </form>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {activeGrants.length > 0 && (
            <div className="card border-0 shadow-sm p-3">
              <h2 className="h6 mb-2">Active Support Access Grants</h2>
              <table className="table table-sm mb-0">
                <thead><tr><th>School ID</th><th>Reason</th><th>Expires</th></tr></thead>
                <tbody>
                  {activeGrants.map((g) => (
                    <tr key={g.id}>
                      <td><code>{g.schoolId}</code></td>
                      <td>{g.reason}</td>
                      <td className="small">{new Date(g.expiresAt).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'plans' && (
        <div className="d-flex flex-column gap-4">
          <form
            className="card border-0 shadow-sm p-3"
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const fd = new FormData(form);
              const rawRzp = String(fd.get('razorpayPlanId') ?? '').trim();
              createPlan.mutate(
                {
                  code: String(fd.get('code') ?? ''),
                  name: String(fd.get('name') ?? ''),
                  priceMonthlyInr: Number(fd.get('priceMonthlyInr') ?? 0),
                  maxStudents: Number(fd.get('maxStudents') ?? 1000),
                  maxStaff: Number(fd.get('maxStaff') ?? 200),
                  enabledModules: selectedModules,
                  ...(rawRzp ? { razorpayPlanId: rawRzp } : {}),
                },
                { onSuccess: () => form.reset() },
              );
            }}
          >
            <h2 className="h6 mb-2">Create Subscription Plan</h2>
            <div className="row g-2 mb-2">
              <div className="col-md-2"><input name="code" className="form-control form-control-sm" placeholder="Code (e.g. PRO)" required /></div>
              <div className="col-md-2"><input name="name" className="form-control form-control-sm" placeholder="Plan Name" required /></div>
              <div className="col-md-2"><input name="priceMonthlyInr" type="number" min={0} step="0.01" className="form-control form-control-sm" placeholder="INR / month" required /></div>
              <div className="col-md-2"><input name="maxStudents" type="number" min={1} defaultValue={500} className="form-control form-control-sm" placeholder="Max Students" required /></div>
              <div className="col-md-2"><input name="maxStaff" type="number" min={1} defaultValue={100} className="form-control form-control-sm" placeholder="Max Staff" required /></div>
              <div className="col-md-2"><input name="razorpayPlanId" className="form-control form-control-sm" placeholder="Razorpay Plan ID (opt.)" /></div>
            </div>
            <div className="d-flex flex-wrap gap-2 mb-2">
              {CONFIGURABLE_MODULE_KEYS.map((modKey) => (
                <label className="form-check form-check-inline small mb-0" key={modKey}>
                  <input
                    type="checkbox"
                    className="form-check-input"
                    checked={selectedModules.includes(modKey)}
                    onChange={(e) => {
                      setSelectedModules((prev) =>
                        e.target.checked ? [...prev, modKey] : prev.filter((k) => k !== modKey),
                      );
                    }}
                  />
                  <span className="form-check-label">{modKey}</span>
                </label>
              ))}
            </div>
            <div>
              <button type="submit" className="btn btn-sm btn-primary" disabled={createPlan.isPending || selectedModules.length === 0}>
                Create Plan
              </button>
            </div>
          </form>

          <div className="card border-0 shadow-sm p-3">
            {!plans.length ? (
              <EmptyState title="No Plans" description="Create a subscription plan above." />
            ) : (
              <table className="table table-sm mb-0">
                <thead>
                  <tr><th>Code</th><th>Name</th><th>Monthly (INR)</th><th>Limits</th><th>Modules</th><th>Razorpay Plan</th></tr>
                </thead>
                <tbody>
                  {plans.map((p) => (
                    <tr key={p.id}>
                      <td><code>{p.code}</code></td>
                      <td>{p.name}</td>
                      <td>₹{p.priceMonthlyInr}</td>
                      <td className="small">{p.maxStudents} students / {p.maxStaff} staff</td>
                      <td className="small">{p.enabledModulesJson.join(', ')}</td>
                      <td><code>{p.razorpayPlanId ?? 'auto'}</code></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {tab === 'audit' && (
        <div className="card border-0 shadow-sm p-3">
          {auditLogsQuery.isLoading ? (
            <LoadingState label="Loading platform audit logs..." />
          ) : !(auditLogsQuery.data?.items.length) ? (
            <EmptyState title="No Audit Entries" description="Platform actions will appear here." />
          ) : (
            <table className="table table-sm mb-0">
              <thead><tr><th>Time</th><th>Action</th><th>School ID</th><th>Actor</th><th>Metadata</th></tr></thead>
              <tbody>
                {auditLogsQuery.data.items.map((log) => (
                  <tr key={log.id}>
                    <td className="small text-muted">{new Date(log.createdAt).toLocaleString()}</td>
                    <td><code>{log.action}</code></td>
                    <td className="small"><code>{log.schoolId ?? '—'}</code></td>
                    <td className="small"><code>{log.actorUserId}</code></td>
                    <td className="small"><code>{log.metadata ? JSON.stringify(log.metadata) : '—'}</code></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}
