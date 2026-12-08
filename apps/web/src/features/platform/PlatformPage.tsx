import { Fragment, useState } from 'react';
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
  timezone?: string;
  currency?: string;
  status: string;
  installationId?: string;
  _count: { memberships: number };
  usage?: { students: number; staff: number };
  subscription: {
    planId: string;
    status: 'trial' | 'active' | 'past_due' | 'cancelled';
    endsAt: string | null;
    plan: PlanItem;
  } | null;
}

interface LicenseItem {
  id: string;
  requestCode: string;
  installationId: string;
  planId: string | null;
  planCode: string;
  durationDays: number;
  amountInr: string;
  contactPhone: string | null;
  clientDetails: string | null;
  orderType: string;
  status: string;
  issuedLicenseKey: string | null;
  expiresAt: string | null;
  issuedAt: string | null;
  activatedAt: string | null;
  createdAt: string;
  school: { id: string; name: string; slug: string } | null;
  plan: { id: string; code: string; name: string } | null;
}

interface LicensesResponse {
  items: LicenseItem[];
  stats: { total: number; pendingWhatsapp: number; active: number; transfers: number };
  whatsappConfig: { whatsappNumber: string; paymentInstructions: string };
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

type PlatformTab = 'schools' | 'plans' | 'licenses' | 'audit';
const VALID_PLATFORM_TABS = new Set<PlatformTab>(['schools', 'plans', 'licenses', 'audit']);

export function PlatformPage() {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get('tab');
  const tab: PlatformTab = rawTab && VALID_PLATFORM_TABS.has(rawTab as PlatformTab) ? (rawTab as PlatformTab) : 'schools';
  const setTab = (next: PlatformTab) => setSearchParams(next === 'schools' ? {} : { tab: next });
  const [notice, setNotice] = useState<string | null>(null);
  const [subEditorSchoolId, setSubEditorSchoolId] = useState<string | null>(null);
  const [editSchoolId, setEditSchoolId] = useState<string | null>(null);
  const [editPlanId, setEditPlanId] = useState<string | null>(null);
  const [grantSchoolId, setGrantSchoolId] = useState<string | null>(null);
  const [selectedModules, setSelectedModules] = useState<string[]>([...CONFIGURABLE_MODULE_KEYS]);
  const [issueDuration, setIssueDuration] = useState<'31' | '183' | '365' | 'custom'>('31');
  const [issueInstallId, setIssueInstallId] = useState('');
  const [issuePlanId, setIssuePlanId] = useState('');
  const [issuePlanName, setIssuePlanName] = useState('');
  const [issueCustomDate, setIssueCustomDate] = useState('');
  const [issueClientDetails, setIssueClientDetails] = useState('');
  const [issuedResult, setIssuedResult] = useState<{ licenseKey: string; whatsappReplyUrl: string | null; whatsappMessage: string; expiresAt: string } | null>(null);
  const [transferResult, setTransferResult] = useState<{ licenseKey: string; oldInstallationId: string; newInstallationId: string; expiresAt: string; policy: string } | null>(null);
  const [licenseSearch, setLicenseSearch] = useState('');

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

  const licensesQuery = useQuery({
    queryKey: ['platform', 'licenses'],
    queryFn: () => apiFetch<LicensesResponse>('/api/v1/platform/licenses'),
    enabled: tab === 'licenses',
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

  const updateSchool = useMutation({
    mutationFn: ({ id, ...body }: { id: string; name: string; slug: string; timezone: string; currency: string }) =>
      apiFetch(`/api/v1/platform/schools/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: async () => {
      setEditSchoolId(null);
      setNotice('School details updated.');
      await queryClient.invalidateQueries({ queryKey: ['platform', 'schools'] });
    },
    onError: (e) => setNotice(e instanceof ApiClientError ? e.message : 'School update failed'),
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

  const updatePlan = useMutation({
    mutationFn: ({ id, ...body }: { id: string; name: string; priceMonthlyInr: number; maxStudents: number; maxStaff: number; isActive: boolean }) =>
      apiFetch(`/api/v1/platform/plans/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: async () => {
      setEditPlanId(null);
      setNotice('Subscription plan updated.');
      await queryClient.invalidateQueries({ queryKey: ['platform', 'plans'] });
    },
    onError: (e) => setNotice(e instanceof ApiClientError ? e.message : 'Plan update failed'),
  });

  const saveWhatsappConfig = useMutation({
    mutationFn: (body: { whatsappNumber: string; paymentInstructions: string }) =>
      apiFetch('/api/v1/platform/whatsapp-config', { method: 'PUT', body: JSON.stringify(body) }),
    onSuccess: async () => {
      setNotice('WhatsApp billing configuration saved.');
      await queryClient.invalidateQueries({ queryKey: ['platform', 'licenses'] });
    },
    onError: (e) => setNotice(e instanceof ApiClientError ? e.message : 'Failed to save WhatsApp config'),
  });

  const issueLicense = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch<{ licenseKey: string; whatsappReplyUrl: string | null; whatsappMessage: string; expiresAt: string }>(
        '/api/v1/platform/licenses/issue',
        { method: 'POST', body: JSON.stringify(body) },
      ),
    onSuccess: async (res) => {
      setIssuedResult(res);
      setNotice('Signed license key generated.');
      await queryClient.invalidateQueries({ queryKey: ['platform', 'licenses'] });
    },
    onError: (e) => setNotice(e instanceof ApiClientError ? e.message : 'License generation failed'),
  });

  const transferLicense = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch<{ licenseKey: string; oldInstallationId: string; newInstallationId: string; expiresAt: string; policy: string }>(
        '/api/v1/platform/licenses/transfer',
        { method: 'POST', body: JSON.stringify(body) },
      ),
    onSuccess: async (res) => {
      setTransferResult(res);
      setNotice(`Replacement key issued for ${res.newInstallationId}.`);
      await queryClient.invalidateQueries({ queryKey: ['platform', 'licenses'] });
    },
    onError: (e) => setNotice(e instanceof ApiClientError ? e.message : 'License transfer failed'),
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
            ['licenses', 'Licenses & WhatsApp'],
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
              <div className="col-sm-6 col-md-3"><input name="name" className="form-control form-control-sm" placeholder="School Name" required /></div>
              <div className="col-sm-6 col-md-3"><input name="slug" className="form-control form-control-sm" placeholder="school-slug" required /></div>
              <div className="col-sm-6 col-md-3"><input name="adminName" className="form-control form-control-sm" placeholder="Admin Name" required /></div>
              <div className="col-sm-6 col-md-3"><input name="adminEmail" type="email" className="form-control form-control-sm" placeholder="Admin Email" required /></div>
              <div className="col-sm-6 col-md-3"><input name="adminPassword" type="password" minLength={10} className="form-control form-control-sm" placeholder="Temp Password (10+ chars)" required /></div>
              <div className="col-sm-6 col-md-3">
                <select name="planId" className="form-select form-select-sm" defaultValue="">
                  <option value="">All modules (no plan)</option>
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>{p.name} (₹{p.priceMonthlyInr}/mo)</option>
                  ))}
                </select>
              </div>
              <div className="col-sm-6 col-md-3">
                <input name="trialDays" type="number" min={0} max={365} className="form-control form-control-sm" placeholder="Trial days (opt.)" />
              </div>
              <div className="col-sm-6 col-md-3">
                <button type="submit" className="btn btn-sm btn-primary w-100 text-nowrap" disabled={onboardSchool.isPending}>Onboard School</button>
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
                      <Fragment key={s.id}>
                        <tr>
                          <td>
                            <div className="fw-semibold">{s.name}</div>
                            <code className="small">{s.slug}</code>
                            {s.installationId && (
                              <div className="small text-muted">
                                <code>{s.installationId}</code>
                              </div>
                            )}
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
                                className="btn btn-sm btn-outline-secondary py-0"
                                onClick={() => setEditSchoolId(editSchoolId === s.id ? null : s.id)}
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-warning py-0"
                                onClick={() => setGrantSchoolId(grantSchoolId === s.id ? null : s.id)}
                              >
                                Support
                              </button>
                            </div>
                          </td>
                        </tr>
                        {(editSchoolId === s.id || subEditorSchoolId === s.id || grantSchoolId === s.id) && (
                          <tr>
                            <td colSpan={6} className="bg-body-tertiary">
                              {editSchoolId === s.id && (
                                <form
                                  className="d-flex flex-wrap gap-2 align-items-center py-1"
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    const fd = new FormData(e.currentTarget);
                                    updateSchool.mutate({
                                      id: s.id,
                                      name: String(fd.get('name') ?? ''),
                                      slug: String(fd.get('slug') ?? ''),
                                      timezone: String(fd.get('timezone') ?? 'Asia/Kolkata'),
                                      currency: String(fd.get('currency') ?? 'INR'),
                                    });
                                  }}
                                >
                                  <input name="name" className="form-control form-control-sm w-auto" defaultValue={s.name} required />
                                  <input name="slug" className="form-control form-control-sm w-auto" defaultValue={s.slug} required />
                                  <input name="timezone" className="form-control form-control-sm w-auto" defaultValue={s.timezone ?? 'Asia/Kolkata'} required />
                                  <input name="currency" className="form-control form-control-sm w-auto" style={{ maxWidth: 70 }} maxLength={3} defaultValue={s.currency ?? 'INR'} required />
                                  <button type="submit" className="btn btn-sm btn-primary py-0" disabled={updateSchool.isPending}>Save</button>
                                </form>
                              )}

                              {subEditorSchoolId === s.id && (
                                <form
                                  className="d-flex flex-wrap gap-2 align-items-center py-1"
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
                                  className="d-flex flex-wrap gap-2 align-items-center py-1"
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
                        )}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {activeGrants.length > 0 && (
            <div className="card border-0 shadow-sm p-3">
              <h2 className="h6 mb-2">Active Support Access Grants</h2>
              <div className="table-responsive">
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
              <div className="table-responsive">
                <table className="table table-sm mb-0">
                  <thead>
                    <tr><th>Code</th><th>Name</th><th>Monthly (INR)</th><th>Limits</th><th>Modules</th><th>Status</th><th>Actions</th></tr>
                  </thead>
                  <tbody>
                    {plans.map((p) => (
                      <Fragment key={p.id}>
                        <tr>
                          <td><code>{p.code}</code></td>
                          <td>{p.name}</td>
                          <td>₹{p.priceMonthlyInr}</td>
                          <td className="small">{p.maxStudents} students / {p.maxStaff} staff</td>
                          <td className="small">{p.enabledModulesJson.join(', ')}</td>
                          <td><span className={`badge ${p.isActive ? 'text-bg-success' : 'text-bg-secondary'}`}>{p.isActive ? 'Active' : 'Inactive'}</span></td>
                          <td>
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-primary py-0"
                              onClick={() => setEditPlanId(editPlanId === p.id ? null : p.id)}
                            >
                              Edit
                            </button>
                          </td>
                        </tr>
                        {editPlanId === p.id && (
                          <tr>
                            <td colSpan={7} className="bg-body-tertiary">
                              <form
                                className="d-flex flex-wrap gap-2 align-items-center py-1"
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  const fd = new FormData(e.currentTarget);
                                  updatePlan.mutate({
                                    id: p.id,
                                    name: String(fd.get('name') ?? p.name),
                                    priceMonthlyInr: Number(fd.get('priceMonthlyInr') ?? p.priceMonthlyInr),
                                    maxStudents: Number(fd.get('maxStudents') ?? p.maxStudents),
                                    maxStaff: Number(fd.get('maxStaff') ?? p.maxStaff),
                                    isActive: fd.get('isActive') === 'true',
                                  });
                                }}
                              >
                                <input name="name" className="form-control form-control-sm w-auto" defaultValue={p.name} required />
                                <input name="priceMonthlyInr" type="number" min={0} step="0.01" className="form-control form-control-sm w-auto" style={{ maxWidth: 95 }} defaultValue={p.priceMonthlyInr} required />
                                <input name="maxStudents" type="number" min={1} className="form-control form-control-sm w-auto" style={{ maxWidth: 95 }} defaultValue={p.maxStudents} required />
                                <input name="maxStaff" type="number" min={1} className="form-control form-control-sm w-auto" style={{ maxWidth: 85 }} defaultValue={p.maxStaff} required />
                                <select name="isActive" className="form-select form-select-sm w-auto" defaultValue={String(p.isActive)}>
                                  <option value="true">Active</option>
                                  <option value="false">Inactive</option>
                                </select>
                                <button type="submit" className="btn btn-sm btn-primary py-0" disabled={updatePlan.isPending}>Save</button>
                              </form>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'licenses' && (
        <div className="d-flex flex-column gap-4">
          {licensesQuery.isLoading ? (
            <LoadingState label="Loading license console..." />
          ) : licensesQuery.isError || !licensesQuery.data ? (
            <ErrorState message="Could not load license console." onRetry={() => void licensesQuery.refetch()} />
          ) : (
            <>
              <div className="row g-3">
                <div className="col-sm-6 col-md-3">
                  <div className="stat-card">
                    <span className="stat-icon i-amber"><i className="bi bi-whatsapp" aria-hidden="true" /></span>
                    <div><div className="stat-label">Pending WhatsApp</div><div className="stat-value">{licensesQuery.data.stats.pendingWhatsapp}</div></div>
                  </div>
                </div>
                <div className="col-sm-6 col-md-3">
                  <div className="stat-card">
                    <span className="stat-icon i-green"><i className="bi bi-key" aria-hidden="true" /></span>
                    <div><div className="stat-label">Active Licenses</div><div className="stat-value text-success">{licensesQuery.data.stats.active}</div></div>
                  </div>
                </div>
                <div className="col-sm-6 col-md-3">
                  <div className="stat-card">
                    <span className="stat-icon i-blue"><i className="bi bi-arrow-left-right" aria-hidden="true" /></span>
                    <div><div className="stat-label">Transfers</div><div className="stat-value">{licensesQuery.data.stats.transfers}</div></div>
                  </div>
                </div>
                <div className="col-sm-6 col-md-3">
                  <div className="stat-card">
                    <span className="stat-icon i-primary"><i className="bi bi-collection" aria-hidden="true" /></span>
                    <div><div className="stat-label">Total Records</div><div className="stat-value">{licensesQuery.data.stats.total}</div></div>
                  </div>
                </div>
              </div>

              <form
                className="card border-0 shadow-sm p-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  const fd = new FormData(e.currentTarget);
                  saveWhatsappConfig.mutate({
                    whatsappNumber: String(fd.get('whatsappNumber') ?? ''),
                    paymentInstructions: String(fd.get('paymentInstructions') ?? ''),
                  });
                }}
              >
                <h2 className="h6 mb-2">WhatsApp Billing Configuration</h2>
                <div className="row g-2 align-items-end">
                  <div className="col-md-4">
                    <label className="form-label small mb-1" htmlFor="waNumber">WhatsApp Business Number (with country code)</label>
                    <input
                      id="waNumber"
                      name="whatsappNumber"
                      className="form-control form-control-sm"
                      placeholder="e.g. +919876543210"
                      defaultValue={licensesQuery.data.whatsappConfig.whatsappNumber}
                    />
                  </div>
                  <div className="col-md-6">
                    <label className="form-label small mb-1" htmlFor="waInstructions">Payment Instructions (UPI / Bank details shown to schools)</label>
                    <input
                      id="waInstructions"
                      name="paymentInstructions"
                      className="form-control form-control-sm"
                      placeholder="e.g. Pay via UPI id@bank and send screenshot on WhatsApp."
                      defaultValue={licensesQuery.data.whatsappConfig.paymentInstructions}
                    />
                  </div>
                  <div className="col-md-2">
                    <button type="submit" className="btn btn-sm btn-primary w-100" disabled={saveWhatsappConfig.isPending}>
                      Save WhatsApp
                    </button>
                  </div>
                </div>
              </form>

              {licensesQuery.data.items.some((r) => r.status === 'pending') && (
                <div className="card border-0 shadow-sm p-3">
                  <h2 className="h6 mb-2">Pending WhatsApp Subscription Requests</h2>
                  <div className="table-responsive">
                    <table className="table table-sm align-middle mb-0">
                      <thead>
                        <tr>
                          <th>Ref</th>
                          <th>School</th>
                          <th>Installation ID</th>
                          <th>Plan / Duration</th>
                          <th>Amount</th>
                          <th>Contact</th>
                          <th>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {licensesQuery.data.items
                          .filter((r) => r.status === 'pending')
                          .map((r) => (
                            <tr key={r.id}>
                              <td><code>{r.requestCode}</code></td>
                              <td>{r.school?.name ?? '—'}</td>
                              <td><code className="small">{r.installationId}</code></td>
                              <td>{r.planCode} ({r.durationDays}d)</td>
                              <td>₹{r.amountInr}</td>
                              <td className="small">{r.contactPhone ?? '—'}</td>
                              <td>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-success py-0"
                                  disabled={issueLicense.isPending}
                                  onClick={() =>
                                    issueLicense.mutate({
                                      requestId: r.id,
                                      installationId: r.installationId,
                                      ...(r.planId ? { planId: r.planId } : { planName: r.planCode }),
                                      durationDays: r.durationDays,
                                      ...(r.clientDetails ? { clientDetails: r.clientDetails } : {}),
                                    })
                                  }
                                >
                                  Issue Key
                                </button>
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div className="row g-3">
                <div className="col-lg-6">
                  <form
                    className="card border-0 shadow-sm p-3 h-100"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const customIso = issueDuration === 'custom' && issueCustomDate
                        ? new Date(`${issueCustomDate}T23:59:59.000Z`).toISOString()
                        : undefined;
                      issueLicense.mutate({
                        installationId: issueInstallId.trim(),
                        ...(issuePlanId ? { planId: issuePlanId } : {}),
                        ...(!issuePlanId && issuePlanName.trim() ? { planName: issuePlanName.trim() } : {}),
                        ...(issueDuration !== 'custom' ? { durationDays: Number(issueDuration) } : {}),
                        ...(customIso ? { customExpiry: customIso } : {}),
                        ...(issueClientDetails.trim() ? { clientDetails: issueClientDetails.trim() } : {}),
                      });
                    }}
                  >
                    <h2 className="h6 mb-2">Issue Signed License Key (ECDSA P-256)</h2>
                    <div className="mb-2">
                      <label className="form-label small mb-1" htmlFor="issueInstallId">Installation ID</label>
                      <input
                        id="issueInstallId"
                        className="form-control form-control-sm font-monospace"
                        placeholder="SMS-INST-XXXX-XXXX-XXXX"
                        value={issueInstallId}
                        onChange={(e) => setIssueInstallId(e.target.value)}
                        required
                      />
                    </div>
                    <div className="row g-2 mb-2">
                      <div className="col-md-6">
                        <label className="form-label small mb-1" htmlFor="issuePlanId">Subscription Plan</label>
                        <select
                          id="issuePlanId"
                          className="form-select form-select-sm"
                          value={issuePlanId}
                          onChange={(e) => setIssuePlanId(e.target.value)}
                        >
                          <option value="">Custom Plan Label</option>
                          {plans.map((p) => (
                            <option key={p.id} value={p.id}>{p.name} ({p.code})</option>
                          ))}
                        </select>
                      </div>
                      <div className="col-md-6">
                        <label className="form-label small mb-1" htmlFor="issuePlanName">Custom Plan Name</label>
                        <input
                          id="issuePlanName"
                          className="form-control form-control-sm"
                          placeholder="e.g. PRO"
                          value={issuePlanName}
                          onChange={(e) => setIssuePlanName(e.target.value)}
                          disabled={Boolean(issuePlanId)}
                        />
                      </div>
                    </div>
                    <div className="mb-2">
                      <label className="form-label small mb-1 d-block">Duration</label>
                      <div className="btn-group btn-group-sm w-100" role="group">
                        {(
                          [
                            ['31', '1 Month'],
                            ['183', '6 Months'],
                            ['365', '1 Year'],
                            ['custom', 'Custom'],
                          ] as const
                        ).map(([val, label]) => (
                          <button
                            key={val}
                            type="button"
                            className={`btn ${issueDuration === val ? 'btn-primary' : 'btn-outline-secondary'}`}
                            onClick={() => setIssueDuration(val)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                    {issueDuration === 'custom' && (
                      <div className="mb-2">
                        <input
                          type="date"
                          className="form-control form-control-sm"
                          value={issueCustomDate}
                          onChange={(e) => setIssueCustomDate(e.target.value)}
                          required
                        />
                      </div>
                    )}
                    <div className="mb-3">
                      <input
                        className="form-control form-control-sm"
                        placeholder="Client details / notes (optional)"
                        value={issueClientDetails}
                        onChange={(e) => setIssueClientDetails(e.target.value)}
                      />
                    </div>
                    <button type="submit" className="btn btn-sm btn-primary" disabled={issueLicense.isPending}>
                      Generate License Key
                    </button>

                    {issuedResult && (
                      <div className="alert alert-success mt-3 mb-0 small">
                        <div className="d-flex justify-content-between align-items-center mb-1">
                          <strong>Generated License Key</strong>
                          <div className="d-flex gap-1">
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-dark py-0"
                              onClick={() => void navigator.clipboard?.writeText(issuedResult.licenseKey)}
                            >
                              Copy Key
                            </button>
                            {issuedResult.whatsappReplyUrl && (
                              <a href={issuedResult.whatsappReplyUrl} target="_blank" rel="noopener noreferrer" className="btn btn-sm btn-success py-0">
                                Send on WhatsApp
                              </a>
                            )}
                          </div>
                        </div>
                        <code className="d-block text-break mb-1">{issuedResult.licenseKey}</code>
                        <div className="text-muted">Expires: {new Date(issuedResult.expiresAt).toLocaleDateString()}</div>
                      </div>
                    )}
                  </form>
                </div>

                <div className="col-lg-6">
                  <form
                    className="card border-0 shadow-sm p-3 h-100"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const fd = new FormData(e.currentTarget);
                      transferLicense.mutate({
                        deactivationCode: String(fd.get('deactivationCode') ?? '').trim(),
                        newInstallationId: String(fd.get('newInstallationId') ?? '').trim(),
                        transferPolicy: String(fd.get('transferPolicy') ?? 'keep'),
                      });
                    }}
                  >
                    <h2 className="h6 mb-2">Transfer License to New Installation</h2>
                    <div className="mb-2">
                      <label className="form-label small mb-1" htmlFor="deactCode">Deactivation Code</label>
                      <textarea
                        id="deactCode"
                        name="deactivationCode"
                        rows={3}
                        className="form-control form-control-sm font-monospace"
                        placeholder="SMS-DEACT-... or ARS-DEACT-..."
                        required
                      />
                    </div>
                    <div className="mb-2">
                      <label className="form-label small mb-1" htmlFor="newInstId">New Installation ID</label>
                      <input
                        id="newInstId"
                        name="newInstallationId"
                        className="form-control form-control-sm font-monospace"
                        placeholder="SMS-INST-XXXX-XXXX-XXXX"
                        required
                      />
                    </div>
                    <div className="mb-3">
                      <label className="form-label small mb-1" htmlFor="transferPolicy">Transfer Policy</label>
                      <select id="transferPolicy" name="transferPolicy" className="form-select form-select-sm" defaultValue="keep">
                        <option value="keep">Keep original expiry</option>
                        <option value="reset">Reset (remaining days from today)</option>
                      </select>
                    </div>
                    <button type="submit" className="btn btn-sm btn-primary" disabled={transferLicense.isPending}>
                      Issue Replacement Key
                    </button>

                    {transferResult && (
                      <div className="alert alert-info mt-3 mb-0 small">
                        <div className="d-flex justify-content-between align-items-center mb-1">
                          <strong>Replacement Key ({transferResult.policy})</strong>
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-dark py-0"
                            onClick={() => void navigator.clipboard?.writeText(transferResult.licenseKey)}
                          >
                            Copy Key
                          </button>
                        </div>
                        <code className="d-block text-break mb-1">{transferResult.licenseKey}</code>
                        <div className="text-muted">
                          From {transferResult.oldInstallationId} → {transferResult.newInstallationId} · Expires {new Date(transferResult.expiresAt).toLocaleDateString()}
                        </div>
                      </div>
                    )}
                  </form>
                </div>
              </div>

              <div className="card border-0 shadow-sm p-3">
                <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
                  <h2 className="h6 mb-0">Issued License History</h2>
                  <input
                    className="form-control form-control-sm"
                    style={{ maxWidth: 260 }}
                    placeholder="Search installation ID, ref, plan..."
                    value={licenseSearch}
                    onChange={(e) => setLicenseSearch(e.target.value)}
                  />
                </div>
                <div className="table-responsive">
                  <table className="table table-sm align-middle mb-0">
                    <thead>
                      <tr>
                        <th>Ref</th>
                        <th>Installation ID</th>
                        <th>Plan</th>
                        <th>Type</th>
                        <th>Status</th>
                        <th>Expires</th>
                        <th>Key</th>
                      </tr>
                    </thead>
                    <tbody>
                      {licensesQuery.data.items
                        .filter((r) => {
                          const q = licenseSearch.trim().toLowerCase();
                          if (!q) return true;
                          return (
                            r.installationId.toLowerCase().includes(q) ||
                            r.requestCode.toLowerCase().includes(q) ||
                            r.planCode.toLowerCase().includes(q) ||
                            (r.school?.name ?? '').toLowerCase().includes(q)
                          );
                        })
                        .map((r) => (
                          <tr key={r.id}>
                            <td><code>{r.requestCode}</code></td>
                            <td><code className="small">{r.installationId}</code></td>
                            <td>{r.planCode}</td>
                            <td><span className="badge text-bg-light">{r.orderType}</span></td>
                            <td><span className="badge text-bg-secondary">{r.status}</span></td>
                            <td className="small">{r.expiresAt ? new Date(r.expiresAt).toLocaleDateString() : '—'}</td>
                            <td>
                              {r.issuedLicenseKey ? (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-outline-secondary py-0"
                                  onClick={() => {
                                    void navigator.clipboard?.writeText(r.issuedLicenseKey!);
                                    setNotice(`Copied key for ${r.requestCode}.`);
                                  }}
                                >
                                  Copy
                                </button>
                              ) : '—'}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {tab === 'audit' && (
        <div className="card border-0 shadow-sm p-3">
          {auditLogsQuery.isLoading ? (
            <LoadingState label="Loading platform audit logs..." />
          ) : !(auditLogsQuery.data?.items.length) ? (
            <EmptyState title="No Audit Entries" description="Platform actions will appear here." />
          ) : (
            <div className="table-responsive">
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
            </div>
          )}
        </div>
      )}
    </div>
  );
}
