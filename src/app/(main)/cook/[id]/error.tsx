'use client';

import { ChefHat } from 'lucide-react';
import Link from 'next/link';
import { Button, EmptyState, buttonClasses } from '@/components/ui';

/** Error boundary for cook mode (database hiccup, unexpected data). */
export default function CookError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-savora-cream px-4">
      <EmptyState
        icon={ChefHat}
        title="Cook mode could not start"
        description="Something went wrong while loading this recipe. Try again, or go back to the recipe page."
        action={
          <div className="flex justify-center gap-3">
            <Button onClick={reset}>Try again</Button>
            <Link href="/recipes" className={buttonClasses('outline', 'md')}>Browse recipes</Link>
          </div>
        }
      />
    </div>
  );
}
