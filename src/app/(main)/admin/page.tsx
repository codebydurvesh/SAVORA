'use client';

import { Suspense } from 'react';
import { Spinner } from '@/components/ui';
import AdminDashboard from '@/features/admin/components/AdminDashboard';
import AdminGate from '@/features/security/components/AdminGate';

/**
 * Admin Panel (admin only). Middleware gates the page; AdminGate + `auth: 'admin'` on every `/api/admin/**` route gate the data.
 * The Suspense boundary is required because the dashboard reads `useSearchParams` (the active tab lives in `?tab=`).
 */
export default function AdminPage() {
  return (
    <AdminGate area="admin panel">
      <Suspense
        fallback={
          <div className="flex min-h-[50vh] items-center justify-center">
            <Spinner size="lg" />
          </div>
        }
      >
        <AdminDashboard />
      </Suspense>
    </AdminGate>
  );
}
