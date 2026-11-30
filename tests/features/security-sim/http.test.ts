import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { GuardError, buildAllowlist } from '../../../security/attack-simulator/guard';
import { BudgetExceededError, CookieJar, HttpClient, RequestBudget, encodeRequestTarget } from '../../../security/attack-simulator/http';

type Handler = (req: http.IncomingMessage, res: http.ServerResponse, body: Buffer) => void;

const servers: http.Server[] = [];
const clients: HttpClient[] = [];

afterEach(async () => {
  for (const c of clients.splice(0)) c.destroy();
  for (const s of servers.splice(0)) {
    s.closeAllConnections?.();
    await new Promise<void>((r) => s.close(() => r()));
  }
});

async function start(handler: Handler): Promise<{ url: URL; seen: { url: string; method: string; headers: http.IncomingHttpHeaders; body: string }[] }> {
  const seen: { url: string; method: string; headers: http.IncomingHttpHeaders; body: string }[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      seen.push({ url: req.url ?? '', method: req.method ?? '', headers: req.headers, body: body.toString() });
      handler(req, res, body);
    });
  });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}`), seen };
}

function client(url: URL, over: Partial<ConstructorParameters<typeof HttpClient>[0]> = {}): HttpClient {
  const c = new HttpClient({ target: url, allowlist: buildAllowlist({}), budget: new RequestBudget(500), paceMs: 0, timeoutMs: 5000, ...over });
  clients.push(c);
  return c;
}

const json = (res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string | string[]> = {}) => {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
};

describe('CookieJar', () => {
  it('stores cookies and sends them back, scoped by Path', () => {
    const jar = new CookieJar();
    jar.ingest(['savora_at=A; Path=/; HttpOnly', 'savora_did=D; Path=/api/auth; HttpOnly']);
    expect(jar.header('/api/auth/login')).toBe('savora_at=A; savora_did=D');
    expect(jar.header('/api/recipes')).toBe('savora_at=A'); // the device cookie never leaves /api/auth
    expect(jar.header('/api/authors')).toBe('savora_at=A'); // /api/auth is not a prefix of /api/authors
    expect(jar.get('savora_did')).toBe('D');
    expect(jar.names().sort()).toEqual(['savora_at', 'savora_did']);
  });
  it('clearing cookies delete the stored one', () => {
    const jar = new CookieJar();
    jar.ingest(['savora_at=A; Path=/']);
    jar.ingest(['savora_at=; Path=/; Max-Age=0']);
    expect(jar.has('savora_at')).toBe(false);
    jar.ingest(['savora_rt=R; Path=/']);
    jar.ingest(['savora_rt=x; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT']);
    expect(jar.has('savora_rt')).toBe(false);
  });
  it('a newer value replaces the older one', () => {
    const jar = new CookieJar();
    jar.ingest(['a=1; Path=/']);
    jar.ingest(['a=2; Path=/']);
    expect(jar.get('a')).toBe('2');
  });
  it('clone is independent', () => {
    const jar = new CookieJar();
    jar.set('a', '1');
    const copy = jar.clone();
    copy.set('a', '2');
    jar.delete('a');
    expect(copy.get('a')).toBe('2');
    expect(jar.has('a')).toBe(false);
  });
  it('an empty jar sends no Cookie header', () => {
    expect(new CookieJar().header('/')).toBeUndefined();
  });
});

describe('RequestBudget', () => {
  it('throws at the cap', () => {
    const b = new RequestBudget(3);
    b.take();
    b.take();
    b.take();
    expect(b.used).toBe(3);
    expect(b.remaining).toBe(0);
    expect(() => b.take()).toThrow(BudgetExceededError);
  });
});

describe('encodeRequestTarget', () => {
  it('encodes only what is illegal in a request line', () => {
    expect(encodeRequestTarget('/recipes?search=<script>alert(1)</script>')).toBe('/recipes?search=%3Cscript%3Ealert(1)%3C/script%3E');
    expect(encodeRequestTarget('/a b')).toBe('/a%20b');
    expect(encodeRequestTarget('/x?q=＜script＞')).toBe('/x?q=%EF%BC%9Cscript%EF%BC%9E');
    expect(encodeRequestTarget('/x\u0000y')).toBe('/x%00y');
  });
  it('leaves traversal sequences, percent escapes and bracket operators exactly as written', () => {
    for (const p of ['/api/%2e%2e/%2e%2e/.env', '/_next/static/../../.env.local', '/..%2f..%2f.env.local', '/api/recipes?category[$ne]=zzz&search[$regex]=.*', '/x?s=%27%20OR%201%3D1--']) {
      expect(encodeRequestTarget(p)).toBe(p);
    }
  });
});

describe('HttpClient', () => {
  it('sends the request path byte for byte (no URL normalisation: traversal attacks test what they claim)', async () => {
    const { url, seen } = await start((_req, res) => json(res, 404, { success: false }));
    const c = client(url);
    for (const p of ['/api/%2e%2e/%2e%2e/.env', '/_next/static/../../.env.local', '/..%2f..%2f.env.local']) await c.get(p);
    expect(seen.map((s) => s.url)).toEqual(['/api/%2e%2e/%2e%2e/.env', '/_next/static/../../.env.local', '/..%2f..%2f.env.local']);
  });

  it('returns status, headers, body, parsed JSON, ref and Retry-After', async () => {
    const { url } = await start((_req, res) => json(res, 429, { success: false, message: 'Request blocked by SAVORA Shield (ref EVT-8F3K2A9Q)', errors: { _ref: ['EVT-8F3K2A9Q'] } }, { 'Retry-After': '30', 'X-Shield-Ref': 'EVT-8F3K2A9Q' }));
    const r = await client(url).get('/x');
    expect(r.status).toBe(429);
    expect(r.ref).toBe('EVT-8F3K2A9Q');
    expect(r.retryAfterSec).toBe(30);
    expect((r.json as { success: boolean }).success).toBe(false);
    expect(r.headers['retry-after']).toBe('30');
    expect(r.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('keeps cookies in the jar and sends them on the next request (respecting Path)', async () => {
    const { url, seen } = await start((req, res) => {
      if (req.url === '/api/auth/login') json(res, 200, { success: true }, { 'Set-Cookie': ['savora_at=AAA; Path=/; HttpOnly', 'savora_did=DDD; Path=/api/auth; HttpOnly'] });
      else json(res, 200, { success: true });
    });
    const jar = new CookieJar();
    const c = client(url);
    await c.post('/api/auth/login', { email: 'victim-abc12345@savora.test', password: 'x' }, { jar });
    await c.get('/api/recipes', { jar });
    await c.get('/api/auth/me', { jar });
    expect(seen[1].headers.cookie).toBe('savora_at=AAA');
    expect(seen[2].headers.cookie).toBe('savora_at=AAA; savora_did=DDD');
  });

  it('does NOT follow redirects, and flags a Location outside the allow-list', async () => {
    const { url, seen } = await start((req, res) => {
      if (req.url === '/evil') {
        res.writeHead(302, { Location: 'https://evil.example/steal' });
        res.end();
      } else if (req.url === '/same') {
        res.writeHead(302, { Location: '/login' });
        res.end();
      } else json(res, 200, {});
    });
    const c = client(url);
    const evil = await c.get('/evil');
    expect(evil.status).toBe(302);
    expect(evil.location).toBe('https://evil.example/steal');
    expect(evil.redirectBlocked).toBe(true);
    const same = await c.get('/same');
    expect(same.status).toBe(302);
    expect(same.redirectBlocked).toBeUndefined();
    expect(seen.map((s) => s.url)).toEqual(['/evil', '/same']); // nothing was followed
  });

  it('enforces the request budget', async () => {
    const { url, seen } = await start((_req, res) => json(res, 200, {}));
    const c = client(url, { budget: new RequestBudget(2) });
    await c.get('/1');
    await c.get('/2');
    await expect(c.get('/3')).rejects.toBeInstanceOf(BudgetExceededError);
    expect(seen).toHaveLength(2);
  });

  it('paces requests', async () => {
    const { url } = await start((_req, res) => json(res, 200, {}));
    const c = client(url, { paceMs: 60 });
    const t0 = Date.now();
    await c.get('/1');
    await c.get('/2');
    await c.get('/3');
    expect(Date.now() - t0).toBeGreaterThanOrEqual(110);
  });

  it('serialises concurrent calls (concurrency 1)', async () => {
    let active = 0;
    let maxActive = 0;
    const { url } = await start((_req, res) => {
      active++;
      maxActive = Math.max(maxActive, active);
      setTimeout(() => {
        active--;
        json(res, 200, {});
      }, 30);
    });
    const c = client(url);
    await Promise.all([c.get('/a'), c.get('/b'), c.get('/c')]);
    expect(maxActive).toBe(1);
  });

  it('delivers custom headers and JSON bodies', async () => {
    const { url, seen } = await start((_req, res) => json(res, 200, {}));
    await client(url).post('/api/x', { a: 1 }, { headers: { Origin: 'https://evil.example', 'X-Forwarded-For': '203.0.113.9' } });
    expect(seen[0].headers.origin).toBe('https://evil.example');
    expect(seen[0].headers['x-forwarded-for']).toBe('203.0.113.9');
    expect(seen[0].headers['content-type']).toBe('application/json');
    expect(seen[0].body).toBe('{"a":1}');
    expect(seen[0].headers['user-agent']).toMatch(/SAVORA-AttackSim/);
  });

  it('reports a server that drops the connection as status 0 / closedByServer', async () => {
    const { url } = await start((req) => req.socket.destroy());
    const r = await client(url).get('/x');
    expect(r.status).toBe(0);
    expect(r.closedByServer).toBe(true);
  });

  it('survives a server that answers 413 early on a 2 MB upload (response, or a dropped connection: never a crash)', async () => {
    const server = http.createServer((req, res) => {
      res.writeHead(413, { 'Content-Type': 'application/json', Connection: 'close' });
      res.end('{"success":false}');
      req.destroy();
    });
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const url = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    const r = await client(url).request({ method: 'POST', path: '/api/auth/login', body: 'A'.repeat(2_000_000), contentType: 'application/json', attack: true });
    expect([413, 0]).toContain(r.status);
    if (r.status === 0) expect(r.closedByServer).toBe(true);
  });

  it('times out instead of hanging', async () => {
    const { url } = await start(() => undefined);
    const r = await client(url, { timeoutMs: 150 }).get('/slow');
    expect(r.status).toBe(0);
    expect(r.error).toBe('ETIMEDOUT');
  });

  it('pins connections to the vetted addresses (DNS pinning)', async () => {
    const { url, seen } = await start((_req, res) => json(res, 200, { ok: true }));
    const target = new URL(`http://pinned.invalid:${url.port}`);
    const allowlist = buildAllowlist({ ATTACK_SIM_ALLOWED_HOSTS: 'pinned.invalid' });
    const c = client(target, { allowlist, pinned: [{ address: '127.0.0.1', family: 4 }] });
    const r = await c.get('/pinned');
    expect(r.status).toBe(200);
    expect(seen[0].headers.host).toBe(`pinned.invalid:${url.port}`);
  });

  it('truncates huge responses instead of buffering them', async () => {
    const { url } = await start((_req, res) => {
      res.writeHead(200);
      res.end('x'.repeat(3_000_000));
    });
    const r = await client(url).get('/big', { maxBody: 10_000 });
    expect(r.truncated).toBe(true);
    expect(r.body.length).toBeLessThanOrEqual(10_000);
  });
});

