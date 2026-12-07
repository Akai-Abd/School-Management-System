import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch, ApiClientError } from '../../api/client';
import { EmptyState, ErrorState, LoadingState } from '../../components/States';
import { useAuth } from '../../context/AuthContext';

interface BookItem {
  id: string;
  title: string;
  author: string;
  isbn: string | null;
  copies: Array<{ id: string; accessionNumber: string; status: string }>;
}

interface IssueItem {
  id: string;
  dueDate: string;
  returnedAt: string | null;
  fineAmount: string;
  borrowerName?: string;
  copy: { accessionNumber: string; book: { title: string } };
}

export function LibraryPage() {
  const { hasPermission, isModuleEnabled } = useAuth();
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [borrowerType, setBorrowerType] = useState<'student' | 'staff'>('student');

  const canCreate = hasPermission('library.create');
  const canUpdate = hasPermission('library.update');
  const canViewStudents = hasPermission('students.view') && isModuleEnabled('students');
  const canViewStaff = hasPermission('staff.view') && isModuleEnabled('staff');

  const booksQuery = useQuery({
    queryKey: ['library', 'books'],
    queryFn: () => apiFetch<{ items: BookItem[] }>('/api/v1/library/books'),
  });
  const issuesQuery = useQuery({
    queryKey: ['library', 'issues'],
    queryFn: () => apiFetch<{ items: IssueItem[] }>('/api/v1/library/issues'),
  });
  const studentsQuery = useQuery({
    queryKey: ['students', 'library'],
    queryFn: () => apiFetch<{ items: Array<{ id: string; admissionNumber: string; firstName: string; lastName: string }> }>('/api/v1/students?limit=100'),
    enabled: canCreate && canViewStudents && borrowerType === 'student',
  });
  const staffQuery = useQuery({
    queryKey: ['staff', 'library'],
    queryFn: () => apiFetch<{ items: Array<{ id: string; employeeCode: string; fullName: string }> }>('/api/v1/staff?limit=100'),
    enabled: canCreate && canViewStaff && borrowerType === 'staff',
  });

  const addBook = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch('/api/v1/library/books', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: async () => { setNotice('Book and copy added.'); await queryClient.invalidateQueries({ queryKey: ['library'] }); },
    onError: (e) => setNotice(e instanceof ApiClientError ? e.message : 'Failed to add book'),
  });

  const issueBook = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch('/api/v1/library/issues', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: async () => { setNotice('Book copy issued.'); await queryClient.invalidateQueries({ queryKey: ['library'] }); },
    onError: (e) => setNotice(e instanceof ApiClientError ? e.message : 'Failed to issue book'),
  });

  const returnCopy = useMutation({
    mutationFn: (id: string) => apiFetch<{ fineAmount: number }>(`/api/v1/library/issues/${id}/return`, { method: 'POST' }),
    onSuccess: async (r) => {
      setNotice(`Book returned. Overdue fine: ₹${r.fineAmount}`);
      await queryClient.invalidateQueries({ queryKey: ['library'] });
    },
    onError: (e) => setNotice(e instanceof ApiClientError ? e.message : 'Failed to return book'),
  });

  if (booksQuery.isLoading) return <LoadingState label="Loading library..." />;
  if (booksQuery.isError) return <ErrorState message="Could not load library catalogue." />;

  const books = booksQuery.data?.items ?? [];
  const filteredBooks = search.trim()
    ? books.filter(
        (b) =>
          b.title.toLowerCase().includes(search.toLowerCase()) ||
          b.author.toLowerCase().includes(search.toLowerCase()) ||
          (b.isbn ?? '').toLowerCase().includes(search.toLowerCase()),
      )
    : books;
  const availableCopies = books.flatMap((b) =>
    b.copies.filter((c) => c.status === 'available').map((c) => ({ ...c, title: b.title })),
  );

  return (
    <div className="d-flex flex-column gap-4">
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2">
        <h1 className="h3 mb-0">Library Management</h1>
        <input
          className="form-control form-control-sm"
          style={{ maxWidth: 260 }}
          placeholder="Search title, author, ISBN..."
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
        <div className="row g-3">
          <div className="col-lg-6">
            <form
              className="card border-0 shadow-sm p-3 h-100"
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                addBook.mutate(
                  {
                    title: String(fd.get('title') ?? ''),
                    author: String(fd.get('author') ?? ''),
                    isbn: String(fd.get('isbn') ?? '') || undefined,
                    accessionNumbers: String(fd.get('accession') ?? '')
                      .split(',')
                      .map((x) => x.trim())
                      .filter(Boolean),
                  },
                  { onSuccess: () => e.currentTarget.reset() },
                );
              }}
            >
              <h2 className="h6 mb-2">Add Book &amp; Accession Copies</h2>
              <div className="row g-2">
                <div className="col-md-6"><input name="title" className="form-control form-control-sm" placeholder="Book Title" required /></div>
                <div className="col-md-6"><input name="author" className="form-control form-control-sm" placeholder="Author" required /></div>
                <div className="col-md-5"><input name="isbn" className="form-control form-control-sm" placeholder="ISBN (opt.)" /></div>
                <div className="col-md-5"><input name="accession" className="form-control form-control-sm" placeholder="ACC-001, ACC-002" required /></div>
                <div className="col-md-2"><button type="submit" className="btn btn-sm btn-primary w-100">Add</button></div>
              </div>
            </form>
          </div>

          <div className="col-lg-6">
            <form
              className="card border-0 shadow-sm p-3 h-100"
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                const borrowerId = String(fd.get('borrowerId') ?? '');
                issueBook.mutate(
                  {
                    copyId: String(fd.get('copyId') ?? ''),
                    borrowerType,
                    ...(borrowerType === 'student' ? { studentId: borrowerId } : { staffId: borrowerId }),
                    dueDate: String(fd.get('dueDate') ?? ''),
                  },
                  { onSuccess: () => e.currentTarget.reset() },
                );
              }}
            >
              <h2 className="h6 mb-2">Issue Book Copy</h2>
              <div className="row g-2">
                <div className="col-md-6">
                  <select name="copyId" className="form-select form-select-sm" required defaultValue="">
                    <option value="" disabled>Available Copy...</option>
                    {availableCopies.map((c) => (
                      <option key={c.id} value={c.id}>{c.accessionNumber} — {c.title}</option>
                    ))}
                  </select>
                </div>
                <div className="col-md-6">
                  <select
                    className="form-select form-select-sm"
                    value={borrowerType}
                    onChange={(e) => setBorrowerType(e.target.value as 'student' | 'staff')}
                  >
                    <option value="student">Student</option>
                    <option value="staff">Staff</option>
                  </select>
                </div>
                <div className="col-md-6">
                  {borrowerType === 'student' && canViewStudents ? (
                    <select name="borrowerId" className="form-select form-select-sm" required defaultValue="">
                      <option value="" disabled>Select Student...</option>
                      {(studentsQuery.data?.items ?? []).map((st) => (
                        <option key={st.id} value={st.id}>{st.firstName} {st.lastName} ({st.admissionNumber})</option>
                      ))}
                    </select>
                  ) : borrowerType === 'staff' && canViewStaff ? (
                    <select name="borrowerId" className="form-select form-select-sm" required defaultValue="">
                      <option value="" disabled>Select Staff...</option>
                      {(staffQuery.data?.items ?? []).map((st) => (
                        <option key={st.id} value={st.id}>{st.fullName} ({st.employeeCode})</option>
                      ))}
                    </select>
                  ) : (
                    <input name="borrowerId" className="form-control form-control-sm" placeholder={`${borrowerType} UUID`} required />
                  )}
                </div>
                <div className="col-md-4">
                  <input
                    name="dueDate"
                    type="date"
                    className="form-control form-control-sm"
                    defaultValue={new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10)}
                    required
                  />
                </div>
                <div className="col-md-2">
                  <button type="submit" className="btn btn-sm btn-primary w-100" disabled={availableCopies.length === 0 || issueBook.isPending}>
                    Issue
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      <div className="card border-0 shadow-sm p-3">
        <h2 className="h5 mb-3">Catalogue ({filteredBooks.length})</h2>
        {filteredBooks.length === 0 ? (
          <EmptyState title="No Books" description="Add books to the library catalogue above." />
        ) : (
          <div className="table-responsive">
            <table className="table table-sm mb-0">
              <thead><tr><th>Title</th><th>Author</th><th>ISBN</th><th>Copies</th></tr></thead>
              <tbody>
                {filteredBooks.map((b) => (
                  <tr key={b.id}>
                    <td>{b.title}</td>
                    <td>{b.author}</td>
                    <td className="small">{b.isbn ?? '—'}</td>
                    <td className="small">{b.copies.map((c) => `${c.accessionNumber} (${c.status})`).join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {(issuesQuery.data?.items.length ?? 0) > 0 && (
        <div className="card border-0 shadow-sm p-3">
          <h2 className="h5 mb-3">Circulation / Issues</h2>
          <div className="table-responsive">
            <table className="table table-sm mb-0">
              <thead>
                <tr>
                  <th>Book</th>
                  <th>Copy</th>
                  <th>Borrower</th>
                  <th>Due Date</th>
                  <th>Status</th>
                  {canUpdate && <th>Action</th>}
                </tr>
              </thead>
              <tbody>
                {issuesQuery.data!.items.map((iss) => (
                  <tr key={iss.id}>
                    <td>{iss.copy.book.title}</td>
                    <td><code>{iss.copy.accessionNumber}</code></td>
                    <td className="small">{iss.borrowerName ?? '—'}</td>
                    <td>{iss.dueDate.slice(0, 10)}</td>
                    <td>{iss.returnedAt ? `Returned (Fine: ₹${iss.fineAmount})` : 'Issued'}</td>
                    {canUpdate && (
                      <td>
                        {!iss.returnedAt && (
                          <button type="button" className="btn btn-sm btn-outline-primary py-0" onClick={() => returnCopy.mutate(iss.id)}>
                            Return
                          </button>
                        )}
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
