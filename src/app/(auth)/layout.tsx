'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, type ReactNode } from 'react';
import { Spinner } from '@/components/ui';
import { useAuth } from '@/contexts/AuthContext';
import { safeNextPath } from '@/lib/utils';

function AuthGate({ children }: { children: ReactNode }) {
  const { isAuthenticated, loading } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();

  // Already signed in -> go where the user was heading (or home).
  useEffect(() => {
    if (!loading && isAuthenticated) router.replace(safeNextPath(searchParams.get('next')));
  }, [loading, isAuthenticated, router, searchParams]);

  // Show the form while the session check is still running (logged-out visitors should not wait for it);
  // once we know the user is signed in, show a spinner while the redirect happens.
  if (!loading && isAuthenticated) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-savora-cream">
        <Spinner size="lg" />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-savora-cream bg-grid px-4 py-12">{children}</div>
  );
}

/** Auth layout for login / signup: clean and minimal, no navbar. */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-savora-cream">
          <Spinner size="lg" />
        </div>
      }
    >
      <AuthGate>{children}</AuthGate>
    </Suspense>
  );
}