describe('HttpClient safety guards', () => {
  it('refuses to log in or register anything that is not a synthetic @savora.test account', async () => {
    const { url, seen } = await start((_req, res) => json(res, 200, {}));
    const c = client(url);
    await expect(c.post('/api/auth/login', { email: 'real.person@gmail.com', password: 'x' })).rejects.toBeInstanceOf(GuardError);
    await expect(c.post('/api/auth/login', { email: 'admin@savora.com', password: 'x' })).rejects.toBeInstanceOf(GuardError);
    await expect(c.post('/api/auth/register', { name: 'x', email: 'someone@example.org', password: 'x' })).rejects.toBeInstanceOf(GuardError);
    await expect(c.post('/api/auth/login', { password: 'x' })).rejects.toBeInstanceOf(GuardError);
    expect(seen).toHaveLength(0); // nothing reached the network
  });

  it('lets synthetic accounts through', async () => {
    const { url, seen } = await start((_req, res) => json(res, 200, {}));
    await client(url).post('/api/auth/login', { email: 'victim-abc12345@savora.test', password: 'x' });
    expect(seen).toHaveLength(1);
  });

  it('attack payloads: operator objects and inert strings pass, a real-looking address is refused', async () => {
    const { url, seen } = await start((_req, res) => json(res, 200, {}));
    const c = client(url);
    await c.post('/api/auth/login', { email: { $ne: null }, password: { $ne: null } }, { attack: true });
    await c.post('/api/auth/login', { email: "' OR '1'='1' --", password: 'x' }, { attack: true });
    await expect(c.post('/api/auth/login', { email: 'victim@gmail.com', password: { $gt: '' } }, { attack: true })).rejects.toBeInstanceOf(GuardError);
    expect(seen).toHaveLength(2);
  });

  it('DELETE /api/auth/me needs a synthetic acting account', async () => {
    const { url, seen } = await start((_req, res) => json(res, 200, {}));
    const c = client(url);
    await expect(c.request({ method: 'DELETE', path: '/api/auth/me', json: { password: 'x' } })).rejects.toBeInstanceOf(GuardError);
    await expect(c.request({ method: 'DELETE', path: '/api/auth/me', json: { password: 'x' }, actingAs: 'admin@savora.com' })).rejects.toBeInstanceOf(GuardError);
    await c.request({ method: 'DELETE', path: '/api/auth/me', json: { password: 'x' }, actingAs: 'victim-abc12345@savora.test' });
    expect(seen).toHaveLength(1);
  });

  it('the read-only evidence client can only GET /api/security/** (plus the explicit admin login)', async () => {
    const { url, seen } = await start((_req, res) => json(res, 200, {}));
    const c = client(url, { readOnly: true, adminEmail: 'admin@savora.com' });
    await expect(c.post('/api/security/lockouts/unlock', { id: '1' })).rejects.toBeInstanceOf(GuardError);
    await expect(c.request({ method: 'DELETE', path: '/api/auth/me', actingAs: 'victim-abc12345@savora.test' })).rejects.toBeInstanceOf(GuardError);
    await expect(c.get('/api/recipes')).rejects.toBeInstanceOf(GuardError);
    await expect(c.post('/api/auth/login', { email: 'admin@savora.com', password: 'x' })).rejects.toBeInstanceOf(GuardError); // not flagged as the admin path
    await expect(c.post('/api/auth/login', { email: 'someone@else.com', password: 'x' }, { admin: true })).rejects.toBeInstanceOf(GuardError);
    await c.get('/api/security/events?refs=EVT-8F3K2A9Q');
    await c.post('/api/auth/login', { email: 'admin@savora.com', password: 'x' }, { admin: true });
    expect(seen.map((s) => `${s.method} ${s.url}`)).toEqual(['GET /api/security/events?refs=EVT-8F3K2A9Q', 'POST /api/auth/login']);
  });
});
