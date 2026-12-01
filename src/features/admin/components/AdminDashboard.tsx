'use client';

import { BookOpen, LayoutDashboard, ShoppingCart, ShieldCheck, Users } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback } from 'react';
import { Badge, PageHeader } from '@/components/ui';
import AdminTabs, { type AdminTabItem } from './AdminTabs';
import CartTab from './CartTab';
import OverviewTab from './OverviewTab';
import RecipesTab from './RecipesTab';
import UsersTab from './UsersTab';

export const ADMIN_TABS = ['overview', 'users', 'recipes', 'cart'] as const;
export type AdminTab = (typeof ADMIN_TABS)[number];

/** `?tab=` value -> a known tab (anything else, including attacker-supplied junk, falls back to the overview). */
export function parseTab(raw: string | null | undefined): AdminTab {
  return (ADMIN_TABS as readonly string[]).includes(raw ?? '') ? (raw as AdminTab) : 'overview';
}

const TAB_ITEMS: AdminTabItem[] = [
  { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="h-4 w-4" aria-hidden /> },
  { id: 'users', label: 'Users', icon: <Users className="h-4 w-4" aria-hidden /> },
  { id: 'recipes', label: 'Recipes', icon: <BookOpen className="h-4 w-4" aria-hidden /> },
  { id: 'cart', label: 'Cart analytics', shortLabel: 'Cart', icon: <ShoppingCart className="h-4 w-4" aria-hidden /> },
];

/** Admin Panel: header, the four tabs (mirrored in `?tab=` so a reload or shared link lands on the same tab) and the active panel. */
export default function AdminDashboard() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const tab = parseTab(params.get('tab'));

  const go = useCallback(
    (id: string) => {
      const next = new URLSearchParams(params.toString());
      next.set('tab', id);
      router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    },
    [params, pathname, router]
  );

  return (
    <div data-testid="admin-page" className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <PageHeader
        title="Admin Panel"
        description="Users, recipes and what shoppers do in the store."
        badge={
          <Badge variant="green" size="md">
            <ShieldCheck className="h-4 w-4" aria-hidden /> Administrator
          </Badge>
        }
      />
      <AdminTabs tabs={TAB_ITEMS} active={tab} onChange={go} ariaLabel="Admin sections" className="mb-6" />
      <div role="tabpanel" id={`admin-tab-panel-${tab}`} aria-labelledby={`admin-tab-${tab}`} tabIndex={0} className="outline-none">
        {tab === 'overview' && <OverviewTab onNavigate={go} />}
        {tab === 'users' && <UsersTab />}
        {tab === 'recipes' && <RecipesTab />}
        {tab === 'cart' && <CartTab />}
      </div>
    </div>
  );
}
