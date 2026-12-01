'use client';

import { useState, type ImgHTMLAttributes } from 'react';

/**
 * Neutral local placeholder (plate + cutlery drawing). It is deliberately NOT a food photo: a photo of some other dish
 * shown under a recipe's name would break "the picture shows what the title says". Served from `public/`, so there is
 * no third-party request when an image is missing or fails to load.
 */
export const FALLBACK_IMAGE = '/images/image-placeholder.svg';

export interface SmartImageProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'alt'> {
  src?: string | null;
  fallback?: string;
  /**
   * Required: a content image must always say what it shows (use the recipe title for a recipe photo, the ingredient
   * name for an ingredient). A purely decorative image must opt out explicitly with `alt=""`.
   */
  alt: string;
}

/** <img> with a lazy-loaded fallback image when the source is missing or fails to load. */
export default function SmartImage({ src, fallback = FALLBACK_IMAGE, alt, onError, ...rest }: SmartImageProps) {
  const [failed, setFailed] = useState(false);
  return (
    <img
      src={failed ? fallback : src || fallback}
      // `alt` is required by the type; the `?? ''` only guards untyped (JS / spread) callers from rendering "undefined".
      alt={alt ?? ''}
      loading="lazy"
      onError={(e) => {
        setFailed(true);
        onError?.(e);
      }}
      {...rest}
    />
  );
}
