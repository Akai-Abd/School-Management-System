import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch, ApiClientError } from '../../api/client';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import { useAuth } from '../../context/AuthContext';

interface VehicleItem {
  id: string;
  registrationNumber: string;
  capacity: number;
  driverStaffId: string | null;
  driverName: string | null;
  driverPhone: string | null;
  insuranceExpiry: string | null;
  fitnessExpiry: string | null;
  isActive: boolean;
}

interface StopItem {
  id: string;
  name: string;
  stopOrder: number;
  pickupTime: string;
  dropTime: string;
  monthlyFee: string;
}

interface AssignmentItem {
  id: string;
  studentId: string;
  stopId: string;
  studentName: string;
  admissionNumber: string;
  guardianPhone: string | null;
  guardianName: string | null;
  stop: StopItem;
}

interface RouteDriverItem {
  staffId: string;
  fullName: string;
  phone: string | null;
  employeeCode: string;
  isPrimary: boolean;
}

interface StaffOption {
  id: string;
  fullName: string;
  employeeCode: string;
  phone?: string | null;
  designation?: { name: string } | null;
}

interface RouteItem {
  id: string;
  name: string;
  vehicleId: string | null;
  vehicle: VehicleItem | null;
  drivers: RouteDriverItem[];
  stops: StopItem[];
  assignments: AssignmentItem[];
}

interface AttendanceRecord {
  studentId: string;
  boarded: boolean;
}

type TransportTab = 'routes' | 'vehicles' | 'assignments' | 'boarding';

function complianceBadge(iso: string | null) {
  if (!iso) return <span className="text-muted">—</span>;
  const dateStr = iso.slice(0, 10);
  const diffDays = Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000);
  const cls = diffDays < 0 ? 'text-bg-danger' : diffDays <= 30 ? 'text-bg-warning' : 'text-bg-light';
  return <span className={`badge ${cls}`}>{dateStr}</span>;
}

function formatStaffOption(st: StaffOption): string {
  const parts = [st.employeeCode, st.designation?.name, st.phone].filter(Boolean);
  return `${st.fullName} (${parts.join(' · ')})`;
}

