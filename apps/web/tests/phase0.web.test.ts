import { describe, expect, it, vi } from 'vitest';
import type { AuthMeResponse } from '@school-erp/contracts';
import { apiFetch, getCsrfToken, setCsrfToken } from '../src/api/client';
import { resolveNavKey, resolvePageTitle } from '../src/components/AppLayout';
import { applyTheme, resolveTheme, THEME_STORAGE_KEY } from '../src/components/ThemeToggle';
import { resolvePostLoginPath } from '../src/features/auth/LoginPage';

describe('Web API client', () => {
  it('should attach X-CSRF-Token on mutating requests and omit on GET', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ok: true }),
    });
    vi.stubGlobal('fetch', fetchMock);

    setCsrfToken('csrf-abc');
    expect(getCsrfToken()).toBe('csrf-abc');

    await apiFetch('/api/v1/auth/me');
    const getHeaders = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(getHeaders.get('X-CSRF-Token')).toBeNull();

    await apiFetch('/api/v1/auth/logout', { method: 'POST' });
    const postHeaders = new Headers(fetchMock.mock.calls[1]?.[1]?.headers);
    expect(postHeaders.get('X-CSRF-Token')).toBe('csrf-abc');

    vi.unstubAllGlobals();
  });
});

describe('Theme helpers', () => {
  it('should resolve stored preference before system preference and apply data-bs-theme', () => {
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme(null, true)).toBe('dark');
    expect(resolveTheme('invalid', false)).toBe('light');

    const root = { dataset: {} } as unknown as HTMLElement;
    const setItem = vi.fn();
    applyTheme('dark', root, { setItem });
    expect(root.dataset.bsTheme).toBe('dark');
    expect(setItem).toHaveBeenCalledWith(THEME_STORAGE_KEY, 'dark');
  });
});

describe('Navigation and post-login routing', () => {
  it('should resolve page titles even when a route is hidden from the sidebar', () => {
    expect(resolvePageTitle(resolveNavKey('/', ''))).toBe('Dashboard');
    expect(resolvePageTitle(resolveNavKey('/settings', ''))).toBe('School Settings');
    expect(resolvePageTitle(resolveNavKey('/settings', '?tab=billing'))).toBe('Subscription');
    expect(resolvePageTitle(resolveNavKey('/settings', '?tab=audit'))).toBe('Audit Logs');
    expect(resolvePageTitle(resolveNavKey('/platform', ''))).toBe('Schools');
    expect(resolvePageTitle(resolveNavKey('/unknown-path', ''))).toBe('Page');
  });

  it('should route SaaS superadmins to /platform and school users to /', () => {
    const baseSession: AuthMeResponse = {
      user: { id: 'u1', email: 'a@school.local', fullName: 'Admin', isPlatformAdmin: true, mfaEnabled: false },
      activeSchoolId: 's1',
      memberships: [],
      csrfToken: 'csrf',
      appMode: 'saas',
    };

    expect(resolvePostLoginPath(baseSession, 'super_admin')).toBe('/platform');
    expect(resolvePostLoginPath({ ...baseSession, activeSchoolId: null })).toBe('/platform');
    expect(resolvePostLoginPath({ ...baseSession, appMode: 'standalone' }, 'super_admin')).toBe('/');
    expect(resolvePostLoginPath({ ...baseSession, user: { ...baseSession.user, isPlatformAdmin: false } }, 'school_admin')).toBe('/');
  });
});
