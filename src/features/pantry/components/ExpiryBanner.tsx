'use client';

import { AlertTriangle, ChefHat, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui';
import type { PantryItemDTO } from '../types';

interface Props {
  items: PantryItemDTO[];
  onUseItUp: () => void;
  onChef: () => void;
}

/** "3 items expire within 2 days" alert with the two ways to act on it. Renders nothing when everything is fine. */
export default function ExpiryBanner({ items, onUseItUp, onChef }: Props) {
  const soon = items.filter((i) => i.daysLeft >= 0 && i.daysLeft <= 2);
  const expired = items.filter((i) => i.daysLeft < 0);
  if (soon.length === 0 && expired.length === 0) return null;
  const names = soon.slice(0, 3).map((i) => i.name);

  return (
    <div role="status" className="mb-6 flex flex-col gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" aria-hidden />
        <div>
          {soon.length > 0 && (
            <p className="font-medium text-amber-900">
              {soon.length} {soon.length === 1 ? 'item expires' : 'items expire'} within 2 days
              <span className="font-normal text-amber-800">
                {' '}
                ({names.join(', ')}
                {soon.length > 3 ? ` and ${soon.length - 3} more` : ''})
              </span>
            </p>
          )}
          {expired.length > 0 && (
            <p className="text-sm text-red-800">
              {expired.length} past the date: check or discard {expired.slice(0, 2).map((i) => i.name).join(', ')}
              {expired.length > 2 ? '…' : ''}. Dates are estimates, so trust your nose and eyes.
            </p>
          )}
        </div>
      </div>
      {soon.length > 0 && (
        <div className="flex shrink-0 flex-wrap gap-2">
          <Button size="sm" onClick={onUseItUp} leftIcon={<Sparkles className="h-4 w-4" />}>
            Cook with them
          </Button>
          <Button size="sm" variant="outline" onClick={onChef} leftIcon={<ChefHat className="h-4 w-4" />}>
            Ask Leftover Chef
          </Button>
        </div>
      )}
    </div>
  );
}
