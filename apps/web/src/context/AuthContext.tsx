import { createContext, useContext, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { AuthMeResponse, DemoQuickSigninRole, LoginInput, SchoolMembershipSummary } from '@school-erp/contracts';
import { apiFetch, setCsrfToken } from '../api/client';

interface AuthContextValue {
  session: AuthMeResponse | null;
  activeMembership: SchoolMembershipSummary | null;
  isLoading: boolean;
  login: (input: LoginInput) => Promise<AuthMeResponse>;
  quickSignin: (role: DemoQuickSigninRole) => Promise<AuthMeResponse>;
  logout: (onAfterRequest?: () => void) => Promise<void>;
  switchSchool: (schoolId: string | null) => Promise<void>;
  hasPermission: (code: string) => boolean;
  isModuleEnabled: (moduleKey: string) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();

  const { data: session = null, isLoading } = useQuery<AuthMeResponse | null>({
    queryKey: ['auth', 'me'],
    queryFn: async () => {
      try {
        const me = await apiFetch<AuthMeResponse>('/api/v1/auth/me');
        setCsrfToken(me.csrfToken);
        return me;
      } catch {
        setCsrfToken(null);
        return null;
      }
    },
    retry: false,
    staleTime: 10_000,
    refetchOnWindowFocus: true,
  });

  const activeMembership =
    session?.memberships.find((m) => m.schoolId === session.activeSchoolId) ?? null;

  function acceptSession(me: AuthMeResponse): AuthMeResponse {
    setCsrfToken(me.csrfToken);
    queryClient.setQueryData(['auth', 'me'], me);
    return me;
  }

  async function login(input: LoginInput) {
    const me = await apiFetch<AuthMeResponse>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return acceptSession(me);
  }

  async function quickSignin(role: DemoQuickSigninRole) {
    const me = await apiFetch<AuthMeResponse>('/api/v1/auth/quick-signin', {
      method: 'POST',
      body: JSON.stringify({ role }),
    });
    return acceptSession(me);
  }

  async function logout(onAfterRequest?: () => void) {
    try {
      await apiFetch<void>('/api/v1/auth/logout', { method: 'POST' });
    } catch {
      // Clear local auth state even if the server session already expired or was revoked.
    } finally {
      onAfterRequest?.();
      // Yield a tick so React Router commits the /login transition before ProtectedShell sees session=null.
      await new Promise((resolve) => setTimeout(resolve, 0));
      setCsrfToken(null);
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'auth' });
      queryClient.setQueryData(['auth', 'me'], null);
    }
  }

  async function switchSchool(schoolId: string | null) {
    const me = await apiFetch<AuthMeResponse>('/api/v1/auth/switch-school', {
      method: 'POST',
      body: JSON.stringify({ schoolId }),
    });
    setCsrfToken(me.csrfToken);
    queryClient.setQueryData(['auth', 'me'], me);
    await queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'auth' });
  }

  function hasPermission(code: string) {
    if (!activeMembership) return false;
    return activeMembership.roles.includes('school_admin') || activeMembership.permissions.includes(code);
  }

  function isModuleEnabled(moduleKey: string) {
    if (!activeMembership) return false;
    return activeMembership.enabledModules.includes(moduleKey);
  }

  return (
    <AuthContext.Provider
      value={{ session, activeMembership, isLoading, login, quickSignin, logout, switchSchool, hasPermission, isModuleEnabled }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function formatRoleLabel(role: string): string {
  if (role === 'driver') return 'Transportation';
  if (role === 'school_admin') return 'School Administrator';
  return role.replace(/_/g, ' ');
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
