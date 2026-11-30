'use client';

import { ListChecks } from 'lucide-react';
import { ComingSoon } from '@/components/ui';

/** PLACEHOLDER (CONV) - the shopping-list feature owner replaces this page. */
export default function ShoppingListPage() {
  return (
    <ComingSoon
      title="Shopping List"
      description="Turn a meal plan or a set of recipes into a smart shopping list, grouped by aisle and aware of your pantry."
      icon={ListChecks}
      highlights={["One tap from plan to list","Items already in your pantry are skipped","Estimated cost in rupees"]}
    />
  );
}
