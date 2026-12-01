import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button, SmartImage } from '@/components/ui';
import { cn } from '@/lib/utils';
import { safeImageSrc } from '../lib/format';

/**
 * Presentational building blocks shared by the admin tabs. Everything here is props-only (no SWR, no auth, no toasts)
 * so it renders on the server in tests. Strings that reach these components are attacker-controlled (user names, recipe
 * titles ...): they are only ever used as React text children or `alt` / `title` props, never as markup or URLs.
 */

/** Loading placeholder block; `label` is what assistive tech announces. */
export function Skeleton({ className, label = 'Loading' }: { className?: string; label?: string }) {
  return <div role="status" aria-label={label} aria-busy="true" className={cn('animate-pulse rounded-xl bg-savora-beige-100', className)} />;
}

/** A stack of skeleton rows announced once (the pulsing bars themselves are hidden from assistive tech). */
export function SkeletonRows({ rows = 5, className, label = 'Loading' }: { rows?: number; className?: string; label?: string }) {
  return (
    <div role="status" aria-label={label} aria-busy="true" data-testid="admin-loading" className={cn('space-y-3', className)}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} aria-hidden className="h-14 animate-pulse rounded-xl bg-savora-beige-100" />
      ))}
    </div>
  );
}

/** Inline error with a Retry button. `message` is the server's (or network) message, rendered as text. */
export function ErrorState({ title = 'Could not load this section', message, onRetry }: { title?: string; message: string; onRetry?: () => void }) {
  return (
    <div role="alert" data-testid="admin-error" className="flex flex-col gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 sm:flex-row sm:items-center sm:justify-between">
      <p className="min-w-0 break-words">
        <span className="font-semibold">{title}.</span> {message}
      </p>
      {onRetry && (
        <Button size="sm" variant="outline" onClick={onRetry} data-testid="admin-retry" className="shrink-0 self-start sm:self-auto">
          Retry
        </Button>
      )}
    </div>
  );
}

export function Pagination({
  page,
  pages,
  total,
  onPage,
  busy,
}: {
  page: number;
  pages: number;
  total: number;
  onPage: (page: number) => void;
  busy?: boolean;
}) {
  const last = Math.max(1, pages);
  return (
    <nav aria-label="Pagination" className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-savora-beige-200 pt-4 text-sm">
      <p className="text-savora-brown-500" aria-live="polite" data-testid="admin-pagination-label">
        {`Page ${page} of ${last} - ${total.toLocaleString('en-IN')} total`}
      </p>
      <div className="flex gap-2">
        <Button size="sm" variant="outline" disabled={busy || page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page" leftIcon={<ChevronLeft className="h-4 w-4" aria-hidden />}>
          Prev
        </Button>
        <Button size="sm" variant="outline" disabled={busy || page >= last} onClick={() => onPage(page + 1)} aria-label="Next page" rightIcon={<ChevronRight className="h-4 w-4" aria-hidden />}>
          Next
        </Button>
      </div>
    </nav>
  );
}

/** Small round-cornered picture for lists. `alt` is always the entity's own name; `src` is vetted by `safeImageSrc`. */
export function Thumb({ src, alt, className }: { src: string | null | undefined; alt: string; className?: string }) {
  return (
    <SmartImage
      src={safeImageSrc(src)}
      alt={alt}
      width={48}
      height={48}
      className={cn('h-12 w-12 shrink-0 rounded-lg bg-savora-beige-100 object-cover', className)}
    />
  );
}

/** Text alternative for a chart: a real table that only assistive tech sees. Sits NEXT TO (not inside) the `role="img"` chart. */
export function SrTable({ caption, headers, rows }: { caption: string; headers: string[]; rows: Array<Array<string | number>> }) {
  return (
    <table className="sr-only">
      <caption>{caption}</caption>
      <thead>
        <tr>
          {headers.map((h) => (
            <th key={h} scope="col">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={i}>
            {row.map((cell, j) => (
              <td key={j}>{cell}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export interface Column<T> {
  id: string;
  header: string;
  render: (row: T) => ReactNode;
  /** extra classes for the cell (width, alignment at the table breakpoint) */
  className?: string;
  /** no "LABEL" prefix on the stacked (phone) layout, e.g. for the name and the actions */
  noLabel?: boolean;
  /** header text only for assistive tech (actions column) */
  srOnlyHeader?: boolean;
}

/**
 * One markup, two layouts: a real `<table>` from `lg` up, and below that every row becomes a stacked card whose cells
 * print their column header (`data-label`) in front of the value. There is only ONE element per row, so test ids, counts
 * and screen readers never see duplicates, and nothing can overflow a 375 px screen.
 */
export function ResponsiveTable<T>({
  caption,
  columns,
  rows,
  rowKey,
  rowAttrs,
}: {
  caption: string;
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  rowAttrs?: (row: T) => Record<`data-${string}`, string>;
}) {
  return (
    <div className="lg:overflow-x-auto">
      <table className="block w-full text-left text-sm lg:table">
        <caption className="sr-only">{caption}</caption>
        <thead className="hidden text-xs uppercase tracking-wide text-savora-brown-400 lg:table-header-group">
          <tr>
            {columns.map((c) => (
              <th key={c.id} scope="col" className={cn('px-3 pb-3 font-medium', c.className)}>
                {c.srOnlyHeader ? <span className="sr-only">{c.header}</span> : c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="block space-y-3 lg:table-row-group lg:space-y-0">
          {rows.map((row) => (
            <tr
              key={rowKey(row)}
              {...rowAttrs?.(row)}
              className="block rounded-xl border border-savora-beige-200 p-3 lg:table-row lg:rounded-none lg:border-0 lg:border-t lg:p-0"
            >
              {columns.map((c) => (
                <td
                  key={c.id}
                  data-label={c.header}
                  className={cn(
                    'flex items-center justify-between gap-3 py-1.5',
                    'before:shrink-0 before:text-xs before:font-medium before:uppercase before:tracking-wide before:text-savora-brown-400 before:content-[attr(data-label)]',
                    'lg:table-cell lg:px-3 lg:py-3 lg:align-middle lg:before:hidden',
                    c.noLabel && 'before:hidden',
                    c.className
                  )}
                >
                  <div className={cn('min-w-0 break-words', c.noLabel ? 'w-full' : 'text-right lg:text-left')}>{c.render(row)}</div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
