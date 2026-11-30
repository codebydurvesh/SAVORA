'use client';

import { useState, type ImgHTMLAttributes } from 'react';

export const FALLBACK_IMAGE =
  'https://images.pexels.com/photos/1640777/pexels-photo-1640777.jpeg?auto=compress&cs=tinysrgb&w=800';

export interface SmartImageProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  src?: string | null;
  fallback?: string;
}

/** <img> with a lazy-loaded fallback image when the source is missing or fails to load. */
export default function SmartImage({ src, fallback = FALLBACK_IMAGE, alt, onError, ...rest }: SmartImageProps) {
  const [failed, setFailed] = useState(false);
  return (
    <img
      src={failed ? fallback : src || fallback}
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
