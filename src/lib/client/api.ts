/**
 * Browser fetch wrapper for the SAVORA API.
 *  - prefixes '/api', sends the httpOnly auth cookies
 *  - unwraps the `{ success, data }` envelope and returns `data`
 *  - on 401 calls POST /api/auth/refresh ONCE (shared between concurrent requests) and retries
 */

export class ApiClientError extends Error {
  status: number;
  errors?: Record<string, string[]>;

  constructor(status: number, message: string, errors?: Record<string, string[]>) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.errors = errors;
  }
}

export interface ApiFetchOptions {
  method?: string;
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
  formData?: FormData;
  signal?: AbortSignal;
}

/** Fired on `window` when the session could not be refreshed (AuthContext clears the user). */
export const UNAUTHORIZED_EVENT = 'savora:unauthorized';

const NO_REFRESH_PATHS = ['/auth/login', '/auth/register', '/auth/refresh', '/auth/logout'];

/**
 * `savora_session=1` is a NON-httpOnly flag the server sets together with the auth cookies. Without it there is no session to
 * refresh, so guests skip /auth/me and /auth/refresh entirely (otherwise every guest page load burned a 401 and the refresh
 * rate limit). It carries no credential: the server still checks the real httpOnly cookies.
 */
export function hasSessionHint(): boolean {
  return typeof document !== 'undefined' && /(?:^|;\s*)savora_session=1(?:;|$)/.test(document.cookie);
}

function buildUrl(path: string, query?: ApiFetchOptions['query']): string {
  let url = path.startsWith('/api/') || path === '/api' ? path : `/api${path.startsWith('/') ? '' : '/'}${path}`;
  if (query) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== '') params.set(key, String(value));
    }
    const qs = params.toString();
    if (qs) url += `${url.includes('?') ? '&' : '?'}${qs}`;
  }
  return url;
}

let refreshInFlight: Promise<boolean> | null = null;

/** One refresh at a time: concurrent 401s share the same request (refresh tokens rotate on every use). */
function refreshSession(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = fetch('/api/auth/refresh', { method: 'POST', credentials: 'same-origin' })
      .then((res) => res.ok)
      .catch(() => false)
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

function normalisedPath(path: string): string {
  return path.replace(/^\/api/, '').split('?')[0];
}

async function parseEnvelope<T>(res: Response): Promise<T> {
  let json: { success?: boolean; data?: T; message?: string; errors?: Record<string, string[]> } | null = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  if (!res.ok || json?.success === false) {
    throw new ApiClientError(res.status, json?.message || res.statusText || 'Request failed', json?.errors);
  }
  return (json?.data ?? (json as unknown)) as T;
}

async function request(path: string, opts: ApiFetchOptions, extraHeaders?: Record<string, string>): Promise<Response> {
  const url = buildUrl(path, opts.query);
  const headers: Record<string, string> = { Accept: 'application/json', ...extraHeaders };
  let body: BodyInit | undefined;
  if (opts.formData) {
    body = opts.formData; // the browser sets the multipart boundary
  } else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }

  const doFetch = () =>
    fetch(url, {
      method: opts.method ?? (body ? 'POST' : 'GET'),
      credentials: 'same-origin',
      headers,
      body,
      signal: opts.signal,
    });

  let res = await doFetch();
  if (res.status === 401 && !NO_REFRESH_PATHS.includes(normalisedPath(path))) {
    if (hasSessionHint() && (await refreshSession())) {
      res = await doFetch();
    } else if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    }
  }
  return res;
}

export async function apiFetch<T>(path: string, opts: ApiFetchOptions = {}): Promise<T> {
  const res = await request(path, opts);
  return parseEnvelope<T>(res);
}

/** POSTs JSON and reads a `text/plain` streaming response, calling `onChunk` with each decoded piece. */
export async function apiStream(
  path: string,
  body: unknown,
  onChunk: (text: string) => void,
  signal?: AbortSignal
): Promise<void> {
  const res = await request(path, { method: 'POST', body, signal }, { Accept: 'text/plain' });
  if (!res.ok) {
    await parseEnvelope<unknown>(res); // throws ApiClientError with the server's message
    return;
  }
  if (!res.body) {
    const text = await res.text();
    if (text) onChunk(text);
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const text = decoder.decode(value, { stream: true });
    if (text) onChunk(text);
  }
  const rest = decoder.decode();
  if (rest) onChunk(rest);
}
