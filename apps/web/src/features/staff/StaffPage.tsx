import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { apiFetch, ApiClientError } from '../../api/client';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import { useAuth } from '../../context/AuthContext';

interface StaffItem {
  id: string;
  employeeCode: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  status: 'active' | 'on_leave' | 'suspended' | 'resigned';
  isTeacher: boolean;
  userId: string | null;
  departmentId: string | null;
  designationId: string | null;
  department: { id: string; name: string } | null;
  designation: { id: string; name: string } | null;
  teacherProfile: {
    qualifications: string | null;
    experienceYears: number;
    specialization: string | null;
  } | null;
}

interface CatalogResponse {
  departments: Array<{ id: string; name: string }>;
  designations: Array<{ id: string; name: string }>;
}

interface AssignmentsResponse {
  classTeachers: Array<{
    id: string;
    isPrimary: boolean;
    academicYear: { id: string; name: string };
    section: { id: string; name: string; schoolClass: { id: string; name: string } };
    staff: { id: string; fullName: string; employeeCode: string };
  }>;
  teacherAssignments: Array<{
    id: string;
    academicYear: { id: string; name: string };
    section: { id: string; name: string; schoolClass: { id: string; name: string } };
    subject: { id: string; name: string; code: string };
    staff: { id: string; fullName: string; employeeCode: string };
  }>;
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
  const [isNewTeacher, setIsNewTeacher] = useState(false);
  const [editingStaffId, setEditingStaffId] = useState<string | null>(null);
  const [editIsTeacher, setEditIsTeacher] = useState(false);
  const [deptName, setDeptName] = useState('');
  const [desigName, setDesigName] = useState('');
  const [payrollMonth, setPayrollMonth] = useState(new Date().toISOString().slice(0, 7));

  const canCreate = hasPermission('staff.create');
  const canUpdate = hasPermission('staff.update');
  const canViewAcademic = hasPermission('academic.view') && isModuleEnabled('academic');

