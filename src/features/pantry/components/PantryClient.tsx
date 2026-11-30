'use client';

import { BarChart3, ChefHat, Refrigerator, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { PageHeader, Spinner, Tabs, type TabItem } from '@/components/ui';
import { useRequireAuth } from '@/hooks/useRequireAuth';
import { usePantryItems } from '../hooks/usePantry';
import ChefTab from './ChefTab';
import InsightsTab from './InsightsTab';
import InventoryTab from './InventoryTab';
import UseItUpTab from './UseItUpTab';

const TABS: TabItem[] = [
  { id: 'inventory', label: 'My pantry', icon: <Refrigerator className="h-4 w-4" aria-hidden /> },
  { id: 'use-it-up', label: 'Use It Up', icon: <Sparkles className="h-4 w-4" aria-hidden /> },
  { id: 'chef', label: 'Leftover Chef', icon: <ChefHat className="h-4 w-4" aria-hidden /> },
  { id: 'insights', label: 'Insights', icon: <BarChart3 className="h-4 w-4" aria-hidden /> },
];

/** /pantry: smart inventory, rescue recipes, AI Leftover Chef and waste insights. Redirects to /login when signed out. */
export default function PantryClient() {
  const { ready } = useRequireAuth();
  const [tab, setTab] = useState('inventory');
  const { data: items, error, isLoading, mutate } = usePantryItems(ready);

  if (!ready) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Spinner size="lg" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
      <PageHeader title="Pantry" description="Know what you have, cook it before it spoils, and see how much you save." />
      <Tabs tabs={TABS} active={tab} onChange={setTab} ariaLabel="Pantry sections" className="mb-8" />

      {tab === 'inventory' && (
        <InventoryTab items={items} loading={isLoading} error={error} onRetry={() => mutate()} onUseItUp={() => setTab('use-it-up')} onChef={() => setTab('chef')} />
      )}
      {tab === 'use-it-up' && <UseItUpTab onGoInventory={() => setTab('inventory')} />}
      {tab === 'chef' && <ChefTab items={items} loading={isLoading} onGoInventory={() => setTab('inventory')} />}
      {tab === 'insights' && <InsightsTab onGoInventory={() => setTab('inventory')} />}
    </div>
  );
}
