import http from 'node:http';
import https from 'node:https';
import type { LookupFunction } from 'node:net';
import { USER_AGENT } from './config';
import { CONTRACT } from './contract';
import { assertAttackEmailIsInert, assertSyntheticEmail, GuardError, isAdminEvidenceEmail, isUrlAllowed, type Allowlist, type ResolvedAddress } from './guard';
import { countResponse, emptyTraffic, upstreamRefusal, type TrafficStats } from './upstream';
import { extractRef, extractRetryAfter, safeJson, type Probe } from './verdict';

/**
 * The simulator's HTTP client. Built on node:http(s) (not fetch) because the WHATWG URL parser would silently resolve
 * `/api/%2e%2e/%2e%2e/.env` to `/.env` and the traversal attack would never test what it claims.
 *
 * Safety features (threat model section 9):
 *  - hard request budget (BudgetExceededError)       - 150 ms pacing, concurrency 1
 *  - never follows redirects; a Location outside the allow-list is flagged
 *  - connections pinned to the addresses that passed the DNS/loopback check
 *  - refuses to register / log in / delete anything that is not a synthetic *@savora.test account
 *  - the admin evidence client is read-only and limited to /api/security/**
 */

// ---------------------------------------------------------------------------------------------------------------
// Cookie jar
// ---------------------------------------------------------------------------------------------------------------

interface StoredCookie {
  name: string;
  value: string;
  path: string;
}

export class CookieJar {
  private readonly cookies = new Map<string, StoredCookie>();

  /** Merges Set-Cookie lines. Clearing cookies (empty value, Max-Age<=0, past Expires) delete the stored one. */
  ingest(setCookies: readonly string[], now: number = Date.now()): void {
    for (const line of setCookies) {
      const parts = line.split(';');
      const first = parts[0] ?? '';
      const eq = first.indexOf('=');
      if (eq <= 0) continue;
      const name = first.slice(0, eq).trim();
      const value = first.slice(eq + 1).trim();
      let path = '/';
      let clear = value === '' || value === '""';
      for (const attr of parts.slice(1)) {
        const i = attr.indexOf('=');
        const key = (i < 0 ? attr : attr.slice(0, i)).trim().toLowerCase();
        const val = i < 0 ? '' : attr.slice(i + 1).trim();
        if (key === 'path' && val.startsWith('/')) path = val;
        if (key === 'max-age' && Number(val) <= 0) clear = true;
        if (key === 'expires') {
          const t = Date.parse(val);
          if (Number.isFinite(t) && t <= now) clear = true;
        }
      }
      const key = `${name}\u0000${path}`;
      if (clear) this.cookies.delete(key);
      else this.cookies.set(key, { name, value, path });
    }
  }

  /** Cookie request header for a request path (a cookie with Path=/api/auth is only sent to /api/auth/**). */
  header(requestPath: string): string | undefined {
    const pathOnly = requestPath.split('?')[0] ?? '/';
    const out: string[] = [];
    for (const c of this.cookies.values()) {
      const p = c.path;
      if (pathOnly === p || pathOnly.startsWith(p.endsWith('/') ? p : `${p}/`) || p === '/') out.push(`${c.name}=${c.value}`);
    }
    return out.length > 0 ? out.join('; ') : undefined;
  }

  get(name: string): string | undefined {
    for (const c of this.cookies.values()) if (c.name === name) return c.value;
    return undefined;
  }

  has(name: string): boolean {
    return this.get(name) !== undefined;
  }

  set(name: string, value: string, path = '/'): void {
    this.cookies.set(`${name}\u0000${path}`, { name, value, path });
  }

  delete(name: string): void {
    for (const [k, c] of this.cookies) if (c.name === name) this.cookies.delete(k);
  }

  names(): string[] {
    return [...new Set([...this.cookies.values()].map((c) => c.name))];
  }

  clone(): CookieJar {
    const copy = new CookieJar();
    for (const [k, c] of this.cookies) copy.cookies.set(k, { ...c });
    return copy;
  }

