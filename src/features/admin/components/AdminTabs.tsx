'use client';

import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface AdminTabItem {
  id: string;
  label: string;
  /** shown instead of `label` below the `sm` breakpoint (keeps four tabs inside a 375 px screen) */
  shortLabel?: string;
  icon?: ReactNode;
}

export interface AdminTabsProps {
  tabs: AdminTabItem[];
  active: string;
  onChange: (id: string) => void;
  /** prefix of each button's id / data-testid: `<idPrefix>-<tab id>` (panels are `aria-labelledby` it) */
  idPrefix?: string;
  ariaLabel?: string;
  className?: string;
}

/**
 * Same look as `components/ui/Tabs`, with what the shared one lacks: a `data-testid` per tab, `aria-controls`, and arrow-key
 * navigation (roving tabindex). Controlled: render the panel yourself with `id="<idPrefix>-panel-<id>"`.
 */
export default function AdminTabs({ tabs, active, onChange, idPrefix = 'admin-tab', ariaLabel = 'Sections', className }: AdminTabsProps) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = tabs.length - 1;
    const next = e.key === 'ArrowRight' ? (index === last ? 0 : index + 1) : e.key === 'ArrowLeft' ? (index === 0 ? last : index - 1) : e.key === 'Home' ? 0 : e.key === 'End' ? last : -1;
    if (next < 0) return;
    e.preventDefault();
    onChange(tabs[next].id);
    refs.current[next]?.focus();
  };

  return (
    <div role="tablist" aria-label={ariaLabel} className={cn('flex gap-1 overflow-x-auto rounded-xl bg-savora-beige-100 p-1 scrollbar-hide', className)}>
      {tabs.map((tab, i) => {
        const selected = tab.id === active;
        return (
          <button
            key={tab.id}
            ref={(el) => {
              refs.current[i] = el;
            }}
            id={`${idPrefix}-${tab.id}`}
            data-testid={`${idPrefix}-${tab.id}`}
            role="tab"
            type="button"
            aria-selected={selected}
            aria-controls={`${idPrefix}-panel-${tab.id}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.id)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={cn(
              'flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 sm:px-4 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-savora-green-400',
              selected ? 'bg-white text-savora-green-700 shadow-soft' : 'text-savora-brown-500 hover:text-savora-brown-700'
            )}
          >
            {tab.icon && <span className="hidden sm:inline-flex">{tab.icon}</span>}
            {tab.shortLabel ? (
              <>
                <span className="sm:hidden">{tab.shortLabel}</span>
                <span className="hidden sm:inline">{tab.label}</span>
              </>
            ) : (
              tab.label
            )}
          </button>
        );
      })}
    </div>
  );
}
