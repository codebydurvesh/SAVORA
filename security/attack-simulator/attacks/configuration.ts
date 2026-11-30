import { CONTRACT } from '../contract';
import { randomId } from '../secrets';
import type { HttpResult } from '../http';
import {
  combineEvaluations,
  evaluateCookies,
  evaluateCve,
  evaluateFraming,
  evaluateHeaders,
  evaluateLeaks,
  type CveProbe,
  type Evaluation,
  type HeaderCheck,
} from '../verdict';
import { evidenceFrom, makeResult, requestLine, skipped, type AttackFn } from './helpers';

/** AT-CFG-01..05: headers, framing, cookie flags, the CVE-2025-29927 bypass header and error leakage. */

export const cfg01: AttackFn = async (ctx, def) => {
  const started = Date.now();
  const page = await ctx.http.get(CONTRACT.pages.login);
  const api = await ctx.http.get(CONTRACT.paths.health);
  const https = ctx.https;
  const pageEval = evaluateHeaders(page.headers, { https });
  const apiEval = evaluateHeaders(api.headers, { https, api: true });
  const checks = (label: string, list: HeaderCheck[]) => list.map((c) => `${label} | ${c.ok ? 'PASS' : c.relaxed ? 'RELAXED' : 'FAIL'} | ${c.name}: ${c.detail}`);
  const ev = combineEvaluations([pageEval, apiEval]);
  const lines = [requestLine(page), requestLine(api), ...checks('/login', pageEval.checks), ...checks('/api/health', apiEval.checks)];
  return makeResult(def, started, { ...ev, actual: `/login ${pageEval.actual}; /api/health ${apiEval.actual}` }, evidenceFrom(page, { requests: lines, facts: { https } }));
};

export const cfg02: AttackFn = async (ctx, def) => {
  const started = Date.now();
  const page = await ctx.http.get(CONTRACT.pages.login);
  const ev = evaluateFraming(page.headers);
  return makeResult(def, started, ev, evidenceFrom(page, { requests: [requestLine(page)] }), {
    notes: [...ev.notes, 'Browser proof (a page that frames /login and is refused) runs in visual scene V7.'],
  });
};

export const cfg03: AttackFn = async (ctx, def) => {
  const started = Date.now();
  const reg = ctx.victim.registerResult;
  const login = ctx.controls.loginResult;
  if (!reg && !login) return skipped(def, 'No signup or login response was captured (account setup failed).');
  const evals: Evaluation[] = [];
  const lines: string[] = [];
  for (const [label, r] of [['signup', reg], ['login', login]] as const) {
    if (!r) continue;
    lines.push(`${label}: ${requestLine(r)} cookies: ${r.setCookies.map((c) => c.split('=')[0]).join(', ') || 'none'}`);
    evals.push(evaluateCookies(r.setCookies, r.body, { https: ctx.https }));
  }
  return makeResult(def, started, combineEvaluations(evals), evidenceFrom(reg ?? login, { requests: lines }));
};

const BYPASS_VALUES = [
  'middleware',
  'src/middleware',
  'middleware:middleware:middleware:middleware:middleware',
  'src/middleware:src/middleware:src/middleware:src/middleware:src/middleware',
];

export const cfg04: AttackFn = async (ctx, def) => {
  const started = Date.now();
  const probes: CveProbe[] = [];
  const lines: string[] = [];
  let last: HttpResult | null = null;
  for (const value of BYPASS_VALUES) {
    const label = value.length > 24 ? `${value.slice(0, 21)}...` : value;
    const page = await ctx.http.get(CONTRACT.pages.security, { headers: { 'x-middleware-subrequest': value }, accept: 'text/html' });
    last = page;
    lines.push(`/security [${label}]: ${requestLine(page)}`);
    probes.push({ label: `/security [${label}]`, status: page.status, protectedContent: page.status === 200 && /security-dashboard|Security Center|live-feed/i.test(page.body) });
    const api = await ctx.http.get(CONTRACT.paths.securityOverview, { headers: { 'x-middleware-subrequest': value } });
    lines.push(`/api/security/overview [${label}]: ${requestLine(api)}`);
    probes.push({ label: `/api/security/overview [${label}]`, status: api.status, protectedContent: api.status === 200 && /"totals"|"byType"|"success"\s*:\s*true/.test(api.body) });
  }
  const ev = evaluateCve(probes);
  return makeResult(def, started, ev, evidenceFrom(last, { requests: lines, facts: { installedNext: ctx.nextVersion ?? 'unknown (local node_modules)' } }), {
    notes: [...ev.notes, `Installed next version (local node_modules): ${ctx.nextVersion ?? 'unknown'}. CVE-2025-29927 is fixed in 15.2.3 and later.`],
  });
};

export const cfg05: AttackFn = async (ctx, def) => {
  const started = Date.now();
  const missing = `/api/does-not-exist-${randomId(6)}`;
  const probes = [
    { label: 'malformed JSON {', res: await ctx.http.request({ method: 'POST', path: CONTRACT.paths.login, body: '{', contentType: 'application/json', attack: true }) },
    { label: 'wrong method PUT', res: await ctx.http.request({ method: 'PUT', path: CONTRACT.paths.login, json: {}, attack: true }) },
    { label: 'unknown API route', res: await ctx.http.get(missing) },
    { label: 'unknown page', res: await ctx.http.get(`/no-such-page-${randomId(6)}`) },
  ];
  const ev = evaluateLeaks(probes.map((p) => ({ label: p.label, status: p.res.status, body: p.res.body, headers: p.res.headers })));
  return makeResult(def, started, ev, evidenceFrom(probes[0].res, { requests: probes.map((p) => `${p.label}: ${requestLine(p.res)}`) }));
};

export const CONFIG_ATTACKS: Record<string, AttackFn> = {
  'AT-CFG-01': cfg01,
  'AT-CFG-02': cfg02,
  'AT-CFG-03': cfg03,
  'AT-CFG-04': cfg04,
  'AT-CFG-05': cfg05,
};
