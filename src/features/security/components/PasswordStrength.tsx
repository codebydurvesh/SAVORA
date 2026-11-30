'use client';

import { Check, Circle } from 'lucide-react';
import { useMemo } from 'react';
import { STRENGTH_LABELS, evaluatePassword } from '@/lib/security/password-policy';
import { cn } from '@/lib/utils';

const BAR_COLORS = ['bg-red-400', 'bg-orange-400', 'bg-amber-400', 'bg-savora-green-400', 'bg-savora-green-600'];

/** Live strength meter + policy checklist for the sign-up form (pure client-side, same rules as the server). */
export default function PasswordStrength({ password, name, email }: { password: string; name?: string; email?: string }) {
  const result = useMemo(() => evaluatePassword(password, { name, email }), [password, name, email]);
  if (!password) {
    return <p className="mt-1.5 text-xs text-savora-brown-400">At least 10 characters; mix letters, numbers and symbols.</p>;
  }
  return (
    <div className="mt-2" data-testid="password-strength">
      <div className="flex gap-1" aria-hidden>
        {BAR_COLORS.map((color, i) => (
          <span key={color} className={cn('h-1.5 flex-1 rounded-full', i <= result.score ? color : 'bg-savora-beige-200')} />
        ))}
      </div>
      <p className="mt-1.5 text-xs font-medium text-savora-brown-600">
        {STRENGTH_LABELS[result.score]} <span className="sr-only">password</span>
      </p>
      <ul className="mt-1 space-y-0.5 text-xs">
        {result.checks.map((c) => (
          <li key={c.id} className={cn('flex items-center gap-1.5', c.ok ? 'text-savora-green-600' : 'text-savora-brown-400')}>
            {c.ok ? <Check className="h-3 w-3" aria-hidden /> : <Circle className="h-3 w-3" aria-hidden />}
            {c.label}
          </li>
        ))}
      </ul>
    </div>
  );
}
