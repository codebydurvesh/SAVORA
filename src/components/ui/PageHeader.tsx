import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface PageHeaderProps {
  title: string;
  description?: string;
  /** e.g. a primary action button, shown on the right (wraps below on mobile) */
  actions?: ReactNode;
  /** small badge / eyebrow shown next to the title */
  badge?: ReactNode;
  className?: string;
}

export default function PageHeader({ title, description, actions, badge, className }: PageHeaderProps) {
  return (
    <div className={cn('mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-center', className)}>
      <div>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-3xl sm:text-4xl font-serif font-bold text-savora-brown-800">{title}</h1>
          {badge}
        </div>
        {description && <p className="mt-2 text-savora-brown-500">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-3 self-start sm:self-auto">{actions}</div>}
    </div>
  );
}