  clear(): void {
    this.cookies.clear();
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Request budget
// ---------------------------------------------------------------------------------------------------------------

export class BudgetExceededError extends Error {
  constructor(public readonly max: number) {
    super(`request budget of ${max} exceeded: the simulator stops itself (ethics rule: no flooding)`);
    this.name = 'BudgetExceededError';
  }
}

export class RequestBudget {
  private count = 0;
  constructor(public readonly max: number) {}
  get used(): number {
    return this.count;
  }
  get remaining(): number {
    return Math.max(0, this.max - this.count);
  }
  take(): void {
    if (this.count >= this.max) throw new BudgetExceededError(this.max);
    this.count++;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------------------------------------------

export interface HttpResult extends Probe {
  method: string;
  path: string;
  json: unknown;
  ref: string | null;
  retryAfterSec: number | null;
  location?: string;
  redirectBlocked?: boolean;
  truncated: boolean;
  /** true when no response arrived because the server closed the connection (size cap, WAF drop) */
  closedByServer: boolean;
  /** Set when the hosting platform (not SAVORA) refused the request: why it was attributed to the platform. */
  upstream?: string | null;
}

export interface RequestSpec {
  method?: string;
  /** Raw request target (path + query). Sent byte for byte (only characters that are illegal in a request line are percent-encoded). */
  path: string;
  headers?: Record<string, string>;
  /** Serialised with JSON.stringify and sent as application/json. */
  json?: unknown;
  /** Raw body (for malformed JSON, nested JSON, multipart ...). */
  body?: string | Buffer;
  contentType?: string;
  jar?: CookieJar;
  timeoutMs?: number;
  /** Cap on the response bytes kept in memory. */
  maxBody?: number;
  /** The `email` of `json` is an ATTACK payload (operator object or inert string), not an account. */
  attack?: boolean;
  /** Identity of the logged-in synthetic account, required for DELETE /api/auth/me. */
  actingAs?: string;
  /** Allowed only for the optional admin evidence login. */
  admin?: boolean;
  /** Streaming endpoints: stop reading after the headers and the first few bytes. */
  headersOnly?: boolean;
  /** Accept header; defaults to JSON for /api and HTML for pages. */
  accept?: string;
}

export interface ClientOptions {
  target: URL;
  allowlist: Allowlist;
  budget: RequestBudget;
  paceMs: number;
  timeoutMs: number;
  pinned?: readonly ResolvedAddress[];
  verbose?: boolean;
  log?: (line: string) => void;
  /** Read-only evidence client: GET only (plus the explicit admin login), limited to /api/security/**. */
  readOnly?: boolean;
  /** SEED_ADMIN_EMAIL, so the admin login can be told apart from an account hijack. */
  adminEmail?: string;
}

/** Percent-encodes only what is illegal in an HTTP request target (space, control, non-ASCII, `"<>{}` and backtick). */
export function encodeRequestTarget(path: string): string {
  let out = '';
  for (const ch of path) {
    const code = ch.codePointAt(0) ?? 0;
    if (code > 0x20 && code < 0x7f && !'"<>{}`'.includes(ch)) out += ch;
    else out += encodeURIComponent(ch).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  }
  return out;
}

function makeLookup(pinnedInput: readonly ResolvedAddress[]): LookupFunction {
  const pinned = [...pinnedInput].sort((a, b) => a.family - b.family); // IPv4 first: dev servers often bind 0.0.0.0 only
  return (_hostname, options, callback) => {
    const wantAll = typeof options === 'object' && options !== null && 'all' in options && options.all;
    if (wantAll) {
      (callback as unknown as (err: Error | null, addrs: { address: string; family: number }[]) => void)(null, pinned.map((p) => ({ address: p.address, family: p.family })));
    } else {
      const first = pinned[0];
      callback(null, first.address, first.family);
    }
  };
}

const BODY_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export class HttpClient {
  private lastEnd = 0;
  private chain: Promise<unknown> = Promise.resolve();
  private readonly agent: http.Agent;
  private readonly isHttps: boolean;
  private readonly traffic: TrafficStats = emptyTraffic();

  constructor(private readonly opts: ClientOptions) {
    this.isHttps = opts.target.protocol === 'https:';
    this.agent = this.isHttps ? new https.Agent({ keepAlive: false }) : new http.Agent({ keepAlive: false });
  }

  get target(): URL {
    return this.opts.target;
  }

  get budget(): RequestBudget {
    return this.opts.budget;
  }

  /** Snapshot of the responses so far and how many the hosting platform refused (see upstream.ts). */
  get stats(): TrafficStats {
    return { ...this.traffic };
  }

  private log(line: string): void {
    if (this.opts.verbose) this.opts.log?.(line);
  }

  /** Serialised: one request at a time with pacing between them. */
  request(spec: RequestSpec): Promise<HttpResult> {
    const run = this.chain.then(() => this.execute(spec));
    this.chain = run.catch(() => undefined);
    return run;
  }

  get(path: string, spec: Omit<RequestSpec, 'path' | 'method'> = {}): Promise<HttpResult> {
    return this.request({ ...spec, path, method: 'GET' });
  }

  post(path: string, json: unknown, spec: Omit<RequestSpec, 'path' | 'method' | 'json'> = {}): Promise<HttpResult> {
    return this.request({ ...spec, path, method: 'POST', json });
  }

  private enforceGuards(spec: RequestSpec, method: string, path: string): void {
    const pathOnly = path.split('?')[0] ?? path;
    if (this.opts.readOnly) {
      const isAdminLogin = spec.admin === true && method === 'POST' && pathOnly === CONTRACT.paths.login;
      const isRead = method === 'GET' || method === 'HEAD';
      if (!isAdminLogin && !(isRead && pathOnly.startsWith('/api/security/'))) {
        throw new GuardError(`read-only evidence client refused ${method} ${pathOnly}`);
      }
    }

    // Identity guard for the endpoints that act on an account.
    const authAction = pathOnly === CONTRACT.paths.login || pathOnly === CONTRACT.paths.register;
    if (authAction && method === 'POST') {
      const body = spec.json as { email?: unknown } | undefined;
      if (spec.admin) {
        if (typeof body?.email !== 'string' || !isAdminEvidenceEmail(body.email, this.opts.adminEmail)) {
          throw new GuardError('admin login refused: email is not the configured SEED_ADMIN_EMAIL');
        }
      } else if (spec.attack) {
        assertAttackEmailIsInert(body?.email);
      } else {
        assertSyntheticEmail(body?.email, 'login/register email');
      }
    }
    if (pathOnly === CONTRACT.paths.me && method === 'DELETE') {
      assertSyntheticEmail(spec.actingAs, 'account to delete');
    }
  }

  private async execute(spec: RequestSpec): Promise<HttpResult> {
    const method = (spec.method ?? 'GET').toUpperCase();
    const path = encodeRequestTarget(spec.path.startsWith('/') ? spec.path : `/${spec.path}`);
    this.enforceGuards(spec, method, path);
    this.opts.budget.take();

    const wait = this.opts.paceMs - (Date.now() - this.lastEnd);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));

    let body: Buffer | undefined;
    let contentType = spec.contentType;
    if (spec.json !== undefined) {
      body = Buffer.from(JSON.stringify(spec.json), 'utf8');
      contentType ??= 'application/json';
    } else if (spec.body !== undefined) {
      body = Buffer.isBuffer(spec.body) ? spec.body : Buffer.from(spec.body, 'utf8');
    }

    const headers: Record<string, string> = {
      'User-Agent': USER_AGENT,
      Accept: spec.accept ?? (path.startsWith('/api/') ? 'application/json' : 'text/html,application/xhtml+xml'),
      Connection: 'close',
    };
    if (body) {
      headers['Content-Length'] = String(body.length);
      if (contentType) headers['Content-Type'] = contentType;
    } else if (BODY_METHODS.has(method) && method !== 'DELETE') {
      headers['Content-Length'] = '0';
    }
    const cookie = spec.jar?.header(path);
    if (cookie) headers.Cookie = cookie;
    for (const [k, v] of Object.entries(spec.headers ?? {})) headers[k] = v;

    const started = process.hrtime.bigint();
    const result = await this.send(method, path, headers, body, spec);
    result.latencyMs = Number((process.hrtime.bigint() - started) / 1_000_000n);
    this.lastEnd = Date.now();
    result.upstream = upstreamRefusal(result);
    countResponse(this.traffic, result.status, result.upstream);

    if (spec.jar && result.setCookies.length > 0) spec.jar.ingest(result.setCookies);

    if (result.status >= 300 && result.status < 400 && result.headers.location) {
      result.location = result.headers.location;
      try {
        const abs = new URL(result.headers.location, this.opts.target).toString();
        if (!isUrlAllowed(abs, this.opts.allowlist)) {
          result.redirectBlocked = true;
          this.log(`  ! redirect to ${abs} is outside the allow-list: NOT followed`);
        }
      } catch {
        result.redirectBlocked = true;
      }
    }

    this.log(`  ${method.padEnd(6)} ${path.length > 90 ? `${path.slice(0, 87)}...` : path} -> ${result.status || result.error} (${result.latencyMs} ms)${result.ref ? ` ${result.ref}` : ''}${result.upstream ? ' [refused by the hosting platform]' : ''}`);
    return result;
  }

  private send(method: string, path: string, headers: Record<string, string>, body: Buffer | undefined, spec: RequestSpec): Promise<HttpResult> {
    const { target } = this.opts;
    const maxBody = spec.maxBody ?? 512 * 1024;
    const timeoutMs = spec.timeoutMs ?? this.opts.timeoutMs;

    return new Promise<HttpResult>((resolve) => {
      let settled = false;
      let status = 0;
      let resHeaders: Record<string, string> = {};
      let setCookies: string[] = [];
      const chunks: Buffer[] = [];
      let received = 0;
      let truncated = false;

      const finish = (error?: string): void => {
        if (settled) return;
        settled = true;
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({
          method,
          path,
          status,
          headers: resHeaders,
          setCookies,
          body: text,
          json: safeJson(text),
          latencyMs: 0,
          error: status === 0 ? error ?? 'ECONNRESET' : undefined,
          ref: extractRef(resHeaders, text),
          retryAfterSec: extractRetryAfter(resHeaders, text),
          truncated,
          closedByServer: status === 0 && (error === 'ECONNRESET' || error === 'EPIPE' || error === 'ECONNABORTED'),
        });
      };

      const reqOptions: http.RequestOptions = {
        protocol: target.protocol,
        hostname: target.hostname.startsWith('[') ? target.hostname.slice(1, -1) : target.hostname,
        port: target.port || (this.isHttps ? 443 : 80),
        method,
        path,
        headers,
        agent: this.agent,
        lookup: this.opts.pinned && this.opts.pinned.length > 0 ? makeLookup(this.opts.pinned) : undefined,
      };

      const req = (this.isHttps ? https : http).request(reqOptions, (res) => {
        status = res.statusCode ?? 0;
        resHeaders = {};
        for (const [k, v] of Object.entries(res.headers)) {
          if (k === 'set-cookie') continue;
          resHeaders[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v ?? '');
        }
        setCookies = res.headers['set-cookie'] ?? [];
        res.on('data', (chunk: Buffer) => {
          received += chunk.length;
          if (received > maxBody) {
            truncated = true;
            res.destroy();
            finish();
            return;
          }
          chunks.push(chunk);
          if (spec.headersOnly && received >= 256) {
            truncated = true;
            res.destroy();
            finish();
          }
        });
        res.on('end', () => finish());
        res.on('close', () => finish());
        res.on('error', () => finish());
      });

      req.setTimeout(timeoutMs, () => {
        req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }));
      });
      req.on('error', (err: NodeJS.ErrnoException) => finish(err.code ?? err.message));
      if (body) req.write(body);
      req.end();
    });
  }

  destroy(): void {
    this.agent.destroy();
  }
}
