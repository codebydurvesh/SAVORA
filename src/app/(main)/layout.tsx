import type { ReactNode } from 'react';
import Footer from '@/components/layout/Footer';
import Navbar from '@/components/layout/Navbar';
import GlobalAssistant from '@/features/cooking-assistant/components/GlobalAssistant';

/** Main layout: navbar + footer around every page, plus the floating cooking assistant slot. */
export default function MainLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-savora-cream">
      <Navbar />
      <main className="flex-1">{children}</main>
      <Footer />
      <GlobalAssistant />
    </div>
  );
}
