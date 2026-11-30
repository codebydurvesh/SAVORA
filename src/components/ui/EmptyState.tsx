import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface EmptyStateProps {
  icon?: LucideIcon;
  title: string;
  description?: string;
  /** typically a <Button> */
  action?: ReactNode;
  className?: string;
}

/** Friendly empty / error placeholder used on every list page. */
export default function EmptyState({ icon: Icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div className={cn('text-center py-12', className)}>
      {Icon && <Icon className="w-16 h-16 text-savora-brown-300 mx-auto mb-4" aria-hidden />}
      <h3 className="text-xl font-serif font-semibold text-savora-brown-700 mb-2">{title}</h3>
      {description && <p className="text-savora-brown-500 mb-6 max-w-md mx-auto">{description}</p>}
      {action}
    </div>
  );
}
