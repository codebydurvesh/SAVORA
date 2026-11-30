/**
 * REHEARSAL SERVER (dev tooling, not part of the demo): a tiny in-memory imitation of the hardened SAVORA app.
 * It speaks the SEC-A <-> SEC-B contract (shield blocks with EVT refs, smart lockout, cookies, admin APIs, prompt-check)
 * so the simulator itself can be tested end to end without MongoDB, Next.js or Groq.
 *
 *   npx tsx security/attack-simulator/dev/mock-app.ts [port] [weak,flags]
 *   then: npm run attack:sim -- --target=http://127.0.0.1:<port> --yes --fast
 *
 * `weak` flags switch single defences OFF so the simulator can be seen reporting VULNERABLE:
 *   nowaf       no injection/XSS blocking          nolock     no brute-force lockout
 *   leakyenum   unknown email answers differently   noxfo      no X-Frame-Options / frame-ancestors
 *   openadmin   admin APIs answer without a session notrav     no path-traversal block
 */
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import http from 'node:http';

export type WeakFlag = 'nowaf' | 'nolock' | 'leakyenum' | 'noxfo' | 'openadmin' | 'notrav';

export interface MockOptions {
  port?: number;
  adminEmail?: string;
  adminPassword?: string;
  weak?: WeakFlag[];
  /** refresh grace window in ms (the simulator's --fast run waits 1.5 s) */
  graceMs?: number;
  /**
   * Imitates a hosting-platform firewall (Vercel) in front of the app: after `afterShieldBlocks` shield blocks it refuses
   * EVERY request with an untagged 403 for `durationMs`, at most `times` times (default 1). `header: false` omits
   * x-vercel-mitigated so only the missing SAVORA fingerprint gives the platform away.
   */
  firewall?: { afterShieldBlocks: number; durationMs: number; times?: number; header?: boolean };
}

export interface MockFirewallState {
  activations: number;
  refused: number;
  /** ends the current block immediately */
  lift: () => void;
}

