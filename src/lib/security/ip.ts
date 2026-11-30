/**
 * Client IP resolution (edge-safe, headers only).
 *
 * A client can put anything into `X-Forwarded-For`, so it is NEVER trusted blindly:
 *  - hops = 0 (local dev / no proxy): the header is ignored entirely and every client is `127.0.0.1`
 *    (they really are the same machine); nobody can pick their own rate-limit bucket.
 *  - hops = n (n trusted proxies in front, Vercel = 1): the n-th entry from the RIGHT is the address the
 *    outermost trusted proxy saw. Everything to its left was supplied by the client and is ignored.
 * `TRUSTED_PROXY_HOPS` overrides; unset -> 1 on Vercel, otherwise 0. Set `SHIELD_DEBUG=1` once to log what
 * the platform actually sends.
 */

export const LOOPBACK_IP = '127.0.0.1';
const IP_RE = /^[0-9a-fA-F:.]{2,45}$/;

type HeaderReader = { get(name: string): string | null };

export function trustedProxyHops(): number {
  const raw = process.env.TRUSTED_PROXY_HOPS;
  if (raw !== undefined && raw.trim() !== '') {
    const n = Number(raw);
    if (Number.isInteger(n) && n >= 0 && n <= 5) return n;
  }
  return process.env.VERCEL ? 1 : 0;
}

function clean(ip: string): string | null {
  let v = ip.trim();
  if (v.toLowerCase().startsWith('::ffff:') && v.includes('.')) v = v.slice(7);
  if (v === '::1') return LOOPBACK_IP;
  return IP_RE.test(v) ? v : null;
}

export function getClientIp(headers: HeaderReader, opts: { hops?: number } = {}): string {
  const hops = opts.hops ?? trustedProxyHops();
  let ip = LOOPBACK_IP;
  if (hops > 0) {
    const xff = headers.get('x-forwarded-for');
    const parts = xff
      ? xff
          .split(',')
          .map((p) => p.trim())
          .filter(Boolean)
      : [];
    const candidate = parts.length ? parts[Math.max(0, parts.length - hops)] : null;
    const fromXff = candidate ? clean(candidate) : null;
    const real = headers.get('x-real-ip');
    ip = fromXff ?? (real ? clean(real) : null) ?? LOOPBACK_IP;
  }
  if (process.env.SHIELD_DEBUG === '1') {
    console.log(
      `[shield] ip=${ip} hops=${hops} xff=${headers.get('x-forwarded-for') ?? '-'} x-real-ip=${headers.get('x-real-ip') ?? '-'}`
    );
  }
  return ip;
}
