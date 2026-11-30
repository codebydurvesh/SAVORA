'use client';

import { cn } from '@/lib/utils';

/** Horizontally scrolling chips that send a ready-made question. */
export default function QuickPrompts({
  prompts,
  onPick,
  disabled,
  className,
}: {
  prompts: string[];
  onPick: (prompt: string) => void;
  disabled?: boolean;
  className?: string;
}) {
  if (prompts.length === 0) return null;
  return (
    <div className={cn('scrollbar-hide flex gap-2 overflow-x-auto pb-1', className)} role="list" aria-label="Suggested questions">
      {prompts.map((p) => (
        <button
          key={p}
          type="button"
          role="listitem"
          disabled={disabled}
          onClick={() => onPick(p)}
          className="shrink-0 rounded-full border border-savora-beige-300 bg-white px-3.5 py-1.5 text-sm text-savora-brown-600 transition-colors hover:border-savora-green-300 hover:bg-savora-green-50 hover:text-savora-green-700 disabled:opacity-50"
        >
          {p}
        </button>
      ))}
    </div>
  );
}
