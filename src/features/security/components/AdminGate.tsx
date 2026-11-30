'use client';

import { ShieldCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import { Spinner } from '@/components/ui';
import { useRequireAuth } from '@/hooks/useRequireAuth';

/**
 * Client-side admin gate for the Security Center. The middleware already stopped visitors without any session (and
 * non-admin access tokens); this covers an expired access token (the first `/auth/me` call refreshes it silently) and
 * revoked sessions. It is a convenience only: every `/api/security/**` route enforces `auth: 'admin'` on its own.
 */
export default function AdminGate({ children }: { children: ReactNode }) {
  const { user, ready } = useRequireAuth();

  if (!ready) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Spinner size="lg" />
      </div>
    );
  }

  if (user?.role !== 'admin') {
    return (
      <div className="mx-auto max-w-xl px-4 py-24 text-center">
        <ShieldCheck className="mx-auto mb-6 h-16 w-16 text-savora-brown-300" aria-hidden />
        <h1 className="mb-2 text-2xl font-serif font-bold text-savora-brown-800">Admins only</h1>
        <p className="text-savora-brown-500">You need an administrator account to view the security center.</p>
      </div>
    );
  }

  return <>{children}</>;
}
