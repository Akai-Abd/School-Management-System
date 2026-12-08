import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AuthCardLayout } from './AuthCardLayout';

interface FaqItem {
  category: string;
  question: string;
  answer: string;
}

const FAQ_ITEMS: FaqItem[] = [
  {
    category: 'Sign-In & Security',
    question: 'How do I get an account or log in for the first time?',
    answer:
      'Accounts are created or invited by your School Administrator (under School Settings → Users & Admins). If invited, open the /accept-invite link within 7 days to set your name and password, then sign in on /login with your email and password.',
  },
  {
    category: 'Sign-In & Security',
    question: 'Why did my account get temporarily locked after failed attempts?',
    answer:
      'For brute-force protection, 5 failed password attempts within 15 minutes trigger a temporary login lockout. Wait 15 minutes or use Forgot password? to reset your password.',
  },
  {
    category: 'Sign-In & Security',
    question: 'How does Forgot Password work and how long is the link valid?',
    answer:
      'Click "Forgot password?" on the Sign In page and enter your email. A reset link (/reset-password?token=...) is generated and remains valid for 30 minutes.',
  },
  {
    category: 'Sign-In & Security',
    question: 'When does the Authenticator Code (6 digits) field appear?',
    answer:
      'If Two-Factor Authentication (TOTP MFA) is enabled on your account, submitting your email and password prompts for the 6-digit code from your authenticator app (or one of your saved recovery codes).',
  },
  {
    category: 'Sign-In & Security',
    question: 'Why are Quick Sign-In role buttons not visible on the login page?',
    answer:
      'Quick Sign-In buttons appear only when ENABLE_DEMO_QUICK_SIGNIN=true is enabled for demo/testing environments. In production, sign in using your email and password.',
  },
  {
    category: 'Roles & Permissions',
    question: 'What roles exist in Akai School Management System?',
    answer:
      'Akai includes 9 system roles — Superadmin (super_admin, SaaS platform scope), School Administrator (school_admin), Teacher (teacher), Parent (parent), Student (student), Accountant (accountant), Librarian (librarian), Transportation (driver), and Hostel Warden (hostel_warden) — plus unlimited Custom Roles created by School Admins.',
  },
  {
    category: 'Roles & Permissions',
    question: 'Why is a sidebar menu item or action button missing for a user?',
    answer:
      'Every feature requires BOTH (1) the module to be enabled in School Settings → Modules and (2) the user’s assigned role(s) to include the required module.action permission (for example, website.create to publish announcements or exams.publish to publish results).',
  },
  {
    category: 'Roles & Permissions',
    question: 'Why can a Teacher only see some students, or a Parent only their own children?',
    answer:
      'Record-level scoping restricts Teacher accounts to sections where they are assigned as Class Teacher or Subject Teacher, Parent accounts to children linked via StudentGuardian, and Student accounts to their own profile. Holding any broader staff or custom role lifts this restriction.',
  },
  {
    category: 'Roles & Permissions',
    question: 'Can Students view their own fee invoices and receipts?',
    answer:
      'Only if two conditions are met: the School Admin turns on "Student Fee View" (studentFeeViewEnabled) in School Settings AND the student role has fees.view permission. By default, student fee viewing is off and Parent accounts use fees.view.',
  },
  {
    category: 'Staff & HR',
    question: 'How do Departments and Designations work on the Staff page?',
    answer:
      'Departments (e.g., Science, Transport) and Designations (e.g., Senior Teacher, Driver) are two separate, independent catalogs managed under Staff Records. Both appear as dropdowns when registering or editing staff and display in the "Role / Dept" column.',
  },
  {
    category: 'Staff & HR',
    question: 'Why can I not delete a Department or Designation?',
    answer:
      'Akai blocks deleting a department or designation while it is still assigned to any active staff member. Reassign or clear it on those staff profiles first, then delete the badge.',
  },
  {
    category: 'Staff & HR',
    question: 'How do Staff login accounts and Payroll work?',
    answer:
      'Staff profiles and user login accounts are linked by matching email or from Users & Admins. Admins with staff.update can set salary structures, generate monthly payroll runs, download PDF payslips, and post payroll to Accounting (requires accounting.create).',
  },
  {
    category: 'Academics, Exams & Attendance',
    question: 'What is the difference between Examinations and Online Exams?',
    answer:
      'Examinations (/exams) manages scheduled school exams, subject marks entry, publishing results, and PDF/JSON report cards. Online Exams (/online-exams) lets teachers build Question Banks, launch timed online exam windows, let students take/submit attempts, and grade subjective answers.',
  },
  {
    category: 'Academics, Exams & Attendance',
    question: 'Who can approve student leave requests or correct attendance?',
    answer:
      'Marking attendance uses attendance.create, editing an existing attendance record uses attendance.update, and approving/rejecting leave requests requires attendance.approve (included by default for School Admin and Teacher).',
  },
  {
    category: 'Finance, Campus & Website',
    question: 'How do Fees and Double-Entry Accounting connect?',
    answer:
      'In Fees & Billing (/fees), accountants create fee types, structures, bulk/single invoices, collect payments, issue PDF receipts, reverse bounced payments, and approve refunds. In Accounting (/accounting), posting rules and Sync Financial Events automatically create balanced double-entry journals and update Trial Balance / P&L / Balance Sheet statements.',
  },
  {
    category: 'Finance, Campus & Website',
    question: 'How does the Public School Website work with Admissions?',
    answer:
      'Each school has a public portal at /public/<school-slug> managed under Website Manager (/website). Families can submit online admission applications and inquiries; staff with students.create can convert approved admission applications directly into enrolled student records.',
  },
  {
    category: 'Troubleshooting & Deployment',
    question: 'What does "Invalid request origin" or "Invalid or missing CSRF token" mean?',
    answer:
      'All state-changing API requests (POST, PATCH, PUT, DELETE) validate the browser Origin header against APP_ORIGIN on the API server plus an X-CSRF-Token tied to your active session. If you see "Invalid request origin", ensure the API’s APP_ORIGIN includes your exact site origin (comma-separated for multiple domains) without trailing slashes.',
  },
  {
    category: 'Troubleshooting & Deployment',
    question: 'What is the difference between SaaS mode and Standalone mode?',
    answer:
      'In SaaS mode, a Platform Superadmin (/platform) manages multiple schools, subscription plans, and support grants. In Standalone mode, the system serves a single school with optional offline ECDSA-signed license verification in School Settings.',
  },
];

