import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ThemeToggle } from '../../components/ThemeToggle';

interface AuthCardLayoutProps {
  title: string;
  subtitle: string;
  narrow?: boolean;
  wide?: boolean;
  split?: boolean;
  children: ReactNode;
}

const AUTH_HIGHLIGHTS = [
  { icon: 'bi-mortarboard text-primary', title: 'Academics', text: 'Sessions, attendance, timetable, exams, and homework.' },
  { icon: 'bi-receipt text-info', title: 'Finance & Fee Automation', text: 'Invoicing, receipts, reminders, and double-entry ledger.' },
  { icon: 'bi-buildings text-success', title: 'Multi-Campus Portal', text: 'Library, transport, hostel, and role-based access control.' },
];

export function AuthCardLayout({ title, subtitle, narrow = false, wide = false, split = false, children }: AuthCardLayoutProps) {
  const cardBody = (
    <>
      <ThemeToggle className="auth-theme-toggle" />
      <div className={`auth-brand${split ? ' text-start d-lg-none' : ''}`}>
        <img src="/assets/images/logo.svg" alt="Akai logo" />
        <div className="auth-name">Akai</div>
        <div className="auth-tag">Complete School Management System</div>
      </div>

      <h1 className="auth-title">{title}</h1>
      <p className="auth-sub">{subtitle}</p>

      {children}

      <div className="auth-footer">
        <div className="d-flex flex-wrap justify-content-center gap-3">
          <Link to="/login" style={{ color: 'var(--primary)', fontWeight: 600 }}>Sign In</Link>
          <Link to="/guide" style={{ color: 'var(--primary)', fontWeight: 600 }}>User Guide &amp; Roles</Link>
          <Link to="/faq" style={{ color: 'var(--primary)', fontWeight: 600 }}>FAQ</Link>
          <a href="/public" style={{ color: 'var(--primary)', fontWeight: 600 }}>
            Visit Public School Website
          </a>
        </div>
        <div className="mt-1">&copy; {new Date().getFullYear()} Abdurrahman. All rights reserved.</div>
      </div>
    </>
  );

  return (
    <div className="auth-body">
      <div className={`auth-card${narrow ? ' auth-narrow' : ''}${wide ? ' auth-wide' : ''}${split ? ' auth-split' : ''}`}>
        {split ? (
          <>
            <aside className="auth-aside">
              <div className="d-flex align-items-center gap-3">
                <img src="/assets/images/logo.svg" alt="Akai logo" width={44} height={44} />
                <div>
                  <div className="fw-bold fs-5">Akai</div>
                  <div className="small text-muted">School Management System</div>
                </div>
              </div>
              <div>
                <span className="badge text-bg-info mb-2">Institutional Portal</span>
                <h2 className="h4 fw-bold mb-2">Unified Academic &amp; Operational Control</h2>
                <p className="small text-muted mb-0">
                  Built for school administrators, faculty, students, and parents to oversee campuses with clarity.
                </p>
              </div>
              <div className="d-flex flex-column gap-2">
                {AUTH_HIGHLIGHTS.map((item) => (
                  <div className="auth-feature" key={item.title}>
                    <i className={`bi ${item.icon}`} aria-hidden="true" />
                    <div>
                      <div className="fw-semibold small">{item.title}</div>
                      <div className="text-muted" style={{ fontSize: '.74rem' }}>{item.text}</div>
                    </div>
                  </div>
                ))}
              </div>
            </aside>
            <div className="auth-main">{cardBody}</div>
          </>
        ) : (
          cardBody
        )}
      </div>
    </div>
  );
}
