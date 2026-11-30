'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useAuth } from '@/contexts/AuthContext';

/**
 * For pages that need a logged-in user (middleware already blocks users without any session cookie; this
 * covers expired / revoked sessions). Redirects to /login?next=<current path> once the auth check finished.
 * Returns the auth state so the page can render a spinner until `ready` is true.
 */
export function useRequireAuth(options: { enabled?: boolean } = {}) {
  const enabled = options.enabled ?? true;
  const auth = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (enabled && !auth.loading && !auth.user) {
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    }
  }, [enabled, auth.loading, auth.user, router, pathname]);

  return { ...auth, ready: !auth.loading && !!auth.user };
}

export default useRequireAuth;
