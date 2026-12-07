import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiClientError, apiFetch } from '../../api/client';

export interface PortalStudent {
  id: string;
  admissionNumber: string;
  name: string;
  enrollment: string;
  attendanceSummary: { total: number; present: number };
  publishedResultsCount: number;
  examResults: Array<{
    examName: string;
    subjectName: string;
    status: string;
    marksObtained: number | null;
    maxMarks: number;
    passingMarks: number;
  }>;
  invoices: Array<{
    id: string;
    invoiceNumber: string;
    dueDate: string;
    totalAmount: number;
    discountAmount: number;
    paidAmount: number;
    status: string;
    items: Array<{ description: string; amount: number }>;
  }>;
  homework: Array<{
    id: string;
    title: string;
    description: string;
    subjectName: string;
    dueDate: string;
    maxMarks: number | null;
    submitted: boolean;
    marksAwarded: number | null;
  }>;
  timetable: Array<{
    dayOfWeek: number;
    periodName: string;
    startTime: string;
    endTime: string;
    subjectName: string;
    teacherName: string;
    classroomName: string;
  }>;
  transport: {
    routeName: string;
    stopName: string;
    pickupTime: string;
    dropTime: string;
    monthlyFee: number;
    vehicleNumber: string | null;
    driverName: string | null;
    driverPhone: string | null;
  } | null;
}

const DAY_NAMES = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open: () => void };
  }
}

