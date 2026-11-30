'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ApiClientError, UNAUTHORIZED_EVENT, apiFetch, hasSessionHint } from '@/lib/client/api';
import type { AuthUser } from '@/types/user';

interface AuthContextValue {
  user: AuthUser | null;
  /** true until the first /api/auth/me check has finished */
  loading: boolean;
  error: string | null;
  isAuthenticated: boolean;
  /** `extra` fields (e.g. a honeypot) are sent along in the request body */
  login: (email: string, password: string, extra?: Record<string, unknown>) => Promise<AuthUser>;
  register: (name: string, email: string, password: string, extra?: Record<string, unknown>) => Promise<AuthUser>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<AuthUser | null>;
  toggleFavorite: (recipeId: string) => Promise<string[]>;
  isFavorite: (recipeId: string) => boolean;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function messageOf(err: unknown, fallback: string): string {
  return err instanceof ApiClientError || err instanceof Error ? err.message || fallback : fallback;
}

/** Cookie based auth state. The httpOnly cookies are managed by the server; we only hold the user profile. */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refreshUser = useCallback(async (): Promise<AuthUser | null> => {
    try {
      const data = await apiFetch<{ user: AuthUser }>('/auth/me');
      setUser(data.user);
      return data.user;
    } catch {
      setUser(null);
      return null;
    }
  }, []);

  // Check the session on mount - but only when the session hint cookie says one may exist (guests make no API call at all).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (hasSessionHint()) await refreshUser();
      if (!cancelled) setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshUser]);

  // A request somewhere failed to refresh the session -> we are logged out.
  useEffect(() => {
    const onUnauthorized = () => setUser(null);
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }, []);

  const login = useCallback(async (email: string, password: string, extra?: Record<string, unknown>) => {
    try {
      setError(null);
      const data = await apiFetch<{ user: AuthUser }>('/auth/login', {
        method: 'POST',
        body: { ...extra, email, password },
      });
      setUser(data.user);
      return data.user;
    } catch (err) {
      setError(messageOf(err, 'Login failed'));
      throw err;
    }
  }, []);

  const register = useCallback(async (name: string, email: string, password: string, extra?: Record<string, unknown>) => {
    try {
      setError(null);
      const data = await apiFetch<{ user: AuthUser }>('/auth/register', {
        method: 'POST',
        body: { ...extra, name, email, password },
      });
      setUser(data.user);
      return data.user;
    } catch (err) {
      setError(messageOf(err, 'Registration failed'));
      throw err;
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiFetch('/auth/logout', { method: 'POST' });
    } catch (err) {
      // Even if the API call fails, clear local state.
      console.error('Logout error:', err);
    } finally {
      setUser(null);
    }
  }, []);

  const toggleFavorite = useCallback(async (recipeId: string) => {
    try {
      const data = await apiFetch<{ favorites: string[] }>(`/auth/favorites/${recipeId}`, { method: 'POST' });
      setUser((prev) => (prev ? { ...prev, favorites: data.favorites } : prev));
      return data.favorites;
    } catch (err) {
      setError(messageOf(err, 'Failed to update favorites'));
      throw err;
    }
  }, []);

  const isFavorite = useCallback(
    (recipeId: string) => Boolean(user?.favorites?.some((id) => String(id) === recipeId)),
    [user]
  );

  const clearError = useCallback(() => setError(null), []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      error,
      isAuthenticated: !!user,
      login,
      register,
      logout,
      refreshUser,
      toggleFavorite,
      isFavorite,
      clearError,
    }),
    [user, loading, error, login, register, logout, refreshUser, toggleFavorite, isFavorite, clearError]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider');
  return ctx;
}

export default AuthContext;