function RouteDriversPicker({
  staffList,
  selectedIds,
  onChange,
}: {
  staffList: StaffOption[];
  selectedIds: string[];
  onChange: (next: string[]) => void;
}) {
  const [pickId, setPickId] = useState('');
  const available = staffList.filter((st) => !selectedIds.includes(st.id));
  return (
    <div className="d-flex flex-column gap-2">
      <div className="d-flex gap-2 align-items-center">
        <select
          className="form-select form-select-sm"
          value={pickId}
          onChange={(e) => setPickId(e.target.value)}
          aria-label="Select route driver"
        >
          <option value="">Add route driver (or leave blank to use vehicle driver)...</option>
          {available.map((st) => (
            <option key={st.id} value={st.id}>{formatStaffOption(st)}</option>
          ))}
        </select>
        <button
          type="button"
          className="btn btn-sm btn-outline-secondary text-nowrap"
          disabled={!pickId}
          onClick={() => {
            if (!pickId) return;
            onChange([...selectedIds, pickId]);
            setPickId('');
          }}
        >
          + Add Driver
        </button>
      </div>
      {selectedIds.length > 0 && (
        <div className="d-flex flex-wrap gap-1">
          {selectedIds.map((id, idx) => {
            const st = staffList.find((x) => x.id === id);
            return (
              <span key={id} className="badge text-bg-light border d-inline-flex align-items-center gap-1 py-1 px-2">
                <span>
                  {idx === 0 ? 'Primary: ' : ''}
                  {st ? `${st.fullName}${st.phone ? ` (${st.phone})` : ''}` : id}
                </span>
                <button
                  type="button"
                  className="btn-close"
                  style={{ fontSize: '0.55rem' }}
                  aria-label={`Remove ${st?.fullName ?? id}`}
                  onClick={() => onChange(selectedIds.filter((x) => x !== id))}
                />
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function TransportPage() {
  const { hasPermission, isModuleEnabled } = useAuth();
  const queryClient = useQueryClient();
  const canCreate = hasPermission('transport.create');
  const canUpdate = hasPermission('transport.update');
  const canViewStaff = hasPermission('staff.view') && isModuleEnabled('staff');
  const canViewStudents = hasPermission('students.view') && isModuleEnabled('students');
  const [tab, setTab] = useState<TransportTab>(canCreate ? 'routes' : 'boarding');
  const [notice, setNotice] = useState<string | null>(null);
  const [editingVehicleId, setEditingVehicleId] = useState<string | null>(null);
  const [editingRouteId, setEditingRouteId] = useState<string | null>(null);
  const [addingStopRouteId, setAddingStopRouteId] = useState<string | null>(null);
  const [editingStopId, setEditingStopId] = useState<string | null>(null);
  const [newRouteDriverIds, setNewRouteDriverIds] = useState<string[]>([]);
  const [editRouteDriverIds, setEditRouteDriverIds] = useState<string[]>([]);
  const [assignRouteId, setAssignRouteId] = useState('');
  const [boardingRouteId, setBoardingRouteId] = useState('');
  const [boardingDate, setBoardingDate] = useState(new Date().toISOString().slice(0, 10));
  const [boardingDir, setBoardingDir] = useState<'pickup' | 'drop'>('pickup');
  const [boardedMap, setBoardedMap] = useState<Record<string, boolean>>({});
  const [newStops, setNewStops] = useState([
    { name: '', stopOrder: 1, pickupTime: '07:30', dropTime: '14:30', monthlyFee: 0 },
  ]);

  const vehiclesQuery = useQuery({
    queryKey: ['transport', 'vehicles'],
    queryFn: () => apiFetch<{ items: VehicleItem[] }>('/api/v1/transport/vehicles'),
  });
  const routesQuery = useQuery({
    queryKey: ['transport', 'routes'],
    queryFn: () => apiFetch<{ items: RouteItem[] }>('/api/v1/transport/routes'),
  });
  const staffQuery = useQuery({
    queryKey: ['staff', 'transport'],
    queryFn: () => apiFetch<{ items: StaffOption[] }>('/api/v1/staff?limit=500'),
    enabled: canViewStaff,
  });
  const studentsQuery = useQuery({
    queryKey: ['students', 'transport'],
    queryFn: () => apiFetch<{ items: Array<{ id: string; admissionNumber: string; firstName: string; lastName: string }> }>('/api/v1/students?limit=100'),
    enabled: canViewStudents,
  });

  const activeBoardingRouteId = boardingRouteId || routesQuery.data?.items[0]?.id || '';
  const attendanceQuery = useQuery({
    queryKey: ['transport', 'attendance', activeBoardingRouteId, boardingDate, boardingDir],
    queryFn: () =>
      apiFetch<{ items: AttendanceRecord[] }>(
        `/api/v1/transport/attendance?routeId=${encodeURIComponent(activeBoardingRouteId)}&date=${boardingDate}&direction=${boardingDir}`,
      ),
    enabled: tab === 'boarding' && Boolean(activeBoardingRouteId),
  });

  const boardingRoute = (routesQuery.data?.items ?? []).find((r) => r.id === activeBoardingRouteId);
  useEffect(() => {
    if (!boardingRoute) return;
    const saved = new Map((attendanceQuery.data?.items ?? []).map((a) => [a.studentId, a.boarded]));
    const next: Record<string, boolean> = {};
    for (const a of boardingRoute.assignments) {
      next[a.studentId] = saved.get(a.studentId) ?? true;
    }
    setBoardedMap(next);
  }, [boardingRoute?.id, attendanceQuery.data, boardingDate, boardingDir]);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['transport'] });
  const onErr = (fallback: string) => (e: unknown) =>
    setNotice(e instanceof ApiClientError ? e.message : fallback);

  const addVehicle = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch('/api/v1/transport/vehicles', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: async () => { setNotice('Vehicle added.'); await invalidate(); },
    onError: onErr('Failed to add vehicle'),
  });

  const updateVehicle = useMutation({
    mutationFn: ({ id, ...body }: Record<string, unknown> & { id: string }) =>
      apiFetch(`/api/v1/transport/vehicles/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: async () => { setEditingVehicleId(null); setNotice('Vehicle updated.'); await invalidate(); },
    onError: onErr('Failed to update vehicle'),
  });

  const addRoute = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch('/api/v1/transport/routes', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: async () => {
      setNotice('Route created.');
      setNewRouteDriverIds([]);
      setNewStops([{ name: '', stopOrder: 1, pickupTime: '07:30', dropTime: '14:30', monthlyFee: 0 }]);
      await invalidate();
    },
    onError: onErr('Failed to create route'),
  });

  const updateRoute = useMutation({
    mutationFn: ({ id, ...body }: { id: string; name?: string; vehicleId?: string | null; driverStaffIds?: string[] }) =>
      apiFetch(`/api/v1/transport/routes/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: async () => { setEditingRouteId(null); setNotice('Route updated.'); await invalidate(); },
    onError: onErr('Failed to update route'),
  });

  const deleteRoute = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/v1/transport/routes/${id}`, { method: 'DELETE' }),
    onSuccess: async () => { setNotice('Route deleted.'); await invalidate(); },
    onError: onErr('Failed to delete route'),
  });

  const deleteVehicle = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/v1/transport/vehicles/${id}`, { method: 'DELETE' }),
    onSuccess: async () => { setNotice('Vehicle deleted.'); await invalidate(); },
    onError: onErr('Failed to delete vehicle'),
  });

  const addStop = useMutation({
    mutationFn: ({ routeId, ...body }: Record<string, unknown> & { routeId: string }) =>
      apiFetch(`/api/v1/transport/routes/${routeId}/stops`, { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: async () => { setAddingStopRouteId(null); setNotice('Stop added to route.'); await invalidate(); },
    onError: onErr('Failed to add stop'),
  });

  const updateStop = useMutation({
    mutationFn: ({ stopId, ...body }: Record<string, unknown> & { stopId: string }) =>
      apiFetch(`/api/v1/transport/stops/${stopId}`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: async () => { setEditingStopId(null); setNotice('Stop updated.'); await invalidate(); },
    onError: onErr('Failed to update stop'),
  });

  const deleteStop = useMutation({
    mutationFn: (stopId: string) => apiFetch(`/api/v1/transport/stops/${stopId}`, { method: 'DELETE' }),
    onSuccess: async () => { setNotice('Stop deleted.'); await invalidate(); },
    onError: onErr('Failed to delete stop'),
  });

  const assignStudent = useMutation({
    mutationFn: (body: { studentId: string; routeId: string; stopId: string }) =>
      apiFetch('/api/v1/transport/assignments', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: async () => { setNotice('Student assigned to transport.'); await invalidate(); },
    onError: onErr('Failed to assign student'),
  });

  const unassignStudent = useMutation({
    mutationFn: (assignmentId: string) =>
      apiFetch(`/api/v1/transport/assignments/${assignmentId}`, { method: 'DELETE' }),
    onSuccess: async () => { setNotice('Student unassigned from route.'); await invalidate(); },
    onError: onErr('Failed to unassign student'),
  });

  const saveBoarding = useMutation({
    mutationFn: (entries: Array<{ studentId: string; boarded: boolean }>) =>
      apiFetch<{ count: number }>('/api/v1/transport/attendance/bulk', {
        method: 'POST',
        body: JSON.stringify({
          routeId: activeBoardingRouteId,
          travelDate: boardingDate,
          direction: boardingDir,
          entries,
        }),
      }),
    onSuccess: async (res) => {
      setNotice(`Saved boarding attendance for ${res.count} student(s).`);
      await invalidate();
    },
    onError: onErr('Failed to save boarding checklist'),
  });

  if (vehiclesQuery.isLoading || routesQuery.isLoading) return <LoadingState label="Loading transport..." />;
  if (vehiclesQuery.isError || routesQuery.isError) return <ErrorState message="Could not load transport data." />;

  const vehicles = vehiclesQuery.data?.items ?? [];
  const routes = routesQuery.data?.items ?? [];
  const staffList = staffQuery.data?.items ?? [];
  const studentList = studentsQuery.data?.items ?? [];
  const selectedAssignRoute = routes.find((r) => r.id === assignRouteId);

  return (
    <div className="d-flex flex-column gap-4">
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2">
        <h1 className="h3 mb-0">Transportation Management</h1>
        <div className="small text-muted">
          {vehicles.length} vehicle(s) · {routes.length} route(s) ·{' '}
          {routes.reduce((sum, r) => sum + r.assignments.length, 0)} assigned student(s)
        </div>
      </div>

      {notice && (
        <div className="alert alert-info py-2 mb-0 d-flex justify-content-between align-items-center">
          <span>{notice}</span>
          <button type="button" className="btn-close btn-sm" aria-label="Close" onClick={() => setNotice(null)} />
        </div>
      )}

      <ul className="nav nav-tabs">
        {(
          (canCreate
            ? [
                ['routes', 'Routes & Stops'],
                ['vehicles', 'Vehicles & Compliance'],
                ['assignments', 'Student Allocations'],
                ['boarding', 'Boarding Checklist'],
              ]
            : [
                ['boarding', 'Boarding Checklist'],
                ['routes', 'My Assigned Routes'],
              ]) as Array<[TransportTab, string]>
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

      {tab === 'routes' && (
        <div className="d-flex flex-column gap-4">
          {canCreate && (
            <form
              className="card border-0 shadow-sm p-3"
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                const vehicleId = String(fd.get('vehicleId') ?? '').trim();
                const validStops = newStops.filter((s) => s.name.trim().length >= 2);
                addRoute.mutate(
                  {
                    name: String(fd.get('name') ?? ''),
                    ...(vehicleId ? { vehicleId } : {}),
                    ...(newRouteDriverIds.length > 0 ? { driverStaffIds: newRouteDriverIds } : {}),
                    stops: validStops,
                  },
                  { onSuccess: () => e.currentTarget.reset() },
                );
              }}
            >
              <h2 className="h6 mb-2">Create Route, Drivers &amp; Stops</h2>
              <div className="row g-2 mb-3">
                <div className="col-md-5">
                  <input name="name" className="form-control form-control-sm" placeholder="Route Name (e.g. North Route 1)" required />
                </div>
                <div className="col-md-5">
                  <select name="vehicleId" className="form-select form-select-sm" defaultValue="">
                    <option value="">Assign Vehicle (optional)...</option>
                    {vehicles.filter((v) => v.isActive).map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.registrationNumber} ({v.capacity} seats{v.driverName ? ` · ${v.driverName}` : ''})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="col-md-2">
                  <button type="submit" className="btn btn-sm btn-primary w-100" disabled={addRoute.isPending}>
                    Create Route
                  </button>
                </div>
                {canViewStaff && (
                  <div className="col-12">
                    <RouteDriversPicker
                      staffList={staffList}
                      selectedIds={newRouteDriverIds}
                      onChange={setNewRouteDriverIds}
                    />
                  </div>
                )}
              </div>

              <div className="small fw-semibold mb-2 d-flex justify-content-between align-items-center">
                <span>Stops, Timings &amp; Monthly Fee</span>
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary py-0"
                  onClick={() =>
                    setNewStops((prev) => [
                      ...prev,
                      { name: '', stopOrder: prev.length + 1, pickupTime: '07:45', dropTime: '14:45', monthlyFee: 0 },
                    ])
                  }
                >
                  + Add Stop Row
                </button>
              </div>
              <div className="d-flex flex-column gap-2">
                {newStops.map((stop, idx) => (
                  <div className="row g-2 align-items-center" key={idx}>
                    <div className="col-md-1">
                      <input
                        type="number"
                        min={1}
                        className="form-control form-control-sm"
                        value={stop.stopOrder}
                        onChange={(e) =>
                          setNewStops((prev) =>
                            prev.map((s, i) => (i === idx ? { ...s, stopOrder: Number(e.target.value) || 1 } : s)),
                          )
                        }
                        aria-label="Stop order"
                      />
                    </div>
                    <div className="col-md-4">
                      <input
                        className="form-control form-control-sm"
                        placeholder="Stop Name (e.g. City Center)"
                        value={stop.name}
                        onChange={(e) =>
                          setNewStops((prev) =>
                            prev.map((s, i) => (i === idx ? { ...s, name: e.target.value } : s)),
                          )
                        }
                      />
                    </div>
                    <div className="col-md-2">
                      <input
                        type="time"
                        className="form-control form-control-sm"
                        value={stop.pickupTime}
                        onChange={(e) =>
                          setNewStops((prev) =>
                            prev.map((s, i) => (i === idx ? { ...s, pickupTime: e.target.value } : s)),
                          )
                        }
                        aria-label="Pickup time"
                      />
                    </div>
                    <div className="col-md-2">
                      <input
                        type="time"
                        className="form-control form-control-sm"
                        value={stop.dropTime}
                        onChange={(e) =>
                          setNewStops((prev) =>
                            prev.map((s, i) => (i === idx ? { ...s, dropTime: e.target.value } : s)),
                          )
                        }
                        aria-label="Drop time"
                      />
                    </div>
                    <div className="col-md-2">
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        className="form-control form-control-sm"
                        placeholder="Fee/mo"
                        value={stop.monthlyFee}
                        onChange={(e) =>
                          setNewStops((prev) =>
                            prev.map((s, i) => (i === idx ? { ...s, monthlyFee: Number(e.target.value) || 0 } : s)),
                          )
                        }
                        aria-label="Monthly fee"
                      />
                    </div>
                    <div className="col-md-1">
                      {newStops.length > 1 && (
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-danger py-0"
                          onClick={() => setNewStops((prev) => prev.filter((_, i) => i !== idx))}
                        >
                          ×
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </form>
          )}

          {routes.length === 0 ? (
            <EmptyState title="No Routes" description="Create a bus route and stops above." />
          ) : (
            <div className="d-flex flex-column gap-3">
              {routes.map((r) => (
                <div className="card border-0 shadow-sm p-3" key={r.id}>
                  <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
                    <div>
                      <h2 className="h6 mb-0">{r.name}</h2>
                      <div className="small text-muted">
                        Vehicle: <strong>{r.vehicle?.registrationNumber ?? 'Unassigned'}</strong>
                        {r.drivers && r.drivers.length > 0
                          ? ` · Driver${r.drivers.length > 1 ? 's' : ''}: ${r.drivers
                              .map((d) => `${d.fullName}${d.phone ? ` (${d.phone})` : ''}`)
                              .join(', ')}`
                          : ''}
                        {' · '}Seats: {r.assignments.length} / {r.vehicle?.capacity ?? '∞'}
                      </div>
                    </div>
                    {canCreate && (
                      <div className="d-flex gap-1">
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-secondary py-0"
                          onClick={() => {
                            if (editingRouteId === r.id) {
                              setEditingRouteId(null);
                            } else {
                              setEditingRouteId(r.id);
                              setEditRouteDriverIds((r.drivers ?? []).map((d) => d.staffId));
                            }
                          }}
                        >
                          Edit Route
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-primary py-0"
                          onClick={() => setAddingStopRouteId(addingStopRouteId === r.id ? null : r.id)}
                        >
                          + Stop
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-danger py-0"
                          onClick={() => deleteRoute.mutate(r.id)}
                        >
                          Delete
                        </button>
                      </div>
                    )}
                  </div>

                  {editingRouteId === r.id && (
                    <form
                      className="row g-2 mb-3 p-2 border rounded"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const fd = new FormData(e.currentTarget);
                        const vId = String(fd.get('vehicleId') ?? '').trim();
                        updateRoute.mutate({
                          id: r.id,
                          name: String(fd.get('name') ?? ''),
                          vehicleId: vId || null,
                          ...(canViewStaff ? { driverStaffIds: editRouteDriverIds } : {}),
                        });
                      }}
                    >
                      <div className="col-md-5">
                        <input name="name" className="form-control form-control-sm" defaultValue={r.name} required />
                      </div>
                      <div className="col-md-5">
                        <select name="vehicleId" className="form-select form-select-sm" defaultValue={r.vehicleId ?? ''}>
                          <option value="">No Vehicle</option>
                          {vehicles.map((v) => (
                            <option key={v.id} value={v.id}>{v.registrationNumber} ({v.capacity} seats)</option>
                          ))}
                        </select>
                      </div>
                      <div className="col-md-2">
                        <button type="submit" className="btn btn-sm btn-primary w-100">Save</button>
                      </div>
                      {canViewStaff && (
                        <div className="col-12">
                          <RouteDriversPicker
                            staffList={staffList}
                            selectedIds={editRouteDriverIds}
                            onChange={setEditRouteDriverIds}
                          />
                        </div>
                      )}
                    </form>
                  )}

                  {addingStopRouteId === r.id && (
                    <form
                      className="row g-2 mb-3 p-2 border rounded"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const fd = new FormData(e.currentTarget);
                        addStop.mutate({
                          routeId: r.id,
                          stopOrder: Number(fd.get('stopOrder') ?? r.stops.length + 1),
                          name: String(fd.get('name') ?? ''),
                          pickupTime: String(fd.get('pickupTime') ?? '07:30'),
                          dropTime: String(fd.get('dropTime') ?? '14:30'),
                          monthlyFee: Number(fd.get('monthlyFee') ?? 0),
                        });
                      }}
                    >
                      <div className="col-md-1"><input name="stopOrder" type="number" min={1} defaultValue={r.stops.length + 1} className="form-control form-control-sm" required /></div>
                      <div className="col-md-4"><input name="name" className="form-control form-control-sm" placeholder="Stop Name" required /></div>
                      <div className="col-md-2"><input name="pickupTime" type="time" defaultValue="07:45" className="form-control form-control-sm" required /></div>
                      <div className="col-md-2"><input name="dropTime" type="time" defaultValue="14:45" className="form-control form-control-sm" required /></div>
                      <div className="col-md-2"><input name="monthlyFee" type="number" min={0} step="0.01" defaultValue={0} className="form-control form-control-sm" placeholder="Fee/mo" /></div>
                      <div className="col-md-1"><button type="submit" className="btn btn-sm btn-primary w-100">Add</button></div>
                    </form>
                  )}

                  {r.stops.length === 0 ? (
                    <div className="small text-muted">No stops configured yet.</div>
                  ) : (
                    <div className="table-responsive">
                      <table className="table table-sm align-middle mb-0">
                        <thead>
                          <tr><th>#</th><th>Stop</th><th>Pickup</th><th>Drop</th><th>Monthly Fee</th>{canCreate && <th>Action</th>}</tr>
                        </thead>
                        <tbody>
                          {r.stops.map((s) => (
                            <>
                              <tr key={s.id}>
                                <td>{s.stopOrder}</td>
                                <td>{s.name}</td>
                                <td>{s.pickupTime}</td>
                                <td>{s.dropTime}</td>
                                <td>₹{Number(s.monthlyFee).toLocaleString('en-IN')}</td>
                                {canCreate && (
                                  <td className="d-flex gap-1">
                                    <button
                                      type="button"
                                      className="btn btn-sm btn-outline-secondary py-0"
                                      onClick={() => setEditingStopId(editingStopId === s.id ? null : s.id)}
                                    >
                                      Edit
                                    </button>
                                    <button
                                      type="button"
                                      className="btn btn-sm btn-outline-danger py-0"
                                      onClick={() => deleteStop.mutate(s.id)}
                                    >
                                      ×
                                    </button>
                                  </td>
                                )}
                              </tr>
                              {editingStopId === s.id && (
                                <tr key={`${s.id}-edit`}>
                                  <td colSpan={canCreate ? 6 : 5}>
                                    <form
                                      className="row g-2 p-2 border rounded"
                                      onSubmit={(e) => {
                                        e.preventDefault();
                                        const fd = new FormData(e.currentTarget);
                                        updateStop.mutate({
                                          stopId: s.id,
                                          stopOrder: Number(fd.get('stopOrder') ?? s.stopOrder),
                                          name: String(fd.get('name') ?? ''),
                                          pickupTime: String(fd.get('pickupTime') ?? s.pickupTime),
                                          dropTime: String(fd.get('dropTime') ?? s.dropTime),
                                          monthlyFee: Number(fd.get('monthlyFee') ?? s.monthlyFee),
                                        });
                                      }}
                                    >
                                      <div className="col-md-1"><input name="stopOrder" type="number" min={1} defaultValue={s.stopOrder} className="form-control form-control-sm" required /></div>
                                      <div className="col-md-4"><input name="name" defaultValue={s.name} className="form-control form-control-sm" required /></div>
                                      <div className="col-md-2"><input name="pickupTime" type="time" defaultValue={s.pickupTime} className="form-control form-control-sm" required /></div>
                                      <div className="col-md-2"><input name="dropTime" type="time" defaultValue={s.dropTime} className="form-control form-control-sm" required /></div>
                                      <div className="col-md-2"><input name="monthlyFee" type="number" min={0} step="0.01" defaultValue={s.monthlyFee} className="form-control form-control-sm" /></div>
                                      <div className="col-md-1"><button type="submit" className="btn btn-sm btn-primary w-100">Save</button></div>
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
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'vehicles' && (
        <div className="d-flex flex-column gap-4">
          {canCreate && (
            <form
              className="card border-0 shadow-sm p-3"
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                const driverStaffId = String(fd.get('driverStaffId') ?? '').trim();
                const insuranceExpiry = String(fd.get('insuranceExpiry') ?? '').trim();
                const fitnessExpiry = String(fd.get('fitnessExpiry') ?? '').trim();
                addVehicle.mutate(
                  {
                    registrationNumber: String(fd.get('reg') ?? ''),
                    capacity: Number(fd.get('cap') ?? 40),
                    ...(driverStaffId ? { driverStaffId } : {}),
                    ...(insuranceExpiry ? { insuranceExpiry } : {}),
                    ...(fitnessExpiry ? { fitnessExpiry } : {}),
                  },
                  { onSuccess: () => e.currentTarget.reset() },
                );
              }}
            >
              <h2 className="h6 mb-2">Register Vehicle</h2>
              <div className="row g-2">
                <div className="col-md-3">
                  <input name="reg" className="form-control form-control-sm" placeholder="KA-01-AB-1234" required />
                </div>
                <div className="col-md-2">
                  <input name="cap" type="number" min={1} max={120} className="form-control form-control-sm" placeholder="Seats (40)" required />
                </div>
                {canViewStaff && (
                  <div className="col-md-3">
                    <select name="driverStaffId" className="form-select form-select-sm" defaultValue="">
                      <option value="">Assign Driver (opt.)...</option>
                      {staffList.map((st) => (
                        <option key={st.id} value={st.id}>{formatStaffOption(st)}</option>
                      ))}
                    </select>
                  </div>
                )}
                <div className="col-md-2">
                  <input name="insuranceExpiry" type="date" className="form-control form-control-sm" title="Insurance expiry" />
                </div>
                <div className="col-md-2">
                  <input name="fitnessExpiry" type="date" className="form-control form-control-sm" title="Fitness expiry" />
                </div>
              </div>
              <div className="mt-2">
                <button type="submit" className="btn btn-sm btn-primary" disabled={addVehicle.isPending}>
                  Add Vehicle
                </button>
              </div>
            </form>
          )}

          <div className="card border-0 shadow-sm p-3">
            {vehicles.length === 0 ? (
              <EmptyState title="No Vehicles" description="Register school buses or vans above." />
            ) : (
              <div className="table-responsive">
                <table className="table table-sm align-middle mb-0">
                  <thead>
                    <tr>
                      <th>Registration</th>
                      <th>Capacity</th>
                      <th>Driver</th>
                      <th>Insurance Exp.</th>
                      <th>Fitness Exp.</th>
                      <th>Status</th>
                      {canCreate && <th>Actions</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {vehicles.map((v) => (
                      <>
                        <tr key={v.id}>
                          <td><code>{v.registrationNumber}</code></td>
                          <td>{v.capacity} seats</td>
                          <td className="small">{v.driverName ? `${v.driverName}${v.driverPhone ? ` (${v.driverPhone})` : ''}` : '—'}</td>
                          <td>{complianceBadge(v.insuranceExpiry)}</td>
                          <td>{complianceBadge(v.fitnessExpiry)}</td>
                          <td>
                            <span className={`badge ${v.isActive ? 'text-bg-success' : 'text-bg-secondary'}`}>
                              {v.isActive ? 'Active' : 'Inactive'}
                            </span>
                          </td>
                          {canCreate && (
                            <td className="d-flex gap-1">
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-secondary py-0"
                                onClick={() => setEditingVehicleId(editingVehicleId === v.id ? null : v.id)}
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-warning py-0"
                                onClick={() => updateVehicle.mutate({ id: v.id, isActive: !v.isActive })}
                              >
                                {v.isActive ? 'Deactivate' : 'Activate'}
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-danger py-0"
                                onClick={() => deleteVehicle.mutate(v.id)}
                              >
                                Delete
                              </button>
                            </td>
                          )}
                        </tr>
                        {editingVehicleId === v.id && (
                          <tr key={`${v.id}-edit`}>
                            <td colSpan={canCreate ? 7 : 6}>
                              <form
                                className="row g-2 p-2 border rounded"
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  const fd = new FormData(e.currentTarget);
                                  const dId = String(fd.get('driverStaffId') ?? '').trim();
                                  const ins = String(fd.get('insuranceExpiry') ?? '').trim();
                                  const fit = String(fd.get('fitnessExpiry') ?? '').trim();
                                  updateVehicle.mutate({
                                    id: v.id,
                                    registrationNumber: String(fd.get('reg') ?? ''),
                                    capacity: Number(fd.get('cap') ?? v.capacity),
                                    ...(canViewStaff ? { driverStaffId: dId || null } : {}),
                                    insuranceExpiry: ins || null,
                                    fitnessExpiry: fit || null,
                                  });
                                }}
                              >
                                <div className="col-md-2"><input name="reg" defaultValue={v.registrationNumber} className="form-control form-control-sm" required /></div>
                                <div className="col-md-2"><input name="cap" type="number" min={1} defaultValue={v.capacity} className="form-control form-control-sm" required /></div>
                                {canViewStaff && (
                                  <div className="col-md-3">
                                    <select name="driverStaffId" className="form-select form-select-sm" defaultValue={v.driverStaffId ?? ''}>
                                      <option value="">No Driver</option>
                                      {staffList.map((st) => <option key={st.id} value={st.id}>{formatStaffOption(st)}</option>)}
                                    </select>
                                  </div>
                                )}
                                <div className="col-md-2"><input name="insuranceExpiry" type="date" defaultValue={v.insuranceExpiry?.slice(0, 10) ?? ''} className="form-control form-control-sm" /></div>
                                <div className="col-md-2"><input name="fitnessExpiry" type="date" defaultValue={v.fitnessExpiry?.slice(0, 10) ?? ''} className="form-control form-control-sm" /></div>
                                <div className="col-md-1"><button type="submit" className="btn btn-sm btn-primary w-100">Save</button></div>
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
        </div>
      )}

      {tab === 'assignments' && (
        <div className="d-flex flex-column gap-4">
          {canCreate && (
            <form
              className="card border-0 shadow-sm p-3"
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                assignStudent.mutate({
                  studentId: String(fd.get('studentId') ?? ''),
                  routeId: String(fd.get('routeId') ?? ''),
                  stopId: String(fd.get('stopId') ?? ''),
                });
              }}
            >
              <h2 className="h6 mb-2">Assign Student to Route &amp; Stop</h2>
              <div className="row g-2">
                <div className="col-md-4">
                  {canViewStudents ? (
                    <select name="studentId" className="form-select form-select-sm" required defaultValue="">
                      <option value="" disabled>Select Student...</option>
                      {studentList.map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.firstName} {st.lastName} ({st.admissionNumber})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input name="studentId" className="form-control form-control-sm" placeholder="Student UUID" required />
                  )}
                </div>
                <div className="col-md-3">
                  <select
                    name="routeId"
                    className="form-select form-select-sm"
                    value={assignRouteId}
                    onChange={(e) => setAssignRouteId(e.target.value)}
                    required
                  >
                    <option value="">Select Route...</option>
                    {routes.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} ({r.assignments.length}/{r.vehicle?.capacity ?? '∞'})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="col-md-3">
                  <select name="stopId" className="form-select form-select-sm" required defaultValue="" disabled={!selectedAssignRoute}>
                    <option value="" disabled>Select Stop...</option>
                    {(selectedAssignRoute?.stops ?? []).map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.stopOrder}. {s.name} ({s.pickupTime} · ₹{s.monthlyFee}/mo)
                      </option>
                    ))}
                  </select>
                </div>
                <div className="col-md-2">
                  <button type="submit" className="btn btn-sm btn-primary w-100" disabled={assignStudent.isPending}>
                    Assign Seat
                  </button>
                </div>
              </div>
            </form>
          )}

          <div className="card border-0 shadow-sm p-3">
            <h2 className="h6 mb-3">Route Passenger Manifest</h2>
            {routes.every((r) => r.assignments.length === 0) ? (
              <EmptyState title="No Students Assigned" description="Assign students to routes above." />
            ) : (
              <div className="table-responsive">
                <table className="table table-sm align-middle mb-0">
                  <thead>
                    <tr>
                      <th>Route</th>
                      <th>Student</th>
                      <th>Stop</th>
                      <th>Timings</th>
                      <th>Fee/Mo</th>
                      <th>Guardian Phone</th>
                      {canCreate && <th>Action</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {routes.flatMap((r) =>
                      r.assignments.map((a) => (
                        <tr key={a.id}>
                          <td>{r.name}</td>
                          <td>
                            {a.studentName}{' '}
                            {a.admissionNumber && <code className="small">({a.admissionNumber})</code>}
                          </td>
                          <td>{a.stop.name}</td>
                          <td className="small">{a.stop.pickupTime} / {a.stop.dropTime}</td>
                          <td>₹{Number(a.stop.monthlyFee).toLocaleString('en-IN')}</td>
                          <td className="small">{a.guardianPhone ?? '—'}</td>
                          {canCreate && (
                            <td>
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-danger py-0"
                                onClick={() => unassignStudent.mutate(a.id)}
                              >
                                Unassign
                              </button>
                            </td>
                          )}
                        </tr>
                      )),
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'boarding' && (
        <div className="card border-0 shadow-sm p-3">
          <div className="row g-2 align-items-end mb-3">
            <div className="col-md-4">
              <label className="form-label small mb-1" htmlFor="boardingRoute">Route</label>
              <select
                id="boardingRoute"
                className="form-select form-select-sm"
                value={activeBoardingRouteId}
                onChange={(e) => setBoardingRouteId(e.target.value)}
              >
                {routes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} {r.vehicle ? `(${r.vehicle.registrationNumber})` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-md-3">
              <label className="form-label small mb-1" htmlFor="boardingDate">Travel Date</label>
              <input
                id="boardingDate"
                type="date"
                className="form-control form-control-sm"
                value={boardingDate}
                onChange={(e) => setBoardingDate(e.target.value)}
              />
            </div>
            <div className="col-md-3">
              <label className="form-label small mb-1" htmlFor="boardingDir">Trip Direction</label>
              <select
                id="boardingDir"
                className="form-select form-select-sm"
                value={boardingDir}
                onChange={(e) => setBoardingDir(e.target.value as 'pickup' | 'drop')}
              >
                <option value="pickup">Morning Pickup</option>
                <option value="drop">Afternoon Drop</option>
              </select>
            </div>
            {canUpdate && boardingRoute && boardingRoute.assignments.length > 0 && (
              <div className="col-md-2">
                <button
                  type="button"
                  className="btn btn-sm btn-primary w-100"
                  disabled={saveBoarding.isPending}
                  onClick={() =>
                    saveBoarding.mutate(
                      boardingRoute.assignments.map((a) => ({
                        studentId: a.studentId,
                        boarded: boardedMap[a.studentId] ?? true,
                      })),
                    )
                  }
                >
                  {saveBoarding.isPending ? 'Saving...' : 'Save Checklist'}
                </button>
              </div>
            )}
          </div>

          {!boardingRoute || boardingRoute.assignments.length === 0 ? (
            <EmptyState title="No Students on Route" description="Assign students to this route to mark boarding." />
          ) : (
            <div className="table-responsive">
              <table className="table table-sm align-middle mb-0">
                <thead>
                  <tr>
                    <th>Student</th>
                    <th>Stop</th>
                    <th>Time</th>
                    <th>Guardian Contact</th>
                    <th>Boarded</th>
                  </tr>
                </thead>
                <tbody>
                  {boardingRoute.assignments.map((a) => (
                    <tr key={a.id}>
                      <td>
                        {a.studentName}{' '}
                        {a.admissionNumber && <code className="small">({a.admissionNumber})</code>}
                      </td>
                      <td>{a.stop.name}</td>
                      <td className="small">{boardingDir === 'pickup' ? a.stop.pickupTime : a.stop.dropTime}</td>
                      <td className="small">{a.guardianName ? `${a.guardianName}: ` : ''}{a.guardianPhone ?? '—'}</td>
                      <td>
                        <div className="form-check form-switch mb-0">
                          <input
                            type="checkbox"
                            className="form-check-input"
                            aria-label={`Boarded ${a.studentName}`}
                            checked={boardedMap[a.studentId] ?? true}
                            disabled={!canUpdate}
                            onChange={(e) =>
                              setBoardedMap((prev) => ({ ...prev, [a.studentId]: e.target.checked }))
                            }
                          />
                        </div>
                      </td>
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
