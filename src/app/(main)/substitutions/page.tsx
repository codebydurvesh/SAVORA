import type { Metadata } from 'next';
import { Suspense } from 'react';
import SubstitutionsPage from '@/features/substitutions/components/SubstitutionsPage';

export const metadata: Metadata = {
  title: 'Ingredient Substitution | SAVORA',
  description: 'Find safe, ranked ingredient swaps and transform any recipe to be vegan, gluten-free, dairy-free, nut-free or lighter.',
};

export default function Page() {
  return (
    <Suspense fallback={<div className="mx-auto max-w-6xl px-4 py-16 text-center text-savora-brown-400">Loading substitutions...</div>}>
      <SubstitutionsPage />
    </Suspense>
  );
}
