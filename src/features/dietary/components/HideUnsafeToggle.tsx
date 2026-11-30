'use client';

import { ShieldCheck } from 'lucide-react';
import { useId } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { cn } from '@/lib/utils';
import { hasConstraints } from '../lib/profile';

/**
 * "Hide recipes unsafe for me" checkbox for the Recipes list filter bar. Renders nothing for guests and for profiles without
 * any diet, allergen, intolerance or dislike (there is nothing to filter on).
 *
 * Usage in `src/app/(main)/recipes/page.tsx` (wired in Phase D together with `GET /api/recipes?safeFor=me`):
 *   const [hide, setHide] = useState(false);
 *   <HideUnsafeToggle value={hide} onChange={setHide} />
 *   // and add `safeFor: hide ? 'me' : undefined` to the list query params.
 * The server side is `getSafeFilterForUser(userId)` in `@/features/dietary/server/queries`.
 */
export default function HideUnsafeToggle({ value, onChange, className }: { value: boolean; onChange: (next: boolean) => void; className?: string }) {
  const { user } = useAuth();
  const id = useId();
  if (!user || !hasConstraints(user.profile)) return null;
  return (
    <label htmlFor={id} className={cn('inline-flex cursor-pointer select-none items-center gap-2 rounded-xl border border-savora-beige-300 bg-white px-4 py-3 text-sm text-savora-brown-700', value && 'border-savora-green-400 bg-savora-green-50', className)}>
      <input id={id} type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 rounded border-savora-beige-400 accent-savora-green-600" />
      <ShieldCheck className="h-4 w-4 text-savora-green-600" aria-hidden />
      Hide recipes unsafe for me
    </label>
  );
}
