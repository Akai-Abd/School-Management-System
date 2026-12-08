import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useSearchParams } from 'react-router-dom';
import { acceptInviteSchema, type AcceptInviteInput } from '@school-erp/contracts';
import { ApiClientError, apiFetch } from '../../api/client';
import { AuthCardLayout } from './AuthCardLayout';

export function AcceptInvitePage() {
  const [searchParams] = useSearchParams();
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<AcceptInviteInput>({
    resolver: zodResolver(acceptInviteSchema),
    defaultValues: { token: searchParams.get('token') ?? '' },
  });

  async function onSubmit(values: AcceptInviteInput) {
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ message: string }>('/api/v1/auth/accept-invite', {
        method: 'POST',
        body: JSON.stringify(values),
      });
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to accept invitation');
    }
  }

  return (
    <AuthCardLayout
      title="Accept Invitation"
      subtitle="Complete your account setup and choose a password (minimum 10 characters)."
      narrow
    >
      {notice && (
        <div className="alert alert-success py-2 small">
          {notice} <Link to="/login" className="alert-link ms-1">Sign In</Link>
        </div>
      )}
      {error && <div className="alert alert-danger py-2 small">{error}</div>}

      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <div className="mb-3">
          <label htmlFor="ai-token" className="form-label small fw-semibold">Invitation Token</label>
          <div className="input-group">
            <span className="input-group-text"><i className="bi bi-key" aria-hidden="true" /></span>
            <input
              id="ai-token"
              type="text"
              placeholder="Paste invitation token"
              className={`form-control ${errors.token ? 'is-invalid' : ''}`}
              {...register('token')}
            />
            {errors.token && <div className="invalid-feedback">{errors.token.message}</div>}
          </div>
        </div>

        <div className="mb-3">
          <label htmlFor="ai-fullname" className="form-label small fw-semibold">Full Name</label>
          <div className="input-group">
            <span className="input-group-text"><i className="bi bi-person" aria-hidden="true" /></span>
            <input
              id="ai-fullname"
              type="text"
              placeholder="Your full name"
              className={`form-control ${errors.fullName ? 'is-invalid' : ''}`}
              {...register('fullName')}
            />
            {errors.fullName && <div className="invalid-feedback">{errors.fullName.message}</div>}
          </div>
        </div>

        <div className="mb-3">
          <label htmlFor="ai-password" className="form-label small fw-semibold">Password</label>
          <div className="input-group">
            <span className="input-group-text"><i className="bi bi-lock" aria-hidden="true" /></span>
            <input
              id="ai-password"
              type={showPassword ? 'text' : 'password'}
              placeholder="Minimum 10 characters"
              autoComplete="new-password"
              style={{ borderTopRightRadius: 0, borderBottomRightRadius: 0 }}
              className={`form-control ${errors.password ? 'is-invalid' : ''}`}
              {...register('password')}
            />
            <button
              type="button"
              className="btn btn-outline-secondary"
              style={{ borderTopRightRadius: 11, borderBottomRightRadius: 11, borderColor: 'var(--border)' }}
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              tabIndex={-1}
            >
              <i className={`bi ${showPassword ? 'bi-eye-slash' : 'bi-eye'}`} aria-hidden="true" />
            </button>
            {errors.password && <div className="invalid-feedback">{errors.password.message}</div>}
          </div>
        </div>

        <button type="submit" className="btn btn-auth" disabled={isSubmitting}>
          {isSubmitting ? 'Activating Account...' : 'Activate Account'}
        </button>
      </form>

      <div className="auth-links mt-3">
        <Link to="/login">
          <i className="bi bi-arrow-left me-1" aria-hidden="true" />
          Back to Sign In
        </Link>
      </div>
    </AuthCardLayout>
  );
}
