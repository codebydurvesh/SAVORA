/**
 * Request body size caps (edge-safe). App Router has no built-in body limit (Express had 100 KB), so the middleware
 * checks `Content-Length` and `shieldGuard` reads bodies through a bounded reader.
 *
 *   /api/auth/*                 4 KB
 *   POST /api/recipes           5.5 MB   (multipart image upload, 4 MB image + fields)
 *   POST /api/admin/recipes     5.5 MB   (same, admin create)
 *   PUT  /api/admin/recipes/:id 5.5 MB   (same, admin edit with an optional new image)
 *   /api/assistant/transcribe   3 MB     (audio, multipart)
 *   everything else             100 KB
 */
export const DEFAULT_BODY_LIMIT = 100 * 1024;

/** 4 MB image (the Cloudinary helper's cap) + the text fields + multipart framing. */
export const RECIPE_UPLOAD_BODY_LIMIT = Math.floor(5.5 * 1024 * 1024);

export function bodyLimitFor(pathname: string, method: string): number {
  const m = method.toUpperCase();
  if (pathname === '/api/auth' || pathname.startsWith('/api/auth/')) return 4 * 1024;
  if (m === 'POST' && (pathname === '/api/recipes' || pathname === '/api/recipes/')) return RECIPE_UPLOAD_BODY_LIMIT;
  // admin recipe create / edit take the same multipart upload; PATCH / DELETE and every other admin route keep the default
  if (m === 'POST' && (pathname === '/api/admin/recipes' || pathname === '/api/admin/recipes/')) return RECIPE_UPLOAD_BODY_LIMIT;
  if (m === 'PUT' && /^\/api\/admin\/recipes\/[^/]+\/?$/.test(pathname)) return RECIPE_UPLOAD_BODY_LIMIT;
  if (pathname.startsWith('/api/assistant/transcribe')) return 3 * 1024 * 1024;
  return DEFAULT_BODY_LIMIT;
}

/** Bodies the body-WAF inspects. multipart / binary bodies only get the size cap. */
export function isInspectableContentType(contentType: string | null): 'json' | 'form' | null {
  const ct = (contentType ?? '').toLowerCase();
  if (ct.includes('application/json') || ct.includes('+json')) return 'json';
  if (ct.includes('application/x-www-form-urlencoded')) return 'form';
  return null;
}
