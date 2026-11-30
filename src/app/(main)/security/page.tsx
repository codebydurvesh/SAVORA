'use client';

import AdminGate from '@/features/security/components/AdminGate';
import SecurityDashboard from '@/features/security/components/SecurityDashboard';

/** Security Center (admin only). Middleware gates the page; AdminGate + `auth: 'admin'` on every API gate the data. */
export default function SecurityPage() {
  return (
    <AdminGate>
      <SecurityDashboard />
    </AdminGate>
  );
}
