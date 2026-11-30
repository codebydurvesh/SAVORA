import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Spinner } from '@/components/ui';
import DiscoverClient from '@/features/recommendations/components/DiscoverClient';

export const metadata: Metadata = {
  title: 'Discover',
  description: 'Recipe picks tuned to your taste, your pantry and your mood, with an AI Chef that invents new dishes.',
};

/** /discover is public (guests see trending); AI features and personalisation unlock after login. */
export default function DiscoverPage() {
  return (
    <Suspense
      fallback={
        <div className="flex justify-center py-24">
          <Spinner size="lg" />
        </div>
      }
    >
      <DiscoverClient />
    </Suspense>
  );
}
