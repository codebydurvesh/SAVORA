'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

interface LazyMountProps {
  children: ReactNode;
  /** start mounting this far before the placeholder scrolls into view */
  rootMargin?: string;
  /** reserved height while nothing is mounted (keeps the scrollbar stable) */
  placeholderHeight?: number;
  className?: string;
}

/**
 * Mounts its children only once the placeholder is near the viewport (IntersectionObserver), then keeps them mounted.
 * Used for the recipe page "Smart tools": every slot fetches on mount, so they start when the section is about to be seen
 * instead of all at once on page load. The first render (SSR and hydration) is always the placeholder; without
 * IntersectionObserver support the children mount right away.
 */
export default function LazyMount({ children, rootMargin = '400px', placeholderHeight = 120, className }: LazyMountProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    if (mounted) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setMounted(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setMounted(true);
          observer.disconnect();
        }
      },
      { rootMargin }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [mounted, rootMargin]);

  if (mounted) return <>{children}</>;
  return <div ref={ref} aria-hidden className={className} style={{ minHeight: placeholderHeight }} />;
}