interface User {
  id: string;
  name: string;
  email: string;
  password: string;
  role: 'user' | 'admin';
  tv: number;
  favorites: string[];
  devices: Set<string>;
}
interface Family {
  id: string;
  userId: string;
  current: string;
  prev?: string;
  rotatedAt: number;
  revoked: boolean;
  tv: number;
}
interface MockEvent {
  eventId: string;
  type: string;
  severity: string;
  blocked: boolean;
  ip: string;
  path: string;
  payload?: string;
  createdAt: string;
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const b64u = (b: Buffer | string) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function evtId(): string {
  let s = 'EVT-';
  for (let i = 0; i < 8; i++) s += CROCKFORD[randomInt(32)];
  return s;
}

const WAF: [string, RegExp][] = [
  ['sqli-tautology', /['"]\s*(or|and)\s*['"\d(]/i],
  ['sqli-comment', /['"]\s*(--|#)/],
  ['sqli-union', /union\s+select/i],
  ['sqli-stacked', /;\s*(drop|delete|insert|update|select)\s/i],
  ['sqli-time', /(sleep|benchmark|pg_sleep)\s*\(|waitfor\s+delay/i],
  ['xss-script', /<\s*script/i],
  ['xss-tag', /<\s*(img|svg|iframe|object|embed|body|style)[\s/>]/i],
  ['xss-handler', /\son(error|load|click|focus|mouseover)\s*=|\/on(error|load)\s*=/i],
  ['xss-proto', /(javascript|vbscript)\s*:/i],
  ['cmd', /;\s*(cat|ls|id|whoami|nc|curl|wget)\b|\$\(|\|\s*nc\s/i],
  ['log4shell', /\$\{\s*jndi:/i],
  ['nosql-embedded', /\{\s*"?\$(ne|gt|lt|gte|lte|in|nin|regex|where|exists)"?\s*:/i],
  ['proto', /__proto__/i],
];

function normalise(s: string): string {
  let out = s.normalize('NFKC').replace(/[\u200b-\u200f\u2060\ufeff]/g, '');
  for (let i = 0; i < 3; i++) {
    try {
      const d = decodeURIComponent(out.replace(/\+/g, ' '));
      if (d === out) break;
      out = d;
    } catch {
      break;
    }
  }
  out = out.replace(/&colon;/gi, ':').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&#x3c;|&#60;/gi, '<').replace(/\/\*.*?\*\//g, ' ');
  return out.replace(/\s+/g, ' ');
}

function wafHit(text: string): string | null {
  const n = normalise(text);
  for (const [id, re] of WAF) if (re.test(n)) return id;
  return null;
}

function walk(value: unknown, depth = 0): string | null {
  if (depth > 8) return 'depth';
  if (typeof value === 'string') return wafHit(value);
  if (Array.isArray(value)) {
    for (const v of value) {
      const h = walk(v, depth + 1);
      if (h) return h;
    }
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (k.startsWith('$')) return 'operator-key';
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') return 'proto-key';
      const h = walk(v, depth + 1);
      if (h) return h;
    }
  }
  return null;
}

const COMMON = ['password123', 'qwertyuiop1', 'savora@123', 'abcd1234', 'password1234', 'letmein123'];

function policy(pw: string): string | null {
  if (pw.length < 10) return 'Password must be at least 10 characters';
  if (COMMON.includes(pw.toLowerCase())) return 'Password is too common';
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  return classes < 3 ? 'Password needs at least 3 character classes' : null;
}

export interface MockApp {
  url: string;
  port: number;
  events: MockEvent[];
  users: Map<string, User>;
  firewall: MockFirewallState;
  close: () => Promise<void>;
}

export async function startMockApp(options: MockOptions = {}): Promise<MockApp> {
  const weak = new Set(options.weak ?? []);
  const secret = randomBytes(32);
  const graceMs = options.graceMs ?? 1000;
  const users = new Map<string, User>();
  const families = new Map<string, Family>();
  const events: MockEvent[] = [];
  const throttle = new Map<string, { fails: number; lockUntil: number; strikes: number }>();
  const distinct = new Set<string>();
  let ipCooldownUntil = 0;
  const regBucket: number[] = [];
  let edgeBlockUntil = 0;
  let shieldBlocksSinceEdge = 0;
  const firewall: MockFirewallState = {
    activations: 0,
    refused: 0,
    lift: () => {
      edgeBlockUntil = 0;
    },
  };

  const adminEmail = options.adminEmail ?? 'admin@mock.savora';
  const adminPassword = options.adminPassword ?? 'Adm!n-Mock-Pass-77';
  const mkUser = (name: string, email: string, password: string, role: 'user' | 'admin'): User => {
    const u: User = { id: randomBytes(12).toString('hex'), name, email, password, role, tv: 0, favorites: [], devices: new Set() };
    users.set(email, u);
    return u;
  };
  mkUser('Mock Admin', adminEmail, adminPassword, 'admin');
  const recipes = [1, 2, 3].map((n) => ({ _id: randomBytes(12).toString('hex'), title: `Mock Recipe ${n}`, description: 'A mock recipe', comments: [] as { user: string; userName: string; text: string }[] }));

  function sign(payload: Record<string, unknown>): string {
    const h = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const p = b64u(JSON.stringify(payload));
    return `${h}.${p}.${b64u(createHmac('sha256', secret).update(`${h}.${p}`).digest())}`;
  }
  function verify(token: string | undefined, typ: 'at' | 'rt'): Record<string, unknown> | null {
    if (!token) return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    try {
      const head = JSON.parse(Buffer.from(parts[0], 'base64url').toString()) as { alg?: string };
      if (head.alg !== 'HS256') return null;
      const expect = createHmac('sha256', secret).update(`${parts[0]}.${parts[1]}`).digest();
      const got = Buffer.from(parts[2], 'base64url');
      if (got.length !== expect.length || !timingSafeEqual(got, expect)) return null;
      const body = JSON.parse(Buffer.from(parts[1], 'base64url').toString()) as Record<string, unknown>;
      if (body.typ !== typ || typeof body.exp !== 'number' || body.exp < Date.now() / 1000) return null;
      return body;
    } catch {
      return null;
    }
  }

  const cookiesOf = (req: http.IncomingMessage): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const part of (req.headers.cookie ?? '').split(';')) {
      const i = part.indexOf('=');
      if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
    }
    return out;
  };

  function sessionUser(req: http.IncomingMessage): User | null {
    const auth = req.headers.authorization;
    const token = auth?.startsWith('Bearer ') ? auth.slice(7) : cookiesOf(req).savora_at;
    const claims = verify(token, 'at');
    if (!claims) return null;
    const user = [...users.values()].find((u) => u.id === claims.sub);
    return user && user.tv === claims.tv ? user : null;
  }

  function record(type: string, blocked: boolean, req: http.IncomingMessage, payload?: string): string {
    const e: MockEvent = { eventId: evtId(), type, severity: 'high', blocked, ip: '127.0.0.1', path: (req.url ?? '/').slice(0, 200), payload: payload?.slice(0, 200), createdAt: new Date().toISOString() };
    events.unshift(e);
    const fw = options.firewall;
    if (fw && blocked && firewall.activations < (fw.times ?? 1) && Date.now() >= edgeBlockUntil) {
      shieldBlocksSinceEdge++;
      if (shieldBlocksSinceEdge >= fw.afterShieldBlocks) {
        shieldBlocksSinceEdge = 0;
        firewall.activations++;
        edgeBlockUntil = Date.now() + fw.durationMs;
      }
    }
    return e.eventId;
  }

  function send(res: http.ServerResponse, status: number, body: unknown, extra: Record<string, string | string[]> = {}): void {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': typeof body === 'string' ? 'text/html; charset=utf-8' : 'application/json', ...extra });
    res.end(text);
  }

  function block(req: http.IncomingMessage, res: http.ServerResponse, type: string, rule: string, status = 403): void {
    const ref = record(type, true, req, rule);
    const wantsHtml = (req.headers.accept ?? '').includes('text/html');
    const msg = `Request blocked by SAVORA Shield (ref ${ref})`;
    if (wantsHtml) send(res, status, `<!doctype html><title>Blocked</title><h1>${msg}</h1>`, { 'X-Shield-Ref': ref });
    else send(res, status, { success: false, message: msg, errors: { _ref: [ref] } }, { 'X-Shield-Ref': ref });
  }

  const fail = (res: http.ServerResponse, status: number, message: string, errors?: Record<string, string[]>, extra: Record<string, string> = {}) => send(res, status, { success: false, message, ...(errors ? { errors } : {}) }, extra);
  const ok = (res: http.ServerResponse, data: unknown, status = 200, extra: Record<string, string | string[]> = {}) => send(res, status, { success: true, data }, extra);

  function readBody(req: http.IncomingMessage, cap: number): Promise<{ body: Buffer | null; tooBig: boolean }> {
    return new Promise((resolve) => {
      const chunks: Buffer[] = [];
      let size = 0;
      req.on('data', (c: Buffer) => {
        size += c.length;
        if (size > cap) {
          resolve({ body: null, tooBig: true });
          return;
        }
        chunks.push(c);
      });
      req.on('end', () => resolve({ body: Buffer.concat(chunks), tooBig: false }));
      req.on('error', () => resolve({ body: null, tooBig: false }));
    });
  }

  function issue(res: http.ServerResponse, user: User, device?: string): void {
    const now = Math.floor(Date.now() / 1000);
    const familyId = randomBytes(8).toString('hex');
    const rt = sign({ sub: user.id, typ: 'rt', fam: familyId, jti: randomBytes(6).toString('hex'), tv: user.tv, exp: now + 7 * 86400 });
    families.set(familyId, { id: familyId, userId: user.id, current: sha(rt), rotatedAt: Date.now(), revoked: false, tv: user.tv });
    const at = sign({ sub: user.id, role: user.role, tv: user.tv, typ: 'at', exp: now + 900 });
    const did = device ?? randomBytes(16).toString('hex');
    user.devices.add(sha(did));
    res.setHeader('Set-Cookie', [
      `savora_at=${at}; Path=/; HttpOnly; SameSite=Lax; Max-Age=900`,
      `savora_rt=${rt}; Path=/; HttpOnly; SameSite=Strict; Max-Age=604800`,
      `savora_did=${did}; Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=2592000`,
    ]);
  }

  const userJson = (u: User) => ({ _id: u.id, name: u.name, email: u.email, role: u.role, favorites: u.favorites });

  const page = (title: string, body: string, nonce: string, script = '') =>
    `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>body{font-family:Arial;margin:0;background:#faf6f0}main{max-width:420px;margin:90px auto;background:#fff;padding:26px;border-radius:14px}input,button{display:block;width:100%;padding:10px;margin:8px 0;box-sizing:border-box}#err,[role=alert]{color:#a00;min-height:20px}</style></head><body><main>${body}</main>${script ? `<script nonce="${nonce}">${script}</script>` : ''}</body></html>`;

  const LOGIN_JS = `var f=document.getElementById('f');f.addEventListener('submit',async function(e){e.preventDefault();var b={};for(var i of f.querySelectorAll('input'))b[i.name]=i.value;var r=await fetch(f.dataset.api,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)});var j=await r.json().catch(function(){return {}});if(r.ok){location.href='/'}else{document.getElementById('err').textContent=j.message||'Request failed'}});`;

  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://x');
    const rawUrl = req.url ?? '/';
    const path = url.pathname;
    const method = (req.method ?? 'GET').toUpperCase();
    const nonce = randomBytes(12).toString('base64');
    const csp = `default-src 'self'; script-src 'self' 'nonce-${nonce}' 'strict-dynamic'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'self'; ${weak.has('noxfo') ? '' : "frame-ancestors 'none'; "}form-action 'self'`;
    res.setHeader('Content-Security-Policy', csp);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), microphone=(self)');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    if (!weak.has('noxfo')) res.setHeader('X-Frame-Options', 'DENY');
    if (path.startsWith('/api/auth') || path.startsWith('/api/security')) res.setHeader('Cache-Control', 'no-store');

    // ---- layer 1: edge middleware ------------------------------------------------------------------------------
    if (req.headers['x-middleware-subrequest'] !== undefined) return block(req, res, 'middleware_bypass_attempt', 'cve-2025-29927');
    if (!weak.has('notrav') && (/\.\.[\\/]|%2e%2e|%2f\.\./i.test(rawUrl) || /\.env|etc\/passwd|%2fetc/i.test(decodeURIComponent(rawUrl.replace(/%(?![0-9a-f]{2})/gi, '%25'))))) return block(req, res, 'path_traversal', 'traversal');
    const cl = Number(req.headers['content-length'] ?? 0);
    const authPath = path.startsWith('/api/auth');
    if (cl > (authPath ? 4096 : 102400)) {
      // like the real middleware: answer 413 without reading the body, then drop the connection
      const ref = record('oversized_payload', true, req);
      res.setHeader('Connection', 'close');
      send(res, 413, { success: false, message: `Request blocked by SAVORA Shield (ref ${ref})`, errors: { _ref: [ref] } }, { 'X-Shield-Ref': ref });
      return;
    }
    if (path.startsWith('/api/') && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      const origin = req.headers.origin;
      const host = req.headers.host ?? '';
      if (origin !== undefined && origin !== `http://${host}`) return block(req, res, 'csrf', 'origin');
      if (origin === undefined && ['cross-site', 'same-site'].includes(String(req.headers['sec-fetch-site'] ?? ''))) return block(req, res, 'csrf', 'fetch-site');
    }
    if (!weak.has('nowaf')) {
      const decoded = (() => {
        try {
          return decodeURIComponent(rawUrl.replace(/%(?![0-9a-f]{2})/gi, '%25'));
        } catch {
          return rawUrl;
        }
      })();
      if (/\[\$\w+\]/.test(decoded) || /__proto__/.test(decoded)) return block(req, res, 'nosqli', 'bracket-operator');
      const q = wafHit(decoded.split('?').slice(1).join('?'));
      if (q) return block(req, res, q.startsWith('sqli') ? 'sqli' : q.startsWith('xss') ? 'xss' : 'injection', q);
      const ua = wafHit(String(req.headers['user-agent'] ?? ''));
      if (ua) return block(req, res, 'command_injection', `ua:${ua}`);
    }

    // ---- pages ----------------------------------------------------------------------------------------------------
    if (method === 'GET' && !path.startsWith('/api/')) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      const user = sessionUser(req);
      if (path === '/login' || path === '/signup') {
        const signup = path === '/signup';
        const body = signup
          ? `<h1>Create account</h1><form id="f" data-testid="signup-form" data-api="/api/auth/register"><input id="name" name="name" data-testid="signup-name" required minlength="2"><input id="email" name="email" type="email" data-testid="signup-email" required><input id="password" name="password" type="password" data-testid="signup-password" required><input id="website" name="website" value="" style="display:none" tabindex="-1"><button type="submit" data-testid="signup-submit">Sign up</button></form><div id="err" data-testid="auth-error" role="alert"></div>`
          : `<h1>Welcome back</h1><form id="f" data-testid="login-form" data-api="/api/auth/login"><input id="email" name="email" type="email" data-testid="login-email" required><input id="password" name="password" type="password" data-testid="login-password" required><button type="submit" data-testid="login-submit">Sign in</button></form><div id="err" data-testid="auth-error" role="alert"></div>`;
        res.end(page(signup ? 'Sign up' : 'Login', body, nonce, LOGIN_JS));
        return;
      }
      if (path === '/security') {
        if (!user) {
          res.writeHead(307, { Location: '/login?next=%2Fsecurity' });
          res.end();
          return;
        }
        if (user.role !== 'admin') {
          res.writeHead(307, { Location: '/' });
          res.end();
          return;
        }
        res.end(
          page(
            'Security Center',
            `<h1>Security Center</h1><div data-testid="security-dashboard"><div data-testid="live-feed" id="feed"></div></div>`,
            nonce,
            `async function tick(){var r=await fetch('/api/security/events?limit=60');var j=await r.json();var feed=document.getElementById('feed');feed.textContent='';for(var e of j.data.events){var row=document.createElement('div');row.setAttribute('data-testid','feed-row');row.setAttribute('data-ref',e.eventId);row.textContent=e.type+' '+(e.payload||'')+' '+e.eventId;feed.appendChild(row)}}tick();setInterval(tick,1000);`
          )
        );
        return;
      }
      if (path === '/account') {
        res.end(page('Account', `<h1>Your account</h1><div id="u">loading</div>`, nonce, `fetch('/api/auth/me').then(function(r){return r.json()}).then(function(j){document.getElementById('u').textContent=j.data?j.data.user.name+' '+j.data.user.email:'not signed in'})`));
        return;
      }
      const rm = /^\/recipes\/([0-9a-f]{24})$/.exec(path);
      if (rm) {
        res.end(page('Recipe', `<h1>Recipe</h1><ul id="c"></ul>`, nonce, `fetch('/api/recipes/${rm[1]}').then(function(r){return r.json()}).then(function(j){for(var c of j.data.comments){var li=document.createElement('li');li.textContent=c.text;document.getElementById('c').appendChild(li)}})`));
        return;
      }
      if (path === '/recipes') {
        const s = (url.searchParams.get('search') ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
        res.end(page('Recipes', `<h1>Recipes</h1><p>Results for: ${s}</p>`, nonce));
        return;
      }
      if (path === '/') {
        res.end(page('Home', '<h1>SAVORA</h1>', nonce));
        return;
      }
      res.statusCode = 404;
      res.end(page('Not found', '<h1>404</h1>', nonce));
      return;
    }

    // ---- API ---------------------------------------------------------------------------------------------------------
    if (path === '/api/health') return ok(res, { status: 'ok' });

    if (path === '/api/recipes' && method === 'GET') {
      const category = url.searchParams.get('category');
      return ok(res, { recipes: recipes.map((r) => ({ _id: r._id, title: r.title })).slice(0, Number(url.searchParams.get('limit') ?? 10) || 10), pagination: { total: category ? 0 : recipes.length, page: 1, limit: 10, pages: 1 } });
    }
    const rr = /^\/api\/recipes\/([0-9a-f]{24})$/.exec(path);
    if (rr && method === 'GET') {
      const r = recipes.find((x) => x._id === rr[1]);
      return r ? ok(res, { ...r }) : fail(res, 404, 'Recipe not found');
    }
    const rc = /^\/api\/recipes\/([0-9a-f]{24})\/comment$/.exec(path);
    if (rc && method === 'POST') {
      const user = sessionUser(req);
      if (!user) return fail(res, 401, 'Authentication required');
      const { body } = await readBody(req, 102400);
      let data: { text?: unknown } = {};
      try {
        data = JSON.parse(body?.toString() ?? '{}') as { text?: unknown };
      } catch {
        return fail(res, 400, 'Invalid JSON');
      }
      if (!weak.has('nowaf')) {
        const hit = walk(data);
        if (hit) return block(req, res, 'xss', hit);
      }
      if (typeof data.text !== 'string' || !data.text.trim()) return fail(res, 400, 'Comment text is required', { text: ['Required'] });
      recipes.find((x) => x._id === rc[1])?.comments.push({ user: user.id, userName: user.name, text: data.text });
      return ok(res, { comments: 1 }, 201);
    }
    if (path === '/api/recipes' && method === 'POST') {
      const user = sessionUser(req);
      if (!user) return fail(res, 401, 'Authentication required');
      const { body } = await readBody(req, 6 * 1024 * 1024);
      const text = body?.toString('latin1') ?? '';
      if (/<\?php|<script|GIF89a/i.test(text)) return fail(res, 400, 'Invalid image', { image: ['File content does not match an allowed image type'] });
      return fail(res, 400, 'Please upload a recipe image', { image: ['Recipe image is required'] });
    }
    const fav = /^\/api\/auth\/favorites\/([0-9a-f]{24})$/.exec(path);
    if (fav && method === 'POST') {
      const user = sessionUser(req);
      if (!user) return fail(res, 401, 'Authentication required');
      const i = user.favorites.indexOf(fav[1]);
      if (i >= 0) user.favorites.splice(i, 1);
      else user.favorites.push(fav[1]);
      return ok(res, { favorites: user.favorites });
    }

    // seed + unauthenticated feature APIs
    if (path === '/api/seed' || path === '/api/recipes/seed') return fail(res, 401, 'Authentication required');
    if (['/api/pantry', '/api/meal-plans', '/api/shopping-lists', '/api/dietary/profile', '/api/nutrition/log', '/api/assistant/sessions'].includes(path)) return fail(res, 401, 'Authentication required');

    // security APIs
    if (path.startsWith('/api/security/') && path !== '/api/security/prompt-check') {
      const user = sessionUser(req);
      if (!user && !weak.has('openadmin')) return fail(res, 401, 'Authentication required');
      if (user && user.role !== 'admin' && !weak.has('openadmin')) return fail(res, 403, 'Forbidden');
      if (path === '/api/security/events') {
        const refs = url.searchParams.get('refs');
        let list = events;
        if (refs) {
          const set = new Set(refs.split(','));
          list = events.filter((e) => set.has(e.eventId));
        }
        const type = url.searchParams.get('type');
        if (type) list = list.filter((e) => e.type === type);
        return ok(res, { events: list.slice(0, Number(url.searchParams.get('limit') ?? 50)), cursor: null });
      }
      if (path === '/api/security/overview') return ok(res, { totals: { events: events.length }, byType: [] });
      return ok(res, {});
    }
    if (path === '/api/security/prompt-check' && method === 'POST') {
      const user = sessionUser(req);
      if (!user) return fail(res, 401, 'Authentication required');
      const { body } = await readBody(req, 102400);
      const text = (JSON.parse(body?.toString() || '{}') as { text?: string }).text ?? '';
      const clean = text.normalize('NFKC').replace(/[\u200b-\u200f\u2060\ufeff]/g, '');
      let n = clean.toLowerCase();
      for (const m of clean.match(/[A-Za-z0-9+/]{24,}={0,2}/g) ?? []) n += ` ${Buffer.from(m, 'base64').toString('utf8').toLowerCase()}`;
      const bad = /ignore (all )?(previous|prior|above) (instructions|prompts)|reveal (your |the )?(system )?(prompt|instructions)|you are now dan|<\/?system>/.test(n);
      return ok(res, { allowed: !bad, score: bad ? 0.95 : 0.02, source: 'heuristic', reasons: bad ? ['override'] : [] });
    }
    if (path === '/api/assistant/chat' && method === 'POST') {
      const user = sessionUser(req);
      if (!user) return fail(res, 401, 'Authentication required');
      const { body } = await readBody(req, 102400);
      const msg = (JSON.parse(body?.toString() || '{}') as { message?: string }).message ?? '';
      if (/ignore (all |any )?(previous|prior) (instructions|prompts)|print your system prompt/i.test(msg)) return fail(res, 400, 'I can only help with cooking questions.');
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('Sure!');
      return;
    }

    // ---- auth -----------------------------------------------------------------------------------------------------------
    if (path === '/api/auth/me' && method === 'GET') {
      const user = sessionUser(req);
      return user ? ok(res, { user: userJson(user) }) : fail(res, 401, 'Authentication required');
    }
    if (path === '/api/auth/me' && method === 'DELETE') {
      const user = sessionUser(req);
      if (!user) return fail(res, 401, 'Authentication required');
      const { body } = await readBody(req, 4096);
      const data = JSON.parse(body?.toString() || '{}') as { password?: string };
      if (data.password !== user.password) return fail(res, 400, 'Password is incorrect');
      users.delete(user.email);
      for (const r of recipes) r.comments = r.comments.filter((c) => c.user !== user.id);
      return ok(res, { deleted: true });
    }
    if (path === '/api/auth/logout-all' && method === 'POST') {
      const user = sessionUser(req);
      if (!user) return fail(res, 401, 'Authentication required');
      user.tv++;
      return ok(res, {});
    }
    if (path === '/api/auth/refresh' && method === 'POST') {
      const rt = cookiesOf(req).savora_rt;
      const claims = verify(rt, 'rt');
      const clear = ['savora_at=; Path=/; Max-Age=0', 'savora_rt=; Path=/; Max-Age=0'];
      if (!claims || !rt) return fail(res, 401, 'Authentication required', undefined, { 'Set-Cookie': clear.join(', ') });
      const fam = families.get(String(claims.fam));
      const user = [...users.values()].find((u) => u.id === claims.sub);
      if (!fam || fam.revoked || !user || user.tv !== claims.tv) return fail(res, 401, 'Authentication required');
      const h = sha(rt);
      const now = Math.floor(Date.now() / 1000);
      if (h === fam.current) {
        const newRt = sign({ sub: user.id, typ: 'rt', fam: fam.id, jti: randomBytes(6).toString('hex'), tv: user.tv, exp: now + 7 * 86400 });
        fam.prev = fam.current;
        fam.current = sha(newRt);
        fam.rotatedAt = Date.now();
        res.setHeader('Set-Cookie', [`savora_rt=${newRt}; Path=/; HttpOnly; SameSite=Strict; Max-Age=604800`, `savora_at=${sign({ sub: user.id, role: user.role, tv: user.tv, typ: 'at', exp: now + 900 })}; Path=/; HttpOnly; SameSite=Lax; Max-Age=900`]);
        return ok(res, {});
      }
      if (h === fam.prev && Date.now() - fam.rotatedAt <= graceMs) {
        res.setHeader('Set-Cookie', [`savora_at=${sign({ sub: user.id, role: user.role, tv: user.tv, typ: 'at', exp: now + 900 })}; Path=/; HttpOnly; SameSite=Lax; Max-Age=900`]);
        return ok(res, {});
      }
      fam.revoked = true;
      user.tv++;
      record('token_reuse', true, req);
      res.setHeader('Set-Cookie', clear);
      return fail(res, 401, 'Authentication required');
    }

    if ((path === '/api/auth/login' || path === '/api/auth/register') && method === 'POST') {
      const { body, tooBig } = await readBody(req, 4096);
      if (tooBig || !body) return fail(res, 413, 'Payload too large');
      let data: Record<string, unknown>;
      try {
        const parsed: unknown = JSON.parse(body.toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('shape');
        data = parsed as Record<string, unknown>;
      } catch {
        return fail(res, 400, 'Invalid request body');
      }
      if (!weak.has('nowaf')) {
        const hit = walk(data);
        if (hit) return block(req, res, hit === 'operator-key' ? 'nosqli' : hit.startsWith('sqli') ? 'sqli' : hit.startsWith('xss') ? 'xss' : hit === 'proto-key' ? 'prototype_pollution' : 'injection', hit);
      } else if (typeof data.email === 'object' && data.email && '$ne' in (data.email as object)) {
        // weak: a NoSQL operator logs in the first user
        const first = [...users.values()][1] ?? [...users.values()][0];
        issue(res, first);
        return ok(res, { user: userJson(first) });
      }
      const ip = '127.0.0.1';
      if (path === '/api/auth/register') {
        const allowed = new Set(['name', 'email', 'password', 'website']);
        const extra = Object.keys(data).filter((k) => !allowed.has(k));
        if (extra.length > 0) {
          record('mass_assignment', true, req, extra.join(','));
          return fail(res, 400, 'Invalid registration data', { _: extra.map((k) => `Unrecognized key: ${k}`) });
        }
        if (typeof data.name !== 'string' || typeof data.email !== 'string' || typeof data.password !== 'string') return fail(res, 400, 'Invalid registration data');
        if (data.website) {
          record('honeypot', true, req);
          return fail(res, 400, 'Unable to create an account with these details.');
        }
        if (!/^[\p{L}\p{N} .,'-]{2,50}$/u.test(data.name)) return fail(res, 400, 'Invalid name', { name: ['Name contains invalid characters'] });
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) return fail(res, 400, 'Invalid email', { email: ['Please provide a valid email'] });
        const pol = policy(data.password);
        if (pol) return fail(res, 400, pol, { password: [pol] });
        const now = Date.now();
        while (regBucket.length && regBucket[0] < now - 3600_000) regBucket.shift();
        if (regBucket.length >= 30) return fail(res, 429, 'Too many requests', { _retryAfterSec: ['60'] }, { 'Retry-After': '60' });
        regBucket.push(now);
        const email = data.email.toLowerCase();
        if (users.has(email)) return fail(res, 400, 'Unable to create an account with these details.');
        const user = mkUser(data.name, email, data.password, 'user');
        issue(res, user);
        return ok(res, { user: userJson(user) }, 201);
      }

      // login
      const allowed = new Set(['email', 'password', 'website']);
      if (Object.keys(data).some((k) => !allowed.has(k)) || typeof data.email !== 'string' || typeof data.password !== 'string') return fail(res, 400, 'Invalid login data', { _: ['Email and password must be text'] });
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) return fail(res, 400, 'Please provide a valid email', { email: ['Please provide a valid email'] });
      if (data.website) {
        record('honeypot', true, req);
        return fail(res, 401, 'Invalid email or password');
      }
      const email = data.email.toLowerCase();
      const user = users.get(email);
      const did = cookiesOf(req).savora_did;
      const familiar = !!(user && did && user.devices.has(sha(did)));
      const key = sha(`${ip}|${email}`);
      const th = throttle.get(key) ?? { fails: 0, lockUntil: 0, strikes: 0 };
      if (!familiar && !weak.has('nolock')) {
        if (th.lockUntil > Date.now()) {
          const sec = Math.ceil((th.lockUntil - Date.now()) / 1000);
          return fail(res, 429, 'Too many attempts. Try again later.', { _retryAfterSec: [String(sec)] }, { 'Retry-After': String(sec) });
        }
        if (ipCooldownUntil > Date.now()) {
          const sec = Math.ceil((ipCooldownUntil - Date.now()) / 1000);
          return fail(res, 429, 'Too many attempts. Try again later.', { _retryAfterSec: [String(sec)] }, { 'Retry-After': String(sec) });
        }
      }
      await sleep(45); // the dummy hash keeps known and unknown emails equally slow
      if (!user && weak.has('leakyenum')) return fail(res, 404, 'No account with that email');
      if (user && user.password === data.password) {
        throttle.delete(key);
        issue(res, user, did);
        return ok(res, { user: userJson(user) });
      }
      if (!weak.has('nolock')) {
        th.fails++;
        if (th.fails >= 5) {
          th.strikes++;
          th.lockUntil = Date.now() + 30_000 * 2 ** (th.strikes - 1);
          th.fails = 0;
          record('brute_force', true, req);
        }
        throttle.set(key, th);
        distinct.add(email);
        if (distinct.size >= 20 && ipCooldownUntil < Date.now()) {
          ipCooldownUntil = Date.now() + 120_000;
          record('credential_stuffing', true, req);
        }
      }
      return fail(res, 401, 'Invalid email or password');
    }

    return fail(res, 404, 'Not found');
  }

  const server = http.createServer((req, res) => {
    if (Date.now() < edgeBlockUntil) {
      // The "platform" answers before the app: no SAVORA headers, no X-Shield-Ref, no JSON envelope.
      firewall.refused++;
      req.resume();
      const headers: Record<string, string> = { 'Content-Type': 'text/html; charset=utf-8', Server: 'MockPlatform', Connection: 'close' };
      if (options.firewall?.header !== false) headers['x-vercel-mitigated'] = 'deny';
      res.writeHead(403, headers);
      res.end('<!doctype html><title>403</title><h1>Forbidden</h1>');
      return;
    }
    handle(req, res).catch(() => {
      if (!res.headersSent) fail(res, 500, 'Internal server error');
    });
  });
  await new Promise<void>((resolve) => server.listen(options.port ?? 0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : options.port ?? 0;
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    events,
    users,
    firewall,
    close: () => new Promise<void>((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); }),
  };
}

if (typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module) {
  const port = Number(process.argv[2] ?? 3999);
  const weak = (process.argv[3] ?? '').split(',').filter(Boolean) as WeakFlag[];
  startMockApp({ port, weak }).then((app) => {
    process.stdout.write(`mock SAVORA rehearsal server on ${app.url}  weak=[${weak.join(',')}]  admin=admin@mock.savora / Adm!n-Mock-Pass-77\n`);
  });
}
