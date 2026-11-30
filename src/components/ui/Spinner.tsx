import { cn } from '@/lib/utils';

const SIZES = { sm: 'w-5 h-5', md: 'w-8 h-8', lg: 'w-12 h-12' } as const;

export interface SpinnerProps {
  size?: keyof typeof SIZES;
  className?: string;
  label?: string;
}

/** Animated loading indicator (same look as the old LoadingSpinner). */
export default function Spinner({ size = 'md', className, label = 'Loading' }: SpinnerProps) {
  return (
    <div className={cn('flex items-center justify-center', className)} role="status" aria-label={label}>
      <div
        className={cn(SIZES[size], 'rounded-full border-savora-beige-300 border-t-savora-green-500 animate-spin')}
        style={{ borderWidth: '3px', borderStyle: 'solid' }}
      />
    </div>
  );
}
