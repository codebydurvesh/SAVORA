import type { Metadata } from 'next';
import { Suspense } from 'react';
import ListSkeleton from '@/features/shopping-list/components/ListSkeleton';
import ShoppingListPage from '@/features/shopping-list/components/ShoppingListPage';

export const metadata: Metadata = { title: 'Shopping List' };

/** `/shopping-list?list=<id>`. The Suspense boundary is required because the page reads `useSearchParams`. */
export default function Page() {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <ShoppingListPage />
    </Suspense>
  );
}
