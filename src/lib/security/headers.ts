/**
 * Security headers + nonce-based CSP (edge-safe).
 *
 * script-src is nonce-only ('strict-dynamic' lets Next's own scripts load their chunks); style-src keeps
 * 'unsafe-inline' because framer-motion / recharts emit inline style attributes (CSS injection is low impact).
 * Nonces require per-request rendering, so the root layout is `force-dynamic`.
 *
 * CSP_MODE: `enforce` (default) | `report-only` (kill switch while debugging) | `off`.
 */

export type CspMode = 'enforce' | 'report-only' | 'off';

/** Image hosts used by the seed data, Cloudinary uploads and the Next image optimiser allow-list. */
export const IMG_HOSTS = [
  'https://res.cloudinary.com',
  'https://images.pexels.com',
  'https://media.istockphoto.com',
  'https://images.unsplash.com',
];

export function cspMode(): CspMode {
  const v = (process.env.CSP_MODE ?? 'enforce').trim().toLowerCase();
  return v === 'report-only' || v === 'off' ? v : 'enforce';
}

export function isProdBuild(): boolean {
  return process.env.NODE_ENV === 'production';
}

export function buildCsp(opts: { nonce: string; dev?: boolean; https?: boolean }): string {
  const dev = opts.dev ?? !isProdBuild();
  const directives: string[] = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${opts.nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${IMG_HOSTS.join(' ')}`,
    "font-src 'self' data:",
    `connect-src 'self'${dev ? ' ws://localhost:* ws://127.0.0.1:*' : ''}`,
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    'report-uri /api/security/csp-report',
  ];
  // upgrade-insecure-requests would break http://localhost, so only for real https production traffic
  if (!dev && opts.https) directives.push('upgrade-insecure-requests');
  return directives.join('; ');
}

/** microphone: cooking-assistant voice input; screen-wake-lock: keep the screen on while cooking. */
export const PERMISSIONS_POLICY = 'camera=(), geolocation=(), microphone=(self), screen-wake-lock=(self), payment=(), usb=()';

/** The static header set (everything except the per-request CSP). */
export function staticSecurityHeaders(opts: { https?: boolean; pathname?: string } = {}): Record<string, string> {
  const h: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': PERMISSIONS_POLICY,
    'X-DNS-Prefetch-Control': 'off',
    'X-Permitted-Cross-Domain-Policies': 'none',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
  };
  if (isProdBuild()) h['Strict-Transport-Security'] = 'max-age=63072000; includeSubDomains; preload';
  const p = opts.pathname ?? '';
  if (p.startsWith('/api/auth') || p.startsWith('/api/security')) h['Cache-Control'] = 'no-store';
  return h;
}

export function cspHeaderName(mode: CspMode): string | null {
  if (mode === 'off') return null;
  return mode === 'report-only' ? 'Content-Security-Policy-Report-Only' : 'Content-Security-Policy';
}

/** Applies the static headers and the CSP to a response. Mutates and returns `res`. */
export function applySecurityHeaders<R extends { headers: Headers }>(
  res: R,
  opts: { nonce?: string; https?: boolean; pathname?: string } = {}
): R {
  for (const [k, v] of Object.entries(staticSecurityHeaders(opts))) res.headers.set(k, v);
  const name = cspHeaderName(cspMode());
  if (name && opts.nonce) res.headers.set(name, buildCsp({ nonce: opts.nonce, https: opts.https }));
  return res;
}
