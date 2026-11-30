'use client';

import { LogIn, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { buttonClasses } from '@/components/ui';
import { cn } from '@/lib/utils';

/** Shown instead of the AI chat to guests. Cook mode, timers, voice commands and the technique glossary still work without an account. */
export default function LoginPrompt({ className, compact }: { className?: string; compact?: boolean }) {
  const pathname = usePathname();
  const next = encodeURIComponent(pathname || '/assistant');
  return (
    <div className={cn('rounded-2xl border border-savora-beige-200 bg-savora-beige-50 p-4 text-center', className)} data-testid="assistant-login-prompt">
      <Sparkles className="mx-auto mb-2 h-6 w-6 text-savora-green-500" aria-hidden />
      <p className="font-serif text-lg font-semibold text-savora-brown-800">Log in to use the AI sous-chef</p>
      {!compact && <p className="mx-auto mt-1 max-w-sm text-sm text-savora-brown-500">It knows your recipe, your current step and your allergies. You can still use cook mode, timers and the technique lookup without an account.</p>}
      <Link href={`/login?next=${next}`} className={cn(buttonClasses('primary', 'sm'), 'mt-3 gap-2')}>
        <LogIn className="h-4 w-4" aria-hidden /> Log in
      </Link>
    </div>
  );
}