  const staffQuery = useQuery({
    queryKey: ['staff', search],
    queryFn: () => apiFetch<{ items: StaffItem[]; total: number }>(`/api/v1/staff?limit=200&search=${encodeURIComponent(search)}`),
  });
  const catalogsQuery = useQuery({
    queryKey: ['staff', 'catalogs'],
    queryFn: () => apiFetch<CatalogResponse>('/api/v1/staff/catalogs'),
  });
  const assignmentsQuery = useQuery({
    queryKey: ['staff', 'assignments'],
    queryFn: () => apiFetch<AssignmentsResponse>('/api/v1/staff/assignments'),
    enabled: canViewAcademic,
  });
  const yearsQuery = useQuery({
    queryKey: ['academic', 'years'],
    queryFn: () => apiFetch<{ items: Array<{ id: string; name: string; isCurrent: boolean }> }>('/api/v1/academic/years'),
    enabled: canViewAcademic,
  });
  const classesQuery = useQuery({
    queryKey: ['academic', 'classes'],
    queryFn: () => apiFetch<{ items: Array<{ id: string; name: string; sections: Array<{ id: string; name: string }> }> }>('/api/v1/academic/classes'),
    enabled: canViewAcademic,
  });
  const subjectsQuery = useQuery({
    queryKey: ['academic', 'subjects'],
    queryFn: () => apiFetch<{ items: Array<{ id: string; name: string; code: string }> }>('/api/v1/academic/subjects'),
    enabled: canViewAcademic,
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

  const invalidateStaff = () => queryClient.invalidateQueries({ queryKey: ['staff'] });
  const onErr = (fallback: string) => (e: unknown) =>
    setNotice(e instanceof ApiClientError ? e.message : fallback);

  const createStaff = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch('/api/v1/staff', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: async () => {
      setNotice('Staff member registered.');
      setIsNewTeacher(false);
      await invalidateStaff();
    },
    onError: onErr('Failed to create staff'),
  });

  const updateStaff = useMutation({
    mutationFn: ({ id, ...body }: Record<string, unknown> & { id: string }) =>
      apiFetch(`/api/v1/staff/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: async () => {
      setEditingStaffId(null);
      setNotice('Staff profile updated.');
      await invalidateStaff();
    },
    onError: onErr('Failed to update staff'),
  });

  const updateStaffStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: StaffItem['status'] }) =>
      apiFetch(`/api/v1/staff/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status, effectiveDate: new Date().toISOString().slice(0, 10) }),
      }),
    onSuccess: async () => {
      setNotice('Staff status updated.');
      await invalidateStaff();
    },
    onError: onErr('Failed to update status'),
  });

  const addDepartment = useMutation({
    mutationFn: (name: string) => apiFetch('/api/v1/staff/departments', { method: 'POST', body: JSON.stringify({ name }) }),
    onSuccess: async () => { setDeptName(''); setNotice('Department added.'); await invalidateStaff(); },
    onError: onErr('Failed to add department'),
  });

  const addDesignation = useMutation({
    mutationFn: (name: string) => apiFetch('/api/v1/staff/designations', { method: 'POST', body: JSON.stringify({ name }) }),
    onSuccess: async () => { setDesigName(''); setNotice('Designation added.'); await invalidateStaff(); },
    onError: onErr('Failed to add designation'),
  });

  const deleteDepartment = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/v1/staff/departments/${id}`, { method: 'DELETE' }),
    onSuccess: async () => { setNotice('Department removed.'); await invalidateStaff(); },
    onError: onErr('Failed to remove department'),
  });

  const deleteDesignation = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/v1/staff/designations/${id}`, { method: 'DELETE' }),
    onSuccess: async () => { setNotice('Designation removed.'); await invalidateStaff(); },
    onError: onErr('Failed to remove designation'),
  });

  const assignClassTeacher = useMutation({
    mutationFn: (body: { academicYearId: string; sectionId: string; staffId: string }) =>
      apiFetch('/api/v1/staff/class-teachers', { method: 'POST', body: JSON.stringify({ ...body, isPrimary: true }) }),
    onSuccess: async () => { setNotice('Class teacher assigned.'); await invalidateStaff(); },
    onError: onErr('Failed to assign class teacher'),
  });

  const removeClassTeacher = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/v1/staff/class-teachers/${id}`, { method: 'DELETE' }),
    onSuccess: async () => { setNotice('Class teacher removed.'); await invalidateStaff(); },
    onError: onErr('Failed to remove class teacher'),
  });

  const assignSubjectTeacher = useMutation({
    mutationFn: (body: { academicYearId: string; sectionId: string; subjectId: string; staffId: string }) =>
      apiFetch('/api/v1/staff/teacher-assignments', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: async () => { setNotice('Subject teacher assigned.'); await invalidateStaff(); },
    onError: onErr('Failed to assign subject teacher'),
  });

  const removeSubjectTeacher = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/v1/staff/teacher-assignments/${id}`, { method: 'DELETE' }),
    onSuccess: async () => { setNotice('Subject teacher removed.'); await invalidateStaff(); },
    onError: onErr('Failed to remove subject teacher'),
  });

  const saveSalary = useMutation({
    mutationFn: ({ staffId, ...body }: { staffId: string; basicPay: number; allowances: number; deductions: number }) =>
      apiFetch(`/api/v1/payroll/structures/${staffId}`, { method: 'PUT', body: JSON.stringify(body) }),
    onSuccess: async () => {
      setNotice('Salary structure saved.');
      await queryClient.invalidateQueries({ queryKey: ['payroll'] });
    },
    onError: onErr('Failed to save salary structure'),
  });

  const generateRun = useMutation({
    mutationFn: (month: string) =>
      apiFetch('/api/v1/payroll/runs', { method: 'POST', body: JSON.stringify({ month }) }),
    onSuccess: async () => {
      setNotice('Payroll run generated.');
      await queryClient.invalidateQueries({ queryKey: ['payroll'] });
    },
    onError: onErr('Failed to generate payroll'),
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
    onError: onErr('Failed to post payroll'),
  });

  if (staffQuery.isLoading) return <LoadingState label="Loading staff directory..." />;
  if (staffQuery.isError) return <ErrorState message="Could not load staff." onRetry={() => void staffQuery.refetch()} />;

  const items = staffQuery.data?.items ?? [];
  const departments = catalogsQuery.data?.departments ?? [];
  const designations = catalogsQuery.data?.designations ?? [];
  const teachers = items.filter((s) => s.isTeacher && s.status === 'active');
  const years = yearsQuery.data?.items ?? [];
  const sections = (classesQuery.data?.items ?? []).flatMap((c) =>
    c.sections.map((sec) => ({ id: sec.id, label: `${c.name} - ${sec.name}` })),
  );
  const subjects = subjectsQuery.data?.items ?? [];

  return (
    <div className="d-flex flex-column gap-4">
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2">
        <h1 className="h3 mb-0">Staff &amp; Teachers</h1>
        <input
          className="form-control form-control-sm"
          style={{ maxWidth: 260 }}
          placeholder="Search name or code..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {notice && (
        <div className="alert alert-info py-2 mb-0 d-flex justify-content-between align-items-center">
          <span>{notice}</span>
          <button type="button" className="btn-close btn-sm" aria-label="Close" onClick={() => setNotice(null)} />
        </div>
      )}

      {canCreate && (
        <div className="card border-0 shadow-sm p-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              const departmentId = String(fd.get('departmentId') ?? '').trim();
              const designationId = String(fd.get('designationId') ?? '').trim();
              const phone = String(fd.get('phone') ?? '').trim();
              const email = String(fd.get('email') ?? '').trim();
              const qualifications = String(fd.get('qualifications') ?? '').trim();
              const specialization = String(fd.get('specialization') ?? '').trim();
              createStaff.mutate({
                fullName: String(fd.get('fullName') ?? ''),
                ...(email ? { email } : {}),
                ...(phone ? { phone } : {}),
                ...(departmentId ? { departmentId } : {}),
                ...(designationId ? { designationId } : {}),
                joiningDate: String(fd.get('joiningDate') ?? ''),
                isTeacher: isNewTeacher,
                ...(isNewTeacher && qualifications ? { qualifications } : {}),
                ...(isNewTeacher && specialization ? { specialization } : {}),
                ...(isNewTeacher ? { experienceYears: Number(fd.get('experienceYears') ?? 0) } : {}),
              });
              e.currentTarget.reset();
            }}
          >
            <div className="d-flex justify-content-between align-items-center mb-3">
              <h2 className="h6 mb-0">Register Employee / Teacher</h2>
              <label className="form-check-label small fw-semibold">
                <input
                  type="checkbox"
                  name="isTeacher"
                  className="form-check-input me-1"
                  checked={isNewTeacher}
                  onChange={(e) => setIsNewTeacher(e.target.checked)}
                />{' '}
                Teaching Staff (Teacher)
              </label>
            </div>
            <div className="row g-2 align-items-center">
              <div className="col-md-3"><input name="fullName" className="form-control form-control-sm" placeholder="Full Name" required /></div>
              <div className="col-md-3"><input name="email" type="email" className="form-control form-control-sm" placeholder="Email (for login link)" /></div>
              <div className="col-md-2"><input name="phone" className="form-control form-control-sm" placeholder="Phone (optional)" /></div>
              <div className="col-md-2"><input name="joiningDate" type="date" className="form-control form-control-sm" title="Joining Date" required /></div>
              <div className="col-md-2">
                <select name="departmentId" className="form-select form-select-sm" defaultValue="">
                  <option value="">Department (opt.)</option>
                  {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </div>
              <div className="col-md-3">
                <select name="designationId" className="form-select form-select-sm" defaultValue="">
                  <option value="">Designation (opt., e.g. Driver)</option>
                  {designations.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </div>
              {isNewTeacher && (
                <>
                  <div className="col-md-3"><input name="specialization" className="form-control form-control-sm" placeholder="Subject / Specialization" /></div>
                  <div className="col-md-3"><input name="qualifications" className="form-control form-control-sm" placeholder="Qualifications (e.g. M.Sc., B.Ed.)" /></div>
                  <div className="col-md-2"><input name="experienceYears" type="number" min={0} max={60} defaultValue={0} className="form-control form-control-sm" placeholder="Exp (yrs)" /></div>
                </>
              )}
              <div className="col-md-1 ms-auto">
                <button type="submit" className="btn btn-sm btn-primary w-100" disabled={createStaff.isPending}>Add</button>
              </div>
            </div>
          </form>

          <div className="row g-2 mt-3 pt-2 border-top">
            {[
              {
                key: 'dept',
                placeholder: 'New department (e.g. Transport, Science)',
                value: deptName,
                onChange: setDeptName,
                addLabel: '+ Dept',
                isAdding: addDepartment.isPending,
                onAdd: () => addDepartment.mutate(deptName.trim()),
                items: departments,
                kindLabel: 'department',
                isDeleting: deleteDepartment.isPending,
                onDelete: (id: string) => deleteDepartment.mutate(id),
              },
              {
                key: 'desig',
                placeholder: 'New designation (e.g. Driver, Senior Teacher)',
                value: desigName,
                onChange: setDesigName,
                addLabel: '+ Desig',
                isAdding: addDesignation.isPending,
                onAdd: () => addDesignation.mutate(desigName.trim()),
                items: designations,
                kindLabel: 'designation',
                isDeleting: deleteDesignation.isPending,
                onDelete: (id: string) => deleteDesignation.mutate(id),
              },
            ].map((catalog) => (
              <div key={catalog.key} className="col-md-6 d-flex flex-column gap-2">
                <div className="d-flex gap-2">
                  <input
                    className="form-control form-control-sm"
                    placeholder={catalog.placeholder}
                    value={catalog.value}
                    onChange={(e) => catalog.onChange(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary text-nowrap"
                    disabled={catalog.value.trim().length < 2 || catalog.isAdding}
                    onClick={catalog.onAdd}
                  >
                    {catalog.addLabel}
                  </button>
                </div>
                {catalog.items.length > 0 && (
                  <div className="d-flex flex-wrap gap-1">
                    {catalog.items.map((item) => (
                      <span key={item.id} className="badge text-bg-light border d-inline-flex align-items-center gap-1 py-1 px-2 fw-normal">
                        <span>{item.name}</span>
                        <button
                          type="button"
                          className="btn-close"
                          style={{ fontSize: '0.55rem' }}
                          aria-label={`Delete ${catalog.kindLabel} ${item.name}`}
                          disabled={catalog.isDeleting}
                          onClick={() => catalog.onDelete(item.id)}
                        />
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="card border-0 shadow-sm p-3">
        {items.length === 0 ? (
          <EmptyState title="No Staff Members" description="Register employees or teachers above." />
        ) : (
          <div className="table-responsive">
            <table className="table table-sm align-middle mb-0">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Name</th>
                  <th>Contact</th>
                  <th>Role / Dept</th>
                  <th>Login</th>
                  <th>Status</th>
                  {canUpdate && <th>Actions</th>}
                </tr>
              </thead>
              <tbody>
                {items.map((s) => (
                  <>
                    <tr key={s.id}>
                      <td><code>{s.employeeCode}</code></td>
                      <td>
                        <div className="fw-medium">{s.fullName}</div>
                        {s.isTeacher && s.teacherProfile && (
                          <div className="small text-muted">
                            {[s.teacherProfile.specialization, s.teacherProfile.qualifications, s.teacherProfile.experienceYears ? `${s.teacherProfile.experienceYears}y exp` : null]
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        )}
                      </td>
                      <td className="small">
                        <div>{s.email ?? '—'}</div>
                        <div className="text-muted">{s.phone ?? '—'}</div>
                      </td>
                      <td className="small">
                        <div>{s.isTeacher ? 'Teacher' : 'Staff'}{s.designation ? ` · ${s.designation.name}` : ''}</div>
                        {s.department && <div className="text-muted">{s.department.name}</div>}
                      </td>
                      <td className="small">
                        {s.userId ? (
                          <span className="badge text-bg-success">Linked</span>
                        ) : (
                          <Link to="/settings?tab=users" className="text-decoration-none">Create / Invite</Link>
                        )}
                      </td>
                      <td>
                        {canUpdate ? (
                          <select
                            className="form-select form-select-sm"
                            style={{ width: 120 }}
                            value={s.status}
                            aria-label={`Status for ${s.fullName}`}
                            onChange={(e) => updateStaffStatus.mutate({ id: s.id, status: e.target.value as StaffItem['status'] })}
                          >
                            <option value="active">active</option>
                            <option value="on_leave">on_leave</option>
                            <option value="suspended">suspended</option>
                            <option value="resigned">resigned</option>
                          </select>
                        ) : (
                          <span className={`badge ${s.status === 'active' ? 'text-bg-success' : 'text-bg-secondary'}`}>{s.status}</span>
                        )}
                      </td>
                      {canUpdate && (
                        <td>
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-secondary py-0"
                            onClick={() => {
                              setEditingStaffId(editingStaffId === s.id ? null : s.id);
                              setEditIsTeacher(s.isTeacher);
                            }}
                          >
                            Edit
                          </button>
                        </td>
                      )}
                    </tr>
                    {editingStaffId === s.id && (
                      <tr key={`${s.id}-edit`}>
                        <td colSpan={canUpdate ? 7 : 6}>
                          <form
                            className="row g-2 p-2 border rounded"
                            onSubmit={(e) => {
                              e.preventDefault();
                              const fd = new FormData(e.currentTarget);
                              const email = String(fd.get('email') ?? '').trim();
                              const phone = String(fd.get('phone') ?? '').trim();
                              const dept = String(fd.get('departmentId') ?? '').trim();
                              const desig = String(fd.get('designationId') ?? '').trim();
                              const qual = String(fd.get('qualifications') ?? '').trim();
                              const spec = String(fd.get('specialization') ?? '').trim();
                              updateStaff.mutate({
                                id: s.id,
                                fullName: String(fd.get('fullName') ?? ''),
                                email: email || null,
                                phone: phone || null,
                                departmentId: dept || null,
                                designationId: desig || null,
                                isTeacher: editIsTeacher,
                                ...(editIsTeacher
                                  ? {
                                      qualifications: qual || null,
                                      specialization: spec || null,
                                      experienceYears: Number(fd.get('experienceYears') ?? 0),
                                    }
                                  : {}),
                              });
                            }}
                          >
                            <div className="col-md-3"><input name="fullName" defaultValue={s.fullName} className="form-control form-control-sm" required /></div>
                            <div className="col-md-3"><input name="email" type="email" defaultValue={s.email ?? ''} placeholder="Email" className="form-control form-control-sm" /></div>
                            <div className="col-md-2"><input name="phone" defaultValue={s.phone ?? ''} placeholder="Phone" className="form-control form-control-sm" /></div>
                            <div className="col-md-2">
                              <select name="departmentId" defaultValue={s.departmentId ?? ''} className="form-select form-select-sm">
                                <option value="">No Department</option>
                                {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                              </select>
                            </div>
                            <div className="col-md-2">
                              <select name="designationId" defaultValue={s.designationId ?? ''} className="form-select form-select-sm">
                                <option value="">No Designation</option>
                                {designations.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                              </select>
                            </div>
                            <div className="col-md-2 d-flex align-items-center">
                              <label className="form-check-label small">
                                <input
                                  type="checkbox"
                                  className="form-check-input me-1"
                                  checked={editIsTeacher}
                                  onChange={(e) => setEditIsTeacher(e.target.checked)}
                                />
                                Teacher
                              </label>
                            </div>
                            {editIsTeacher && (
                              <>
                                <div className="col-md-3"><input name="specialization" defaultValue={s.teacherProfile?.specialization ?? ''} placeholder="Specialization" className="form-control form-control-sm" /></div>
                                <div className="col-md-3"><input name="qualifications" defaultValue={s.teacherProfile?.qualifications ?? ''} placeholder="Qualifications" className="form-control form-control-sm" /></div>
                                <div className="col-md-2"><input name="experienceYears" type="number" min={0} max={60} defaultValue={s.teacherProfile?.experienceYears ?? 0} className="form-control form-control-sm" /></div>
                              </>
                            )}
                            <div className="col-md-2 ms-auto">
                              <button type="submit" className="btn btn-sm btn-primary w-100">Save</button>
                            </div>
                          </form>
                        </td>
                      </tr>
                    )}
                  </>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {canViewAcademic && (
        <div className="card border-0 shadow-sm p-3">
          <h2 className="h5 mb-3">Teacher Class &amp; Subject Assignments</h2>
          {canUpdate && (
            <div className="row g-3 mb-3">
              <form
                className="col-lg-6 row g-2 align-items-center"
                onSubmit={(e) => {
                  e.preventDefault();
                  const fd = new FormData(e.currentTarget);
                  assignClassTeacher.mutate({
                    academicYearId: String(fd.get('academicYearId') ?? ''),
                    sectionId: String(fd.get('sectionId') ?? ''),
                    staffId: String(fd.get('staffId') ?? ''),
                  });
                }}
              >
                <div className="col-12 small fw-semibold">Assign Class Teacher</div>
                <div className="col-sm-3">
                  <select name="academicYearId" className="form-select form-select-sm" required defaultValue={years.find((y) => y.isCurrent)?.id ?? ''}>
                    <option value="">Year...</option>
                    {years.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
                  </select>
                </div>
                <div className="col-sm-4">
                  <select name="sectionId" className="form-select form-select-sm" required>
                    <option value="">Class - Section...</option>
                    {sections.map((sec) => <option key={sec.id} value={sec.id}>{sec.label}</option>)}
                  </select>
                </div>
                <div className="col-sm-3">
                  <select name="staffId" className="form-select form-select-sm" required>
                    <option value="">Teacher...</option>
                    {teachers.map((t) => <option key={t.id} value={t.id}>{t.fullName}</option>)}
                  </select>
                </div>
                <div className="col-sm-2">
                  <button type="submit" className="btn btn-sm btn-primary w-100" disabled={assignClassTeacher.isPending}>Assign</button>
                </div>
              </form>

              <form
                className="col-lg-6 row g-2 align-items-center"
                onSubmit={(e) => {
                  e.preventDefault();
                  const fd = new FormData(e.currentTarget);
                  assignSubjectTeacher.mutate({
                    academicYearId: String(fd.get('academicYearId') ?? ''),
                    sectionId: String(fd.get('sectionId') ?? ''),
                    subjectId: String(fd.get('subjectId') ?? ''),
                    staffId: String(fd.get('staffId') ?? ''),
                  });
                }}
              >
                <div className="col-12 small fw-semibold">Assign Subject Teacher</div>
                <div className="col-sm-2">
                  <select name="academicYearId" className="form-select form-select-sm" required defaultValue={years.find((y) => y.isCurrent)?.id ?? ''}>
                    <option value="">Year...</option>
                    {years.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
                  </select>
                </div>
                <div className="col-sm-3">
                  <select name="sectionId" className="form-select form-select-sm" required>
                    <option value="">Section...</option>
                    {sections.map((sec) => <option key={sec.id} value={sec.id}>{sec.label}</option>)}
                  </select>
                </div>
                <div className="col-sm-3">
                  <select name="subjectId" className="form-select form-select-sm" required>
                    <option value="">Subject...</option>
                    {subjects.map((sub) => <option key={sub.id} value={sub.id}>{sub.name}</option>)}
                  </select>
                </div>
                <div className="col-sm-2">
                  <select name="staffId" className="form-select form-select-sm" required>
                    <option value="">Teacher...</option>
                    {teachers.map((t) => <option key={t.id} value={t.id}>{t.fullName}</option>)}
                  </select>
                </div>
                <div className="col-sm-2">
                  <button type="submit" className="btn btn-sm btn-outline-primary w-100" disabled={assignSubjectTeacher.isPending}>Assign</button>
                </div>
              </form>
            </div>
          )}

          <div className="row g-3">
            <div className="col-lg-6">
              <div className="small fw-semibold mb-1">Class Teachers</div>
              {(assignmentsQuery.data?.classTeachers.length ?? 0) === 0 ? (
                <div className="small text-muted">No class teachers assigned yet.</div>
              ) : (
                <div className="table-responsive">
                  <table className="table table-sm mb-0">
                    <thead><tr><th>Year</th><th>Class/Section</th><th>Teacher</th>{canUpdate && <th />}</tr></thead>
                    <tbody>
                      {assignmentsQuery.data!.classTeachers.map((ct) => (
                        <tr key={ct.id}>
                          <td className="small">{ct.academicYear.name}</td>
                          <td className="small">{ct.section.schoolClass.name} - {ct.section.name}</td>
                          <td className="small">{ct.staff.fullName}</td>
                          {canUpdate && (
                            <td>
                              <button type="button" className="btn btn-sm btn-outline-danger py-0" onClick={() => removeClassTeacher.mutate(ct.id)}>×</button>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <div className="col-lg-6">
              <div className="small fw-semibold mb-1">Subject Teachers</div>
              {(assignmentsQuery.data?.teacherAssignments.length ?? 0) === 0 ? (
                <div className="small text-muted">No subject teachers assigned yet.</div>
              ) : (
                <div className="table-responsive">
                  <table className="table table-sm mb-0">
                    <thead><tr><th>Year</th><th>Section</th><th>Subject</th><th>Teacher</th>{canUpdate && <th />}</tr></thead>
                    <tbody>
                      {assignmentsQuery.data!.teacherAssignments.map((ta) => (
                        <tr key={ta.id}>
                          <td className="small">{ta.academicYear.name}</td>
                          <td className="small">{ta.section.schoolClass.name} - {ta.section.name}</td>
                          <td className="small">{ta.subject.name}</td>
                          <td className="small">{ta.staff.fullName}</td>
                          {canUpdate && (
                            <td>
                              <button type="button" className="btn btn-sm btn-outline-danger py-0" onClick={() => removeSubjectTeacher.mutate(ta.id)}>×</button>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="card border-0 shadow-sm p-3">
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
          <h2 className="h5 mb-0">Payroll &amp; Salary Structures</h2>
          {canUpdate && (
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

        {canUpdate && (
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

