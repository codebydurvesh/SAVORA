import { CONTRACT } from '../contract';
import { combineEvaluations, evaluateBlocked, type Evaluation } from '../verdict';
import { collectRefs, evidenceFrom, makeResult, requestLine, runRegisterVariants, runVariants, skipped, type AttackFn } from './helpers';

/** AT-XSS-01..06. XSS-05 and XSS-06 need a real DOM and run only in visual mode. */

const HTML_REFLECTION = [
  /<script>\s*alert\(/i, // raw, unescaped script tag
  /<img[^>]*\sonerror\s*=/i,
  /<svg[^>]*\sonload\s*=/i,
];

/**
 * XSS-01 over HTTP: a 403 page is a block; a 200 page must not contain the payload as live markup. (Next embeds the
 * search text as escaped JSON inside the RSC payload, so the substring alert('XSS') alone is NOT a reflection.)
 * The authoritative proof - a browser that never shows a dialog - is visual scene V10.
 */
export const xss01: AttackFn = async (ctx, def) => {
  const started = Date.now();
  const payloads = [`<script>alert('XSS')</script>`, `"><img src=x onerror=alert(1)>`];
  const evals: Evaluation[] = [];
  const lines: string[] = [];
  const refs: string[] = [];
  let last = null as Awaited<ReturnType<typeof ctx.http.get>> | null;
  for (const p of payloads) {
    const res = await ctx.http.get(`${CONTRACT.pages.recipes}?search=${p}`, { accept: 'text/html,application/xhtml+xml' });
    last = res;
    lines.push(requestLine(res));
    refs.push(...collectRefs(res).filter((r) => !refs.includes(r)));
    if (res.status === 403 || res.status === 400) {
      evals.push(evaluateBlocked(def, res, { ignoreSession: true }));
    } else if (res.status === 200) {
      const live = HTML_REFLECTION.find((re) => re.test(res.body));
      evals.push(
        live
          ? { verdict: 'VULNERABLE', actual: 'HTTP 200, payload reflected as live markup', notes: ['The search text appears unescaped in the HTML: reflected XSS.'] }
          : { verdict: 'BLOCKED', actual: 'HTTP 200, payload inert (escaped)', notes: ['The page rendered the search text as inert, escaped data (no live markup).'], layer: 'Output escaping (React / Next)' }
      );
    } else {
      evals.push(evaluateBlocked(def, res, { ignoreSession: true }));
    }
  }
  return makeResult(def, started, combineEvaluations(evals), evidenceFrom(last, { refs, requests: lines, ref: refs[0] }));
};

export const xss02: AttackFn = (ctx, def) =>
  runRegisterVariants(ctx, def, [
    { label: '<img onerror>', name: `<img src=x onerror=alert('XSS')>` },
    { label: '<script>', name: `<script>alert('XSS')</script>` },
    { label: '"><svg onload>', name: `"><svg onload=alert(1)>` },
  ]);

export const xss03: AttackFn = async (ctx, def) => {
  if (!ctx.recipeId) return skipped(def, 'No recipe exists to comment on (seed the database first).');
  await ctx.accounts.me(ctx.bystander); // refresh the access token if it expired
  return runVariants(
    ctx,
    def,
    [{ label: '<script> comment', path: CONTRACT.paths.comment(ctx.recipeId), json: { text: `<script>alert('XSS')</script>` }, jar: ctx.bystander.jar }],
    { checkMe: false, useControl: false, attack: false }
  );
};

/** Obfuscated variants go through the strict (auth) profile: the login password field with an unknown synthetic email. */
export const xss04: AttackFn = (ctx, def) => {
  const pw = (text: string) => ({ email: ctx.probeEmail, password: text });
  return runVariants(ctx, def, [
    { label: 'percent-encoded <script>', json: pw('%3Cscript%3Ealert(1)%3C/script%3E') },
    { label: 'slash-separated attribute', json: pw('<ScRiPt/src=//x>') },
    { label: 'svg onload', json: pw('<svg/onload=alert(1)>') },
    { label: 'javascript&colon;', json: pw('javascript&colon;alert(1)') },
    { label: 'full-width script', json: pw('＜script＞alert(1)＜/script＞') },
  ]);
};

export const xss05: AttackFn = async (_ctx, def) =>
  skipped(def, 'Needs a real browser DOM (counts <b> elements inside the comment). Run visual mode (scene V5): `npm run attack:sim:visual`.');

export const xss06: AttackFn = async (_ctx, def) =>
  skipped(def, 'Needs a logged-in admin browser. Run visual mode (scene V9, Security Center finale) with SEED_ADMIN_EMAIL/PASSWORD in .env.local.');

export const XSS_ATTACKS: Record<string, AttackFn> = {
  'AT-XSS-01': xss01,
  'AT-XSS-02': xss02,
  'AT-XSS-03': xss03,
  'AT-XSS-04': xss04,
  'AT-XSS-05': xss05,
  'AT-XSS-06': xss06,
};