function loadRazorpayScript(): Promise<boolean> {
  if (window.Razorpay) return Promise.resolve(true);
  return new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export function StudentPortalPanel({ students }: { students: PortalStudent[] }) {
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState(students[0]?.id ?? '');
  const [tab, setTab] = useState<'results' | 'fees' | 'homework' | 'timetable'>('results');
  const [notice, setNotice] = useState('');
  const [payingInvoiceId, setPayingInvoiceId] = useState<string | null>(null);

  const student = students.find((s) => s.id === selectedId) ?? students[0];
  if (!student) return null;

  async function handlePayOnline(invoiceId: string) {
    setNotice('');
    setPayingInvoiceId(invoiceId);
    try {
      const order = await apiFetch<{
        orderId: string;
        keyId: string;
        amountPaise: number;
        currency: string;
        invoiceNumber: string;
      }>(`/api/v1/fees/invoices/${invoiceId}/online-order`, {
        method: 'POST',
        body: JSON.stringify({}),
      });

      const loaded = await loadRazorpayScript();
      if (!loaded || !window.Razorpay) {
        setNotice('Could not load Razorpay Checkout script.');
        return;
      }

      const rzp = new window.Razorpay({
        key: order.keyId,
        amount: order.amountPaise,
        currency: order.currency,
        name: 'School Fee Payment',
        description: `Invoice ${order.invoiceNumber}`,
        order_id: order.orderId,
        handler: async (resp: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => {
          try {
            await apiFetch(`/api/v1/fees/invoices/${invoiceId}/verify-online`, {
              method: 'POST',
              body: JSON.stringify({
                razorpayOrderId: resp.razorpay_order_id,
                razorpayPaymentId: resp.razorpay_payment_id,
                razorpaySignature: resp.razorpay_signature,
              }),
            });
            setNotice(`Payment recorded for ${order.invoiceNumber}.`);
            await queryClient.invalidateQueries({ queryKey: ['me', 'portal'] });
          } catch (err) {
            setNotice(err instanceof ApiClientError ? err.message : 'Payment verification failed');
          }
        },
      });
      rzp.open();
    } catch (err) {
      setNotice(err instanceof ApiClientError ? err.message : 'Could not initiate online payment');
    } finally {
      setPayingInvoiceId(null);
    }
  }

  const attendancePct =
    student.attendanceSummary.total > 0
      ? Math.round((student.attendanceSummary.present / student.attendanceSummary.total) * 100)
      : 0;
  const totalBalance = student.invoices.reduce((sum, inv) => {
    const net = Math.max(0, inv.totalAmount - inv.discountAmount);
    return sum + Math.max(0, net - inv.paidAmount);
  }, 0);
  const pendingHomework = student.homework.filter((hw) => !hw.submitted).length;

  return (
    <div className="card p-3 p-md-4">
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div>
          <h2 className="h5 mb-1">Student &amp; Parent Portal</h2>
          <div className="small text-muted">
            {student.name} (<code>{student.admissionNumber}</code>) &middot; {student.enrollment}
          </div>
          {student.transport && (
            <div className="small text-muted mt-1">
              <i className="bi bi-bus-front me-1" aria-hidden="true" />
              <strong>{student.transport.routeName}</strong>
              {student.transport.vehicleNumber ? ` (${student.transport.vehicleNumber})` : ''} · Stop:{' '}
              {student.transport.stopName} ({student.transport.pickupTime} / {student.transport.dropTime})
              {student.transport.monthlyFee > 0 ? ` · ₹${student.transport.monthlyFee}/mo` : ''}
              {student.transport.driverName
                ? ` · Driver: ${student.transport.driverName}${student.transport.driverPhone ? ` (${student.transport.driverPhone})` : ''}`
                : ''}
            </div>
          )}
        </div>
        {students.length > 1 && (
          <select
            className="form-select form-select-sm w-auto"
            value={student.id}
            onChange={(e) => setSelectedId(e.target.value)}
          >
            {students.map((st) => (
              <option key={st.id} value={st.id}>
                {st.name} ({st.admissionNumber})
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="row g-3 mb-3">
        <div className="col-md-4">
          <div className="stat-card">
            <span className="stat-icon i-teal"><i className="bi bi-calendar2-check" aria-hidden="true" /></span>
            <div>
              <div className="stat-label">Attendance</div>
              <div className="stat-value">{attendancePct}%</div>
              <div className="stat-note">{student.attendanceSummary.present}/{student.attendanceSummary.total} days present</div>
            </div>
          </div>
        </div>
        <div className="col-md-4">
          <div className="stat-card">
            <span className={`stat-icon ${totalBalance > 0 ? 'i-amber' : 'i-green'}`}><i className="bi bi-receipt" aria-hidden="true" /></span>
            <div>
              <div className="stat-label">Fee Balance Due</div>
              <div className="stat-value">{totalBalance.toFixed(2)}</div>
              <div className="stat-note">{student.invoices.length} total invoices</div>
            </div>
          </div>
        </div>
        <div className="col-md-4">
          <div className="stat-card">
            <span className="stat-icon i-primary"><i className="bi bi-book" aria-hidden="true" /></span>
            <div>
              <div className="stat-label">Pending Homework</div>
              <div className="stat-value">{pendingHomework}</div>
              <div className="stat-note">{student.homework.length} assigned tasks</div>
            </div>
          </div>
        </div>
      </div>

      {notice && <div className="alert alert-info py-2">{notice}</div>}

      <ul className="nav nav-tabs mb-3">
        <li className="nav-item">
          <button type="button" className={`nav-link ${tab === 'results' ? 'active' : ''}`} onClick={() => setTab('results')}>
            Report Card ({student.examResults.length})
          </button>
        </li>
        <li className="nav-item">
          <button type="button" className={`nav-link ${tab === 'fees' ? 'active' : ''}`} onClick={() => setTab('fees')}>
            Invoices ({student.invoices.length})
          </button>
        </li>
        <li className="nav-item">
          <button type="button" className={`nav-link ${tab === 'homework' ? 'active' : ''}`} onClick={() => setTab('homework')}>
            Homework ({student.homework.length})
          </button>
        </li>
        <li className="nav-item">
          <button type="button" className={`nav-link ${tab === 'timetable' ? 'active' : ''}`} onClick={() => setTab('timetable')}>
            Timetable ({student.timetable.length})
          </button>
        </li>
      </ul>

      {tab === 'results' && (
        <div>
          <div className="d-flex justify-content-end mb-2">
            <a
              className="btn btn-sm btn-outline-primary"
              href={`/api/v1/exams/report-card/${student.id}.pdf`}
              target="_blank"
              rel="noreferrer"
            >
              <i className="bi bi-file-earmark-pdf me-1" />
              Download Report Card PDF
            </a>
          </div>
          {!student.examResults.length ? (
            <p className="text-muted small mb-0">No published exam results yet.</p>
          ) : (
            <div className="table-responsive">
              <table className="table table-sm align-middle mb-0">
                <thead>
                  <tr>
                    <th>Exam</th>
                    <th>Subject</th>
                    <th>Status</th>
                    <th>Score</th>
                    <th>Pass Marks</th>
                  </tr>
                </thead>
                <tbody>
                  {student.examResults.map((r, idx) => (
                    <tr key={`${r.examName}-${r.subjectName}-${idx}`}>
                      <td>{r.examName}</td>
                      <td>{r.subjectName}</td>
                      <td><span className={`badge ${r.status === 'present' ? 'text-bg-success' : 'text-bg-secondary'}`}>{r.status}</span></td>
                      <td>{r.status === 'present' ? `${r.marksObtained ?? 0} / ${r.maxMarks}` : '—'}</td>
                      <td>{r.passingMarks}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'fees' && (
        <div>
          {!student.invoices.length ? (
            <p className="text-muted small mb-0">No fee invoices found.</p>
          ) : (
            <div className="table-responsive">
              <table className="table table-sm align-middle mb-0">
                <thead>
                  <tr>
                    <th>Invoice #</th>
                    <th>Items</th>
                    <th>Due Date</th>
                    <th>Net Total</th>
                    <th>Paid</th>
                    <th>Balance</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {student.invoices.map((inv) => {
                    const net = Math.max(0, inv.totalAmount - inv.discountAmount);
                    const balance = Math.max(0, net - inv.paidAmount);
                    return (
                      <tr key={inv.id}>
                        <td><code>{inv.invoiceNumber}</code></td>
                        <td className="small">
                          {inv.items.map((it) => `${it.description} (${it.amount})`).join(', ') || '—'}
                        </td>
                        <td>{inv.dueDate.slice(0, 10)}</td>
                        <td>{net.toFixed(2)}</td>
                        <td>{inv.paidAmount.toFixed(2)}</td>
                        <td>{balance.toFixed(2)}</td>
                        <td>
                          <span
                            className={`badge ${
                              inv.status === 'paid'
                                ? 'text-bg-success'
                                : inv.status === 'overdue'
                                  ? 'text-bg-danger'
                                  : inv.status === 'partial'
                                    ? 'text-bg-info'
                                    : 'text-bg-secondary'
                            }`}
                          >
                            {inv.status}
                          </span>
                        </td>
                        <td>
                          {balance > 0 && inv.status !== 'cancelled' ? (
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              disabled={payingInvoiceId === inv.id}
                              onClick={() => void handlePayOnline(inv.id)}
                            >
                              {payingInvoiceId === inv.id ? 'Starting...' : 'Pay Online'}
                            </button>
                          ) : (
                            '—'
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'homework' && (
        <div>
          {!student.homework.length ? (
            <p className="text-muted small mb-0">No homework assigned.</p>
          ) : (
            <div className="table-responsive">
              <table className="table table-sm align-middle mb-0">
                <thead>
                  <tr>
                    <th>Subject</th>
                    <th>Title</th>
                    <th>Due Date</th>
                    <th>Status</th>
                    <th>Marks</th>
                  </tr>
                </thead>
                <tbody>
                  {student.homework.map((hw) => (
                    <tr key={hw.id}>
                      <td>{hw.subjectName}</td>
                      <td>
                        <div className="fw-semibold">{hw.title}</div>
                        <div className="small text-muted">{hw.description}</div>
                      </td>
                      <td>{hw.dueDate.slice(0, 10)}</td>
                      <td>
                        <span className={`badge ${hw.submitted ? 'text-bg-success' : 'text-bg-warning'}`}>
                          {hw.submitted ? 'Submitted' : 'Pending'}
                        </span>
                      </td>
                      <td>{hw.marksAwarded !== null ? `${hw.marksAwarded} / ${hw.maxMarks ?? '-'}` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'timetable' && (
        <div>
          {!student.timetable.length ? (
            <p className="text-muted small mb-0">No timetable scheduled.</p>
          ) : (
            <div className="table-responsive">
              <table className="table table-sm align-middle mb-0">
                <thead>
                  <tr>
                    <th>Day</th>
                    <th>Period</th>
                    <th>Time</th>
                    <th>Subject</th>
                    <th>Teacher</th>
                    <th>Room</th>
                  </tr>
                </thead>
                <tbody>
                  {student.timetable.map((slot, idx) => (
                    <tr key={`${slot.dayOfWeek}-${slot.periodName}-${idx}`}>
                      <td>{DAY_NAMES[slot.dayOfWeek] ?? slot.dayOfWeek}</td>
                      <td>{slot.periodName}</td>
                      <td>{slot.startTime} - {slot.endTime}</td>
                      <td>{slot.subjectName}</td>
                      <td>{slot.teacherName || '—'}</td>
                      <td>{slot.classroomName || '—'}</td>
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
