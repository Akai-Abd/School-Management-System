import { describe, expect, it, vi } from 'vitest';
import type { AuthMeResponse } from '@school-erp/contracts';
import { apiFetch, getCsrfToken, setCsrfToken } from '../src/api/client';
import { getVisibleNavGroups, resolveNavKey, resolvePageTitle } from '../src/components/AppLayout';
import { applyTheme, resolveTheme, THEME_STORAGE_KEY } from '../src/components/ThemeToggle';
import { resolvePostLoginPath } from '../src/features/auth/LoginPage';
import { buildPlatformDashboardCards } from '../src/features/dashboard/DashboardPage';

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
    expect(resolvePageTitle(resolveNavKey('/platform', '?tab=plans'))).toBe('Subscription Plans');
    expect(resolvePageTitle(resolveNavKey('/platform', '?tab=licenses'))).toBe('Licenses & WhatsApp');
    expect(resolvePageTitle(resolveNavKey('/platform', '?tab=audit'))).toBe('Platform Audit Logs');
    expect(resolvePageTitle(resolveNavKey('/unknown-path', ''))).toBe('Page');
  });

  it('should show only Platform tabs (and no school tabs) for SaaS superadmin without active school', () => {
    const groups = getVisibleNavGroups({
      isSaasAdmin: true,
      hasPermission: () => false,
      isModuleEnabled: () => false,
    });
    expect(groups.map((g) => g.section)).toEqual(['Overview', 'Platform']);
    expect(groups.flatMap((g) => g.items.map((i) => i.to))).toEqual([
      '/',
      '/platform',
      '/platform?tab=plans',
      '/platform?tab=licenses',
      '/platform?tab=audit',
    ]);
  });

  it('should compute Superadmin dashboard cards from platform schools, grants, and plans', () => {
    const cards = buildPlatformDashboardCards(
      [
        { id: 's1', status: 'active', usage: { students: 120, staff: 15 }, subscription: { status: 'active' } },
        { id: 's2', status: 'suspended', usage: { students: 30, staff: 5 }, subscription: { status: 'past_due' } },
      ],
      [{ id: 'g1' }],
      [
        { id: 'p1', isActive: true },
        { id: 'p2', isActive: false },
      ],
    );
    const byLabel = new Map(cards.map((c) => [c.label, c]));
    expect(byLabel.get('Total Schools')?.value).toBe('2');
    expect(byLabel.get('Active Subscriptions')?.value).toBe('1');
    expect(byLabel.get('Past Due / Cancelled')?.value).toBe('1');
    expect(byLabel.get('Platform Students')?.value).toBe('150');
    expect(byLabel.get('Platform Staff')?.value).toBe('20');
    expect(byLabel.get('Support Grants')?.value).toBe('1');
    expect(byLabel.get('Subscription Plans')?.value).toBe('1');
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
