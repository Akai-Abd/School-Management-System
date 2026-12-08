import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch, ApiClientError } from '../../api/client';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import { useAuth } from '../../context/AuthContext';

interface StaffItem {
  id: string;
  employeeCode: string;
  fullName: string;
  email: string | null;
  status: string;
  isTeacher: boolean;
  department: { name: string } | null;
  designation: { name: string } | null;
}

interface SalaryStructureItem {
  id: string;
  staffId: string;
  basicPay: string;
  allowances: string;
  deductions: string;
  staff: { id: string; employeeCode: string; fullName: string };
}

interface PayrollRunItem {
  id: string;
  month: string;
  status: string;
  totalGross: string;
  totalDeductions: string;
  totalNet: string;
  payslips: Array<{
    id: string;
    netPay: string;
    presentDays: number;
    absentDays: number;
    staff: { employeeCode: string; fullName: string };
  }>;
}

export function StaffPage() {
  const { hasPermission, isModuleEnabled } = useAuth();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [payrollMonth, setPayrollMonth] = useState(new Date().toISOString().slice(0, 7));

  const staffQuery = useQuery({
    queryKey: ['staff', search],
    queryFn: () => apiFetch<{ items: StaffItem[]; total: number }>(`/api/v1/staff?search=${encodeURIComponent(search)}`),
  });
  const structuresQuery = useQuery({
    queryKey: ['payroll', 'structures'],
    queryFn: () => apiFetch<{ items: SalaryStructureItem[] }>('/api/v1/payroll/structures'),
  });
  const runsQuery = useQuery({
    queryKey: ['payroll', 'runs'],
    queryFn: () => apiFetch<{ items: PayrollRunItem[] }>('/api/v1/payroll/runs'),
  });
  const accountsQuery = useQuery({
    queryKey: ['accounting', 'accounts'],
    queryFn: () => apiFetch<{ items: Array<{ id: string; code: string; name: string; type: string }> }>('/api/v1/accounting/accounts'),
    enabled: hasPermission('accounting.view') && isModuleEnabled('accounting'),
  });

  const createStaff = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch('/api/v1/staff', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: async () => {
      setNotice('Staff member registered.');
      await queryClient.invalidateQueries({ queryKey: ['staff'] });
    },
    onError: (e) => setNotice(e instanceof ApiClientError ? e.message : 'Failed to create staff'),
  });

  const saveSalary = useMutation({
    mutationFn: ({ staffId, ...body }: { staffId: string; basicPay: number; allowances: number; deductions: number }) =>
      apiFetch(`/api/v1/payroll/structures/${staffId}`, { method: 'PUT', body: JSON.stringify(body) }),
    onSuccess: async () => {
      setNotice('Salary structure saved.');
      await queryClient.invalidateQueries({ queryKey: ['payroll'] });
    },
    onError: (e) => setNotice(e instanceof ApiClientError ? e.message : 'Failed to save salary structure'),
  });

  const generateRun = useMutation({
    mutationFn: (month: string) =>
      apiFetch('/api/v1/payroll/runs', { method: 'POST', body: JSON.stringify({ month }) }),
    onSuccess: async () => {
      setNotice('Payroll run generated.');
      await queryClient.invalidateQueries({ queryKey: ['payroll'] });
    },
    onError: (e) => setNotice(e instanceof ApiClientError ? e.message : 'Failed to generate payroll'),
  });

  const postRun = useMutation({
    mutationFn: ({ runId, expenseAccountId, payableAccountId }: { runId: string; expenseAccountId: string; payableAccountId: string }) =>
      apiFetch(`/api/v1/payroll/runs/${runId}/post`, {
        method: 'POST',
        body: JSON.stringify({ expenseAccountId, payableAccountId }),
      }),
    onSuccess: async () => {
      setNotice('Payroll posted to accounting.');
      await queryClient.invalidateQueries({ queryKey: ['payroll'] });
    },
    onError: (e) => setNotice(e instanceof ApiClientError ? e.message : 'Failed to post payroll'),
  });

  if (staffQuery.isLoading) return <LoadingState label="Loading staff directory..." />;
  if (staffQuery.isError) return <ErrorState message="Could not load staff." onRetry={() => void staffQuery.refetch()} />;

  const items = staffQuery.data?.items ?? [];

  return (
    <div className="d-flex flex-column gap-4">
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2">
        <h1 className="h3 mb-0">Staff & Teachers</h1>
        <input
          className="form-control form-control-sm"
          style={{ maxWidth: 260 }}
          placeholder="Search name or code..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {notice && <div className="alert alert-info py-2 mb-0">{notice}</div>}

      {hasPermission('staff.create') && (
        <form
          className="card border-0 shadow-sm p-3"
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            createStaff.mutate({
              fullName: String(fd.get('fullName') ?? ''),
              email: String(fd.get('email') ?? '') || undefined,
              joiningDate: String(fd.get('joiningDate') ?? ''),
              isTeacher: fd.get('isTeacher') === 'on',
              qualifications: String(fd.get('qualifications') ?? '') || undefined,
            });
            e.currentTarget.reset();
          }}
        >
          <h2 className="h6 mb-3">Register Employee</h2>
          <div className="row g-2 align-items-center">
            <div className="col-md-3"><input name="fullName" className="form-control form-control-sm" placeholder="Full Name" required /></div>
            <div className="col-md-3"><input name="email" type="email" className="form-control form-control-sm" placeholder="Email (optional)" /></div>
            <div className="col-md-2"><input name="joiningDate" type="date" className="form-control form-control-sm" required /></div>
            <div className="col-md-2"><input name="qualifications" className="form-control form-control-sm" placeholder="Qualifications" /></div>
            <div className="col-md-2 d-flex gap-2 align-items-center">
              <label className="form-check-label small text-nowrap">
                <input type="checkbox" name="isTeacher" className="form-check-input me-1" /> Teacher
              </label>
              <button type="submit" className="btn btn-sm btn-primary ms-auto" disabled={createStaff.isPending}>Add</button>
            </div>
          </div>
        </form>
      )}

      <div className="card border-0 shadow-sm p-3">
        {items.length === 0 ? (
          <EmptyState title="No Staff Members" description="Register employees or teachers above." />
        ) : (
          <div className="table-responsive">
            <table className="table table-sm mb-0">
              <thead>
                <tr><th>Code</th><th>Name</th><th>Email</th><th>Role</th><th>Status</th></tr>
              </thead>
              <tbody>
                {items.map((s) => (
                  <tr key={s.id}>
                    <td><code>{s.employeeCode}</code></td>
                    <td>{s.fullName}</td>
                    <td>{s.email ?? '—'}</td>
                    <td>{s.isTeacher ? 'Teacher' : 'Staff'}</td>
                    <td><span className={`badge ${s.status === 'active' ? 'text-bg-success' : 'text-bg-secondary'}`}>{s.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card border-0 shadow-sm p-3">
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
          <h2 className="h5 mb-0">Payroll &amp; Salary Structures</h2>
          {(hasPermission('staff.update') || hasPermission('staff.manage')) && (
            <div className="d-flex gap-2 align-items-center">
              <input
                type="month"
                className="form-control form-control-sm"
                value={payrollMonth}
                onChange={(e) => setPayrollMonth(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-sm btn-primary text-nowrap"
                disabled={generateRun.isPending}
                onClick={() => generateRun.mutate(payrollMonth)}
              >
                Generate Payroll Run
              </button>
            </div>
          )}
        </div>

        {(hasPermission('staff.update') || hasPermission('staff.manage')) && (
          <form
            className="row g-2 align-items-center mb-3"
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              saveSalary.mutate({
                staffId: String(fd.get('staffId') ?? ''),
                basicPay: Number(fd.get('basicPay') ?? 0),
                allowances: Number(fd.get('allowances') ?? 0),
                deductions: Number(fd.get('deductions') ?? 0),
              });
              e.currentTarget.reset();
            }}
          >
            <div className="col-md-4">
              <select name="staffId" className="form-select form-select-sm" required>
                <option value="">Select staff for salary...</option>
                {items.map((s) => <option key={s.id} value={s.id}>{s.employeeCode} - {s.fullName}</option>)}
              </select>
            </div>
            <div className="col-md-2"><input name="basicPay" type="number" step="0.01" min="0" className="form-control form-control-sm" placeholder="Basic Pay" required /></div>
            <div className="col-md-2"><input name="allowances" type="number" step="0.01" min="0" defaultValue="0" className="form-control form-control-sm" placeholder="Allowances" /></div>
            <div className="col-md-2"><input name="deductions" type="number" step="0.01" min="0" defaultValue="0" className="form-control form-control-sm" placeholder="Deductions" /></div>
            <div className="col-md-2"><button type="submit" className="btn btn-sm btn-outline-primary w-100">Save Salary</button></div>
          </form>
        )}

        {(structuresQuery.data?.items.length ?? 0) > 0 && (
          <div className="table-responsive mb-3">
            <table className="table table-sm mb-0">
              <thead><tr><th>Staff</th><th>Basic</th><th>Allowances</th><th>Deductions</th></tr></thead>
              <tbody>
                {structuresQuery.data!.items.map((st) => (
                  <tr key={st.id}>
                    <td>{st.staff.employeeCode} - {st.staff.fullName}</td>
                    <td>{st.basicPay}</td>
                    <td>{st.allowances}</td>
                    <td>{st.deductions}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {(runsQuery.data?.items.length ?? 0) > 0 && (
          <div className="d-flex flex-column gap-3">
            {runsQuery.data!.items.map((run) => {
              const expenseAccounts = (accountsQuery.data?.items ?? []).filter((a) => a.type === 'expense');
              const payableAccounts = (accountsQuery.data?.items ?? []).filter((a) => a.type === 'liability' || a.type === 'asset');
              return (
                <div key={run.id} className="border rounded p-2">
                  <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
                    <div>
                      <strong>{run.month}</strong> · Net: {run.totalNet} ·{' '}
                      <span className={`badge ${run.status === 'posted' ? 'text-bg-success' : 'text-bg-warning'}`}>{run.status}</span>
                    </div>
                    {hasPermission('accounting.create') && run.status === 'draft' && expenseAccounts.length > 0 && payableAccounts.length > 0 && (
                      <form
                        className="d-flex gap-2 align-items-center"
                        onSubmit={(e) => {
                          e.preventDefault();
                          const fd = new FormData(e.currentTarget);
                          postRun.mutate({
                            runId: run.id,
                            expenseAccountId: String(fd.get('expenseAccountId') ?? ''),
                            payableAccountId: String(fd.get('payableAccountId') ?? ''),
                          });
                        }}
                      >
                        <select name="expenseAccountId" className="form-select form-select-sm" required>
                          {expenseAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
                        </select>
                        <select name="payableAccountId" className="form-select form-select-sm" required>
                          {payableAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
                        </select>
                        <button type="submit" className="btn btn-sm btn-success text-nowrap">Post to Accounting</button>
                      </form>
                    )}
                  </div>
                  <div className="table-responsive">
                    <table className="table table-sm mb-0">
                      <thead><tr><th>Staff</th><th>Present/Absent</th><th>Net Pay</th><th>Payslip</th></tr></thead>
                      <tbody>
                        {run.payslips.map((slip) => (
                          <tr key={slip.id}>
                            <td>{slip.staff.employeeCode} - {slip.staff.fullName}</td>
                            <td>{slip.presentDays} / {slip.absentDays}</td>
                            <td>{slip.netPay}</td>
                            <td>
                              <a href={`/api/v1/payroll/payslips/${slip.id}.pdf`} target="_blank" rel="noreferrer">
                                PDF
                              </a>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
