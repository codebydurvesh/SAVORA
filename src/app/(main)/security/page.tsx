'use client';

import { ShieldCheck } from 'lucide-react';
import { ComingSoon, Spinner } from '@/components/ui';
import { useRequireAuth } from '@/hooks/useRequireAuth';

/** PLACEHOLDER (CONV) - the security owner (SEC) replaces this page. Admin only. */
export default function SecurityPage() {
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

  return (
    <ComingSoon
      title="Security Center"
      description="Audit log, live threat feed and the attack simulator for SAVORA."
      icon={ShieldCheck}
      highlights={['Security event log with severity filters', 'One-click attack simulation reports', 'Rate-limit and lockout insights']}
    />
  );
}
