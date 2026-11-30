import { NextRequest } from 'next/server';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- route handlers declare their own params type
export type RouteHandler = (req: NextRequest, ctx: { params: Promise<any> }) => Promise<Response> | Response;

export interface CallRouteOptions {
  method?: string;
  /** path or full URL, default `/api/test` */
  url?: string;
  /** JSON body (sets content-type: application/json) */
  body?: unknown;
  /** multipart body */
  formData?: FormData;
  /** value of the Cookie header, e.g. `savora_at=...` */
  cookie?: string;
  /** extra request headers (e.g. `{ authorization: 'Bearer ...' }`) */
  headers?: Record<string, string>;
  /** dynamic route params, e.g. `{ id: '...' }` */
  params?: Record<string, string>;
  /** set false to NOT read the response body (streaming responses) */
  readBody?: boolean;
}

export interface CallRouteResult {
  status: number;
  /** parsed JSON body (null if the body is not JSON) */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- tests assert on arbitrary envelopes
  json: any;
  text: string;
  headers: Headers;
  /** cookies set by the response: name -> value ('' when cleared) */
  cookies: Record<string, string>;
  response: Response;
}

/** Parses `Set-Cookie` headers into `{ name: value }`. */
export function parseSetCookies(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  const list =
    typeof headers.getSetCookie === 'function'
      ? headers.getSetCookie()
      : (headers.get('set-cookie') ?? '').split(/,(?=\s*[^;,]+=)/).filter(Boolean);
  for (const line of list) {
    const [pair] = line.split(';');
    const eq = pair.indexOf('=');
    if (eq > 0) out[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim();
  }
  return out;
}

/** Builds a `Cookie` header value from a name/value map. */
export function cookieHeader(cookies: Record<string, string>): string {
  return Object.entries(cookies)
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

/**
 * Invokes a Next.js route handler (an `apiHandler(...)` export) without a server:
 *   const { status, json } = await callRoute(POST, { method: 'POST', url: '/api/auth/login', body: {...} });
 */
export async function callRoute(handler: RouteHandler, opts: CallRouteOptions = {}): Promise<CallRouteResult> {
  const method = (opts.method ?? 'GET').toUpperCase();
  const url = new URL(opts.url ?? '/api/test', 'http://localhost:3000');

  const headers = new Headers(opts.headers);
  if (opts.cookie) headers.set('cookie', opts.cookie);

  let body: BodyInit | undefined;
  if (opts.formData) {
    body = opts.formData;
  } else if (opts.body !== undefined) {
    headers.set('content-type', 'application/json');
    body = JSON.stringify(opts.body);
  }

  const req = new NextRequest(url, { method, headers, body: method === 'GET' || method === 'HEAD' ? undefined : body });
  const response = await handler(req, { params: Promise.resolve(opts.params ?? {}) });

  let text = '';
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let json: any = null;
  if (opts.readBody !== false) {
    text = await response.text();
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
  }

  return {
    status: response.status,
    json,
    text,
    headers: response.headers,
    cookies: parseSetCookies(response.headers),
    response,
  };
}