export function FaqPage() {
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');

  const categories = ['All', ...new Set(FAQ_ITEMS.map((item) => item.category))];
  const q = search.trim().toLowerCase();

  const visibleItems = FAQ_ITEMS.filter((item) => {
    const matchesCategory = selectedCategory === 'All' || item.category === selectedCategory;
    if (!matchesCategory) return false;
    if (!q) return true;
    return (
      item.question.toLowerCase().includes(q) ||
      item.answer.toLowerCase().includes(q) ||
      item.category.toLowerCase().includes(q)
    );
  });

  return (
    <AuthCardLayout
      title="Frequently Asked Questions"
      subtitle="Answers on sign-in, roles, permissions, academics, finance, operations, and troubleshooting."
      wide
    >
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3 pb-3 border-bottom">
        <div className="d-flex flex-wrap gap-2">
          <Link to="/login" className="btn btn-sm btn-outline-primary">
            <i className="bi bi-arrow-left me-1" aria-hidden="true" />
            Back to Sign In
          </Link>
          <Link to="/guide" className="btn btn-sm btn-outline-secondary">
            <i className="bi bi-book me-1" aria-hidden="true" />
            User Guide &amp; Roles
          </Link>
        </div>
        <input
          type="search"
          className="form-control form-control-sm"
          style={{ maxWidth: 280 }}
          placeholder="Search FAQ..."
          aria-label="Search FAQ"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <div className="d-flex flex-wrap gap-1 mb-3">
        {categories.map((cat) => (
          <button
            key={cat}
            type="button"
            className={`btn btn-sm ${selectedCategory === cat ? 'btn-primary' : 'btn-outline-secondary'}`}
            onClick={() => setSelectedCategory(cat)}
          >
            {cat}
          </button>
        ))}
      </div>

      <div className="d-flex flex-column gap-2">
        {visibleItems.map((item, idx) => (
          <details key={item.question} className="border rounded p-3" open={Boolean(q) || idx === 0}>
            <summary className="fw-semibold small" style={{ cursor: 'pointer' }}>
              <span className="badge text-bg-light border me-2 fw-normal">{item.category}</span>
              {item.question}
            </summary>
            <p className="small text-muted mb-0 mt-2">{item.answer}</p>
          </details>
        ))}
        {visibleItems.length === 0 && (
          <div className="small text-muted border rounded p-3">No FAQ entries matched "{search}".</div>
        )}
      </div>
    </AuthCardLayout>
  );
}
