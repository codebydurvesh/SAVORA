'use client';

import Link from 'next/link';
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import Spinner from './Spinner';

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

const VARIANTS: Record<ButtonVariant, string> = {
  primary:
    'bg-savora-green-500 text-white hover:bg-savora-green-600 focus-visible:ring-savora-green-400 disabled:hover:bg-savora-green-500',
  secondary:
    'bg-savora-beige-200 text-savora-brown-700 hover:bg-savora-beige-300 focus-visible:ring-savora-beige-400',
  outline:
    'border-2 border-savora-brown-300 text-savora-brown-600 hover:bg-savora-brown-50 focus-visible:ring-savora-brown-300',
  ghost: 'text-savora-brown-600 hover:bg-savora-beige-100 focus-visible:ring-savora-beige-300',
  danger: 'bg-red-50 text-red-600 hover:bg-red-100 focus-visible:ring-red-300',
};

const SIZES: Record<ButtonSize, string> = {
  sm: 'px-4 py-2 text-sm gap-1.5',
  md: 'px-6 py-3 gap-2',
  lg: 'px-8 py-4 text-lg gap-2',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  /** Renders a next/link instead of a <button>. */
  href?: string;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
}

export function buttonClasses(variant: ButtonVariant = 'primary', size: ButtonSize = 'md', extra?: string): string {
  return cn(
    'inline-flex items-center justify-center rounded-xl font-medium transition-colors duration-200',
    'focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2',
    'disabled:cursor-not-allowed disabled:opacity-50',
    VARIANTS[variant],
    SIZES[size],
    extra
  );
}

const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading = false, href, leftIcon, rightIcon, className, children, disabled, type, ...rest },
  ref
) {
  const classes = buttonClasses(variant, size, className);
  const content = (
    <>
      {loading ? <Spinner size="sm" className="!inline-flex" /> : leftIcon}
      {children}
      {!loading && rightIcon}
    </>
  );

  if (href) {
    return (
      <Link href={href} className={classes} aria-disabled={disabled || undefined}>
        {content}
      </Link>
    );
  }

  return (
    <button ref={ref} type={type ?? 'button'} className={classes} disabled={disabled || loading} {...rest}>
      {content}
    </button>
  );
});

export default Button;
