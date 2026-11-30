/**
 * Security-header grader (pure). The Security Center fetches its own pages in the browser, reads the response headers
 * and grades them. Weighted pass ratio -> A..F. Dev builds legitimately relax two things (`unsafe-eval`, no HSTS on
 * http) and are reported as warnings / not-applicable rather than failures.
 */
export type CheckStatus = 'pass' | 'warn' | 'fail' | 'na';

export interface HeaderCheck {
  id: string;
  label: string;
  status: CheckStatus;
  detail: string;
  weight: number;
}

export interface HeaderGrade {
  score: number;
  grade: 'A' | 'B' | 'C' | 'D' | 'F';
  checks: HeaderCheck[];
}

export interface GradeOptions {
  https: boolean;
  /** true for `next dev` (CSP allows unsafe-eval, HSTS not sent) */
  dev?: boolean;
}

function directive(csp: string, name: string): string | null {
  for (const part of csp.split(';')) {
    const t = part.trim();
    if (t === name || t.startsWith(`${name} `)) return t;
  }
  return null;
}

export function gradeHeaders(raw: Record<string, string | null | undefined>, opts: GradeOptions): HeaderGrade {
  const h: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) if (v != null) h[k.toLowerCase()] = v;
  const checks: HeaderCheck[] = [];
  const add = (id: string, label: string, status: CheckStatus, detail: string, weight: number) => checks.push({ id, label, status, detail, weight });

  const csp = h['content-security-policy'] ?? '';
  const reportOnly = !csp && !!h['content-security-policy-report-only'];
  const policy = csp || h['content-security-policy-report-only'] || '';
  if (!policy) add('csp', 'Content-Security-Policy', 'fail', 'No CSP header: injected scripts would run.', 3);
  else if (reportOnly) add('csp', 'Content-Security-Policy', 'warn', 'Report-only mode: violations are logged but not blocked.', 3);
  else add('csp', 'Content-Security-Policy', 'pass', 'Enforced.', 3);

  const script = directive(policy, 'script-src') ?? '';
  if (!policy) add('csp-script', 'Script sources use a nonce', 'fail', 'No script-src.', 3);
  else if (!/'nonce-[^']+'/.test(script)) add('csp-script', 'Script sources use a nonce', 'fail', 'script-src has no nonce.', 3);
  else if (script.includes("'unsafe-inline'") && !script.includes("'strict-dynamic'")) add('csp-script', 'Script sources use a nonce', 'fail', "script-src allows 'unsafe-inline'.", 3);
  else if (script.includes("'unsafe-eval'")) add('csp-script', 'Script sources use a nonce', opts.dev ? 'warn' : 'fail', "'unsafe-eval' present (development build only).", 3);
  else add('csp-script', 'Script sources use a nonce', 'pass', 'Nonce + strict-dynamic, no unsafe-inline / unsafe-eval.', 3);

  const fa = directive(policy, 'frame-ancestors');
  const xfo = (h['x-frame-options'] ?? '').toUpperCase();
  if (fa?.includes("'none'") || xfo === 'DENY') add('framing', 'Clickjacking protection', 'pass', fa ? "frame-ancestors 'none'" : 'X-Frame-Options: DENY', 2);
  else if (xfo === 'SAMEORIGIN' || fa?.includes("'self'")) add('framing', 'Clickjacking protection', 'warn', 'Same-origin framing allowed.', 2);
  else add('framing', 'Clickjacking protection', 'fail', 'The page can be embedded in a hostile frame.', 2);

  add('nosniff', 'X-Content-Type-Options', (h['x-content-type-options'] ?? '').toLowerCase() === 'nosniff' ? 'pass' : 'fail', h['x-content-type-options'] ?? 'missing', 1);

  const rp = (h['referrer-policy'] ?? '').toLowerCase();
  if (!rp) add('referrer', 'Referrer-Policy', 'fail', 'missing', 1);
  else if (['no-referrer', 'same-origin', 'strict-origin', 'strict-origin-when-cross-origin', 'origin-when-cross-origin'].includes(rp)) add('referrer', 'Referrer-Policy', 'pass', rp, 1);
  else add('referrer', 'Referrer-Policy', 'warn', rp, 1);

  add('permissions', 'Permissions-Policy', h['permissions-policy'] ? 'pass' : 'fail', h['permissions-policy'] ?? 'missing', 1);
  add('coop', 'Cross-Origin-Opener-Policy', h['cross-origin-opener-policy'] ? 'pass' : 'warn', h['cross-origin-opener-policy'] ?? 'missing', 1);

  if (!opts.https) add('hsts', 'Strict-Transport-Security', 'na', 'Only meaningful over HTTPS (not applicable on http://localhost).', 2);
  else {
    const m = /max-age=(\d+)/i.exec(h['strict-transport-security'] ?? '');
    if (!m) add('hsts', 'Strict-Transport-Security', 'fail', 'missing', 2);
    else add('hsts', 'Strict-Transport-Security', Number(m[1]) >= 15_552_000 ? 'pass' : 'warn', h['strict-transport-security'] ?? '', 2);
  }

  add('powered-by', 'No X-Powered-By', h['x-powered-by'] ? 'fail' : 'pass', h['x-powered-by'] ? `leaks "${h['x-powered-by']}"` : 'hidden', 1);

  let got = 0;
  let max = 0;
  for (const c of checks) {
    if (c.status === 'na') continue;
    max += c.weight;
    got += c.status === 'pass' ? c.weight : c.status === 'warn' ? c.weight * 0.5 : 0;
  }
  const score = max ? Math.round((got / max) * 100) : 0;
  const grade = score >= 95 ? 'A' : score >= 85 ? 'B' : score >= 70 ? 'C' : score >= 55 ? 'D' : 'F';
  return { score, grade, checks };
}
