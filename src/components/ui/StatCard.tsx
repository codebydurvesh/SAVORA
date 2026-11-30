import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface StatCardProps {
  label: string;
  value: ReactNode;
  icon?: LucideIcon;
  /** tailwind classes for the icon chip, default is the green chip */
  iconClassName?: string;
  hint?: string;
  className?: string;
}

/** Small metric tile (icon chip + big number + label). */
export default function StatCard({
  label,
  value,
  icon: Icon,
  iconClassName = 'bg-savora-green-50 text-savora-green-600',
  hint,
  className,
}: StatCardProps) {
  return (
    <div className={cn('card flex items-center gap-4', className)}>
      {Icon && (
        <div className={cn('flex h-12 w-12 shrink-0 items-center justify-center rounded-xl', iconClassName)}>
          <Icon className="h-6 w-6" aria-hidden />
        </div>
      )}
      <div className="min-w-0">
        <p className="text-2xl font-bold text-savora-brown-800">{value}</p>
        <p className="text-sm text-savora-brown-500">{label}</p>
        {hint && <p className="text-xs text-savora-brown-400">{hint}</p>}
      </div>
    </div>
  );
}
