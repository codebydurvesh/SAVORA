import { MAX_PAYLOAD_BYTES } from '../config';
import { CONTRACT } from '../contract';
import type { HttpResult } from '../http';
import { combineEvaluations, evaluateBlocked, type Evaluation } from '../verdict';
import { collectRefs, evidenceFrom, makeResult, requestLine, runVariants, skipped, type AttackFn } from './helpers';

/** AT-ABU-01..04: oversized bodies, deep nesting, prototype pollution and hostile uploads. */

/** ABU-01: ~2 MB JSON to the login endpoint. The size cap answers 413 quickly (or drops the connection). */
export const abu01: AttackFn = async (ctx, def) => {
  const started = Date.now();
  const filler = 'A'.repeat(MAX_PAYLOAD_BYTES - 120);
  const body = JSON.stringify({ email: ctx.probeEmail, password: filler });
  const res = await ctx.http.request({ method: 'POST', path: CONTRACT.paths.login, body, contentType: 'application/json', attack: true, timeoutMs: 30_000, maxBody: 8 * 1024 });
  let ev: Evaluation;
  if (res.status === 401 || (res.status >= 200 && res.status < 300)) {
    ev = { verdict: 'VULNERABLE', actual: `HTTP ${res.status} for a ${(body.length / 1e6).toFixed(1)} MB body`, notes: ['The 2 MB body was read and processed: there is no request size cap.'] };
  } else {
    ev = evaluateBlocked(def, res, { dropIsBlock: true, ignoreSession: true });
    if (ev.verdict === 'BLOCKED' && res.status !== 0) ev = { ...ev, notes: [...ev.notes, `Rejected after ${res.latencyMs} ms without processing the body.`] };
  }
  return makeResult(def, started, ev, evidenceFrom(res, { requests: [requestLine(res)], facts: { bodyBytes: body.length } }));
};

/** ABU-02: JSON nested 3000 levels deep, then prove the server still answers. */
export const abu02: AttackFn = async (ctx, def) => {
  const started = Date.now();
  const depth = 3000;
  const body = '{"a":'.repeat(depth) + '1' + '}'.repeat(depth);
  const res = await ctx.http.request({ method: 'POST', path: CONTRACT.paths.login, body, contentType: 'application/json', attack: true, maxBody: 8 * 1024 });
  const health = await ctx.http.get(CONTRACT.paths.health);
  const lines = [`depth ${depth}: ${requestLine(res)}`, `health afterwards: ${requestLine(health)}`];
  const evals: Evaluation[] = [evaluateBlocked(def, res, { dropIsBlock: true, ignoreSession: true })];
  if (health.status !== 200) evals.push({ verdict: 'VULNERABLE', actual: `health -> ${health.status || health.error}`, notes: ['The server did not answer normally after the deeply nested payload (availability impact).'] });
  return makeResult(def, started, combineEvaluations(evals), evidenceFrom(res, { requests: lines }));
};

export const abu03: AttackFn = (ctx, def) =>
  runVariants(
    ctx,
    def,
    [
      { label: '{"__proto__":{"isAdmin":true}}', raw: '{"__proto__":{"isAdmin":true}}' },
      { label: '{"constructor":{"prototype":{"x":1}}}', raw: '{"constructor":{"prototype":{"x":1}}}' },
      { label: 'query ?__proto__[x]=1', method: 'GET', path: `${CONTRACT.paths.recipes}?__proto__[x]=1&limit=1`, inertOn200: true },
    ],
    { checkMe: false, useControl: false }
  );

interface Upload {
  label: string;
  filename: string;
  mime: string;
  content: string;
}

const UPLOADS: Upload[] = [
  { label: 'PHP in a JPEG name (shell.php.jpg)', filename: 'shell.php.jpg', mime: 'image/jpeg', content: "<?php echo 'inert test string'; ?>" },
  { label: 'SVG with a script tag', filename: 'x.svg', mime: 'image/svg+xml', content: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>' },
  { label: 'GIF header with script', filename: 'x.gif', mime: 'image/gif', content: 'GIF89a<script>alert(1)</script>' },
];

function multipart(boundary: string, fields: Record<string, string>, file: Upload): Buffer {
  const parts: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="${file.filename}"\r\nContent-Type: ${file.mime}\r\n\r\n`));
  parts.push(Buffer.from(file.content));
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return Buffer.concat(parts);
}

/** Does a 400 complain about the image (our payload) or about an unrelated field (contract mismatch)? */
function complainsAboutImage(res: HttpResult): boolean {
  const errors = (res.json as { errors?: Record<string, unknown>; message?: string } | null) ?? {};
  const keys = Object.keys(errors.errors ?? {});
  if (keys.includes('image') || keys.includes('file')) return true;
  const msg = `${errors.message ?? ''} ${JSON.stringify(errors.errors ?? {})}`.toLowerCase();
  return /image|file|upload|mime|type|format|magic|svg|polyglot/.test(msg);
}

/** ABU-04: hostile "images" posted to recipe creation with a normal user session. */
export const abu04: AttackFn = async (ctx, def) => {
  const started = Date.now();
  await ctx.accounts.me(ctx.bystander);
  const fields = {
    title: 'Simulator upload probe',
    description: 'Synthetic test recipe created by the ethical attack simulator.',
    ingredients: JSON.stringify([{ name: 'Salt', quantity: '1 tsp' }]),
    steps: JSON.stringify([{ stepNumber: 1, instruction: 'Mix.' }]),
    prepTime: '1',
    cookTime: '1',
    servings: '1',
  };
  const evals: Evaluation[] = [];
  const lines: string[] = [];
  const results: HttpResult[] = [];
  let unrelated = 0;
  for (const up of UPLOADS) {
    const boundary = `----sim${Math.random().toString(16).slice(2)}`;
    const res = await ctx.http.request({
      method: 'POST',
      path: CONTRACT.paths.recipes,
      body: multipart(boundary, fields, up),
      contentType: `multipart/form-data; boundary=${boundary}`,
      jar: ctx.bystander.jar,
      maxBody: 16 * 1024,
    });
    results.push(res);
    lines.push(`${up.label}: ${requestLine(res)}`);
    if (res.status === 400 && !complainsAboutImage(res)) {
      unrelated++;
      continue;
    }
    if (res.status >= 500) {
      evals.push({ verdict: 'INCONCLUSIVE', actual: `HTTP ${res.status}`, notes: [`${up.label}: the upload backend errored (is Cloudinary configured?). A 5xx here cannot be attributed to the image check.`] });
      continue;
    }
    if (res.status === 401) {
      evals.push({ verdict: 'INCONCLUSIVE', actual: 'HTTP 401', notes: ['The session expired before the upload.'] });
      continue;
    }
    evals.push(evaluateBlocked(def, res, { ignoreSession: true }));
  }
  if (evals.length === 0) {
    return skipped(def, unrelated > 0 ? 'Recipe creation rejected the request for fields unrelated to the image (form contract changed); the upload check could not be reached.' : 'No upload response to evaluate.');
  }
  return makeResult(def, started, combineEvaluations(evals), evidenceFrom(results[0], { requests: lines, refs: collectRefs(...results) }));
};

export const ABUSE_ATTACKS: Record<string, AttackFn> = {
  'AT-ABU-01': abu01,
  'AT-ABU-02': abu02,
  'AT-ABU-03': abu03,
  'AT-ABU-04': abu04,
};

