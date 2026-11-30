/**
 * CSRF defence for cookie-authenticated mutating requests (edge-safe, pure).
 *
 *  - Safe methods pass.
 *  - `Origin` present: must equal the request's own origin, NEXT_PUBLIC_APP_URL or an ALLOWED_ORIGINS entry. `Origin: null` fails.
 *  - No `Origin`: `Sec-Fetch-Site` of cross-site / same-site fails; same-origin / none passes.
 *  - Neither header: a non-browser client (curl, tests, the simulator). CSRF is a browser-borne attack - such a client
 *    would already need the victim's cookies - so it passes.
 * SameSite cookies (access Lax, refresh Strict) are the second layer.
 */

export const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export interface CsrfInput {
  method: string;
  origin: string | null;
  secFetchSite: string | null;
  /** value of the Host header */
  host: string | null;
  /** 'http' | 'https' */
  protocol: string;
  /** extra allowed origins (already normalised or raw URLs) */
  allowed?: string[];
}

export interface CsrfResult {
  ok: boolean;
  reason?: string;
}

function originOf(value: string): string | null {
  try {
    const u = new URL(value);
    return u.origin === 'null' ? null : u.origin;
  } catch {
    return null;
  }
}

export function allowedOriginsFromEnv(): string[] {
  const list: string[] = [];
  if (process.env.NEXT_PUBLIC_APP_URL) list.push(process.env.NEXT_PUBLIC_APP_URL);
  if (process.env.ALLOWED_ORIGINS) list.push(...process.env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean));
  return list;
}

export function checkOrigin(input: CsrfInput): CsrfResult {
  if (SAFE_METHODS.has(input.method.toUpperCase())) return { ok: true };

  const { origin } = input;
  if (origin !== null && origin !== '') {
    const normalised = originOf(origin);
    if (!normalised) return { ok: false, reason: 'opaque_origin' };
    const allowed = new Set<string>();
    if (input.host) allowed.add(`${input.protocol}://${input.host}`.toLowerCase());
    for (const a of input.allowed ?? []) {
      const o = originOf(a);
      if (o) allowed.add(o.toLowerCase());
    }
    return allowed.has(normalised.toLowerCase()) ? { ok: true } : { ok: false, reason: 'origin_mismatch' };
  }

  const site = input.secFetchSite?.toLowerCase() ?? null;
  if (site === 'cross-site' || site === 'same-site') return { ok: false, reason: `sec_fetch_site_${site}` };
  return { ok: true };
}
