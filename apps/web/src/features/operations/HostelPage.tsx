import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch, ApiClientError } from '../../api/client';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import { useAuth } from '../../context/AuthContext';

interface HostelItem {
  id: string;
  name: string;
  rooms: Array<{
    id: string;
    roomNumber: string;
    capacity: number;
    beds: Array<{ id: string; bedCode: string; isOccupied: boolean }>;
  }>;
}

interface AllocationItem {
  id: string;
  studentId: string;
  studentName: string;
  admissionNumber: string;
  allocatedAt: string;
  bed: {
    id: string;
    bedCode: string;
    room: { roomNumber: string; hostel: { name: string } };
  };
}

export function HostelPage() {
  const { hasPermission, isModuleEnabled } = useAuth();
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<string | null>(null);

  const canCreate = hasPermission('hostel.create');
  const canUpdate = hasPermission('hostel.update');
  const canViewStudents = hasPermission('students.view') && isModuleEnabled('students');
  const canViewStaff = hasPermission('staff.view') && isModuleEnabled('staff');

  const hostelQuery = useQuery({
    queryKey: ['hostel'],
    queryFn: () => apiFetch<{ items: HostelItem[] }>('/api/v1/hostel'),
  });
  const allocationsQuery = useQuery({
    queryKey: ['hostel', 'allocations'],
    queryFn: () => apiFetch<{ items: AllocationItem[] }>('/api/v1/hostel/allocations'),
  });
  const studentsQuery = useQuery({
    queryKey: ['students', 'hostel'],
    queryFn: () => apiFetch<{ items: Array<{ id: string; admissionNumber: string; firstName: string; lastName: string }> }>('/api/v1/students?limit=100'),
    enabled: canCreate && canViewStudents,
  });
  const staffQuery = useQuery({
    queryKey: ['staff', 'hostel'],
    queryFn: () => apiFetch<{ items: Array<{ id: string; fullName: string; employeeCode: string }> }>('/api/v1/staff?limit=100'),
    enabled: canCreate && canViewStaff,
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['hostel'] });
  const onErr = (fallback: string) => (e: unknown) =>
    setNotice(e instanceof ApiClientError ? e.message : fallback);

  const addHostel = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch('/api/v1/hostel', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: async () => { setNotice('Hostel building created.'); await invalidate(); },
    onError: onErr('Failed to create hostel'),
  });

  const addRoom = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch('/api/v1/hostel/rooms', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: async () => { setNotice('Room & beds added.'); await invalidate(); },
    onError: onErr('Failed to add room'),
  });

  const allocateBed = useMutation({
    mutationFn: (body: { studentId: string; bedId: string }) =>
      apiFetch('/api/v1/hostel/allocations', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: async () => { setNotice('Bed allocated to student.'); await invalidate(); },
    onError: onErr('Failed to allocate bed'),
  });

  const vacateBed = useMutation({
    mutationFn: (allocId: string) =>
      apiFetch(`/api/v1/hostel/allocations/${allocId}/vacate`, { method: 'POST' }),
    onSuccess: async () => { setNotice('Bed vacated.'); await invalidate(); },
    onError: onErr('Failed to vacate bed'),
  });

  if (hostelQuery.isLoading) return <LoadingState label="Loading hostels..." />;
  if (hostelQuery.isError) return <ErrorState message="Could not load hostel data." />;

  const hostels = hostelQuery.data?.items ?? [];
  const allocations = allocationsQuery.data?.items ?? [];
  const vacantBeds = hostels.flatMap((h) =>
    h.rooms.flatMap((r) =>
      r.beds
        .filter((b) => !b.isOccupied)
        .map((b) => ({ id: b.id, label: `${h.name} · Room ${r.roomNumber} · Bed ${b.bedCode}` })),
    ),
  );

  return (
    <div className="d-flex flex-column gap-4">
      <h1 className="h3 mb-0">Hostel Management</h1>

      {notice && (
        <div className="alert alert-info py-2 mb-0 d-flex justify-content-between align-items-center">
          <span>{notice}</span>
          <button type="button" className="btn-close btn-sm" aria-label="Close" onClick={() => setNotice(null)} />
        </div>
      )}

      {canCreate && (
        <div className="row g-3">
          <div className="col-lg-4">
            <form
              className="card border-0 shadow-sm p-3 h-100"
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                const wardenStaffId = String(fd.get('wardenStaffId') ?? '').trim();
                addHostel.mutate(
                  { name: String(fd.get('name') ?? ''), ...(wardenStaffId ? { wardenStaffId } : {}) },
                  { onSuccess: () => e.currentTarget.reset() },
                );
              }}
            >
              <h2 className="h6 mb-2">Add Hostel Building</h2>
              <div className="d-flex flex-column gap-2">
                <input name="name" className="form-control form-control-sm" placeholder="Boys Hostel Block A" required />
                {canViewStaff && (
                  <select name="wardenStaffId" className="form-select form-select-sm" defaultValue="">
                    <option value="">Assign Warden (opt.)...</option>
                    {(staffQuery.data?.items ?? []).map((st) => (
                      <option key={st.id} value={st.id}>{st.fullName} ({st.employeeCode})</option>
                    ))}
                  </select>
                )}
                <button type="submit" className="btn btn-sm btn-primary">Add Hostel</button>
              </div>
            </form>
          </div>

          <div className="col-lg-4">
            <form
              className="card border-0 shadow-sm p-3 h-100"
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                addRoom.mutate(
                  {
                    hostelId: String(fd.get('hostelId') ?? ''),
                    roomNumber: String(fd.get('roomNumber') ?? ''),
                    capacity: Number(fd.get('capacity') ?? 2),
                    bedCodes: String(fd.get('bedCodes') ?? '')
                      .split(',')
                      .map((x) => x.trim())
                      .filter(Boolean),
                  },
                  { onSuccess: () => e.currentTarget.reset() },
                );
              }}
            >
              <h2 className="h6 mb-2">Add Room &amp; Beds</h2>
              <div className="d-flex flex-column gap-2">
                <select name="hostelId" className="form-select form-select-sm" required defaultValue="">
                  <option value="" disabled>Select Hostel...</option>
                  {hostels.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
                </select>
                <div className="row g-2">
                  <div className="col-6"><input name="roomNumber" className="form-control form-control-sm" placeholder="Room 101" required /></div>
                  <div className="col-6"><input name="capacity" type="number" min={1} max={20} defaultValue={2} className="form-control form-control-sm" placeholder="Cap" required /></div>
                </div>
                <input name="bedCodes" className="form-control form-control-sm" placeholder="Beds: B1, B2" required />
                <button type="submit" className="btn btn-sm btn-primary" disabled={hostels.length === 0}>Add Room</button>
              </div>
            </form>
          </div>

          <div className="col-lg-4">
            <form
              className="card border-0 shadow-sm p-3 h-100"
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                allocateBed.mutate(
                  { studentId: String(fd.get('studentId') ?? ''), bedId: String(fd.get('bedId') ?? '') },
                  { onSuccess: () => e.currentTarget.reset() },
                );
              }}
            >
              <h2 className="h6 mb-2">Allocate Bed to Student</h2>
              <div className="d-flex flex-column gap-2">
                {canViewStudents ? (
                  <select name="studentId" className="form-select form-select-sm" required defaultValue="">
                    <option value="" disabled>Select Student...</option>
                    {(studentsQuery.data?.items ?? []).map((st) => (
                      <option key={st.id} value={st.id}>{st.firstName} {st.lastName} ({st.admissionNumber})</option>
                    ))}
                  </select>
                ) : (
                  <input name="studentId" className="form-control form-control-sm" placeholder="Student UUID" required />
                )}
                <select name="bedId" className="form-select form-select-sm" required defaultValue="">
                  <option value="" disabled>Select Vacant Bed...</option>
                  {vacantBeds.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
                </select>
                <button type="submit" className="btn btn-sm btn-primary" disabled={vacantBeds.length === 0}>Allocate Bed</button>
              </div>
            </form>
          </div>
        </div>
      )}

      <div className="card border-0 shadow-sm p-3">
        <h2 className="h5 mb-3">Buildings &amp; Occupancy</h2>
        {hostels.length === 0 ? (
          <EmptyState title="No Hostels" description="Add a hostel building above." />
        ) : (
          <div className="table-responsive">
            <table className="table table-sm mb-0">
              <thead><tr><th>Hostel</th><th>Rooms</th><th>Occupied Beds</th><th>Room Breakdown</th></tr></thead>
              <tbody>
                {hostels.map((h) => {
                  const allBeds = h.rooms.flatMap((r) => r.beds);
                  const occupied = allBeds.filter((b) => b.isOccupied).length;
                  return (
                    <tr key={h.id}>
                      <td>{h.name}</td>
                      <td>{h.rooms.length}</td>
                      <td>{occupied}/{allBeds.length}</td>
                      <td className="small text-muted">
                        {h.rooms.map((r) => `${r.roomNumber} (${r.beds.filter((b) => b.isOccupied).length}/${r.beds.length})`).join(', ') || '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {allocations.length > 0 && (
        <div className="card border-0 shadow-sm p-3">
          <h2 className="h5 mb-3">Active Allocations ({allocations.length})</h2>
          <div className="table-responsive">
            <table className="table table-sm align-middle mb-0">
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Hostel / Room / Bed</th>
                  <th>Allocated</th>
                  {canUpdate && <th>Action</th>}
                </tr>
              </thead>
              <tbody>
                {allocations.map((a) => (
                  <tr key={a.id}>
                    <td>{a.studentName} {a.admissionNumber && <code className="small">({a.admissionNumber})</code>}</td>
                    <td>{a.bed.room.hostel.name} · Room {a.bed.room.roomNumber} · Bed {a.bed.bedCode}</td>
                    <td className="small">{a.allocatedAt.slice(0, 10)}</td>
                    {canUpdate && (
                      <td>
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-danger py-0"
                          onClick={() => vacateBed.mutate(a.id)}
                        >
                          Vacate
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
