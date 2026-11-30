import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  /** remove the default padding (for edge-to-edge images) */
  flush?: boolean;
  hoverable?: boolean;
}

/** Rounded white surface with the soft SAVORA shadow. */
export default function Card({ flush, hoverable, className, children, ...rest }: CardProps) {
  return (
    <div
      className={cn(
        'bg-white rounded-2xl shadow-soft',
        !flush && 'p-6',
        hoverable && 'transition-shadow duration-300 hover:shadow-soft-lg',
        className
      )}
      {...rest}
    >
      {children}
    </div>
  );
}
