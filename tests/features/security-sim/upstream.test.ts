import { describe, expect, it } from 'vitest';
import { stripAnsi } from '../../../security/attack-simulator/ansi';
import { getDef } from '../../../security/attack-simulator/catalogue';
import { renderConsole } from '../../../security/attack-simulator/report/console';
import { renderHtml } from '../../../security/attack-simulator/report/html';
import { collateralFrom, mayRerunAfterPlatformBlock } from '../../../security/attack-simulator/runner';
import { mergeByAttack, summarise } from '../../../security/attack-simulator/score';
import type { AttackResult, RunReport } from '../../../security/attack-simulator/types';
import {
  applyUpstreamImpact,
  countResponse,
  emptyTraffic,
  isSavoraResponse,
  notRunResult,
  platformOutcomeText,
  touchedByPlatform,
  trafficSince,
  upstreamRefusal,
  UpstreamGuard,
  type GuardLimits,
  type ResponseShape,
} from '../../../security/attack-simulator/upstream';

/**
 * Hosting-platform firewall awareness (security/attack-simulator/upstream.ts): a request refused by Vercel before it
 * reached SAVORA must never be read as a SAVORA failure (VULNERABLE) or a SAVORA success (BLOCKED).
 */

const json = (body: unknown) => JSON.stringify(body);

const VERCEL_DENY: ResponseShape = { status: 403, headers: { 'x-vercel-mitigated': 'deny', 'content-type': 'text/html' }, body: '<h1>Forbidden</h1>' };
const UNTAGGED_403: ResponseShape = { status: 403, headers: { 'content-type': 'text/html', server: 'Vercel' }, body: '<html><body>Forbidden</body></html>' };
const HEALTH_OK: ResponseShape = { status: 200, headers: { 'content-type': 'application/json' }, body: json({ success: true, message: 'SAVORA API is running' }) };

function result(over: Partial<AttackResult> = {}): AttackResult {
  const def = getDef('AT-AUTH-01');
  return {
    id: def.id,
    name: def.name,
    suite: def.suite,
    owasp: def.owasp,
    severity: def.severity,
    mode: 'api',
    verdict: 'VULNERABLE',
    layer: def.layer,
    payload: def.payload,
    expected: def.expected,
    actual: 'statuses 403,403,403,403,403,403,403,403',
    notes: ['No lockout after 8 wrong passwords: brute force is not throttled.'],
    evidence: { status: 403 },
    durationMs: 5,
    ...over,
  };
}

describe('upstreamRefusal: did SAVORA or the hosting platform refuse the request?', () => {
  it('attributes a response marked x-vercel-mitigated to the Vercel firewall', () => {
    expect(upstreamRefusal(VERCEL_DENY)).toMatch(/^Vercel Firewall \(x-vercel-mitigated: deny\)/);
    expect(upstreamRefusal({ ...VERCEL_DENY, status: 429, headers: { 'x-vercel-mitigated': 'challenge' } })).toContain('challenge');
  });

  it('never attributes a SAVORA shield block to the platform (JSON or HTML page, both carry X-Shield-Ref)', () => {
    const jsonBlock = { status: 403, headers: { 'x-shield-ref': 'EVT-6Q9PK5BY', 'content-type': 'application/json' }, body: json({ success: false, message: 'Request blocked by SAVORA Shield (ref EVT-6Q9PK5BY)' }) };
    const htmlBlock = { status: 403, headers: { 'x-shield-ref': 'EVT-6Q9PK5BY', 'content-type': 'text/html' }, body: '<main role="alert">Request blocked by SAVORA Shield</main>' };
    const sizeCap = { status: 413, headers: { 'x-shield-ref': 'EVT-CBR6SV77' }, body: '' };
    for (const r of [jsonBlock, htmlBlock, sizeCap]) {
      expect(isSavoraResponse(r)).toBe(true);
      expect(upstreamRefusal(r)).toBeNull();
    }
  });

  it("never attributes SAVORA's JSON envelope refusals (access control 403, lockout 429, middleware fallback)", () => {
    const forbidden = { status: 403, headers: { 'content-type': 'application/json' }, body: json({ success: false, message: 'Forbidden' }) };
    const locked = { status: 429, headers: { 'retry-after': '60' }, body: json({ success: false, message: 'Too many attempts', errors: { _retryAfterSec: ['60'] } }) };
    const fallback = { status: 403, headers: {}, body: 'Request blocked by SAVORA Shield' };
    for (const r of [forbidden, locked, fallback]) expect(upstreamRefusal(r)).toBeNull();
  });

  it('attributes an untagged 403 or 429 to the platform even without the Vercel header', () => {
    expect(upstreamRefusal(UNTAGGED_403)).toMatch(/HTTP 403 without SAVORA's fingerprint/);
    expect(upstreamRefusal({ status: 429, headers: { 'content-type': 'text/plain' }, body: 'Too Many Requests' })).toMatch(/HTTP 429/);
    // a JSON body that is not SAVORA's envelope is not a SAVORA answer either
    expect(upstreamRefusal({ status: 403, headers: { 'content-type': 'application/json' }, body: json({ error: { code: 'FORBIDDEN' } }) })).not.toBeNull();
  });

  it('only refusals count: success, redirects, 401, 404, 5xx and "no response" are never platform refusals', () => {
    for (const status of [0, 200, 201, 307, 400, 401, 404, 405, 413, 500, 502, 504]) {
      expect(upstreamRefusal({ status, headers: { 'content-type': 'text/html' }, body: '<h1>page</h1>' }), `status ${status}`).toBeNull();
    }
    // the Vercel header on a success response (a passed challenge) is not a refusal
    expect(upstreamRefusal({ status: 200, headers: { 'x-vercel-mitigated': 'challenge' }, body: '' })).toBeNull();
  });

  it("recognises the exact refusal Vercel sent on the first production run (JSON, Retry-After 30, no SAVORA stamp)", () => {
    // INJ-15 onwards: 403 application/json, retry-after 30, no X-Shield-Ref, no X-Frame-Options, answered in ~20 ms
    const headers = { 'content-type': 'application/json', 'retry-after': '30', 'cache-control': 'private, no-store, max-age=0' };
    expect(upstreamRefusal({ status: 403, headers, body: json({ error: { code: 'forbidden', message: 'Forbidden' } }) })).not.toBeNull();
    expect(upstreamRefusal({ status: 403, headers })).not.toBeNull(); // browser mode: the JSON content type proves nothing
    // the HTML variant (reflected-XSS page request) had no EVT reference in the page either
    expect(upstreamRefusal({ status: 403, headers: { ...headers, 'content-type': 'text/html; charset=utf-8' }, body: '<html>Forbidden</html>' })).not.toBeNull();
  });

  it("browser mode (body not read): SAVORA's middleware stamp (X-Frame-Options) or X-Shield-Ref decide, never the content type", () => {
    expect(upstreamRefusal({ status: 403, headers: { 'content-type': 'application/json', 'x-frame-options': 'DENY' } })).toBeNull();
    expect(upstreamRefusal({ status: 403, headers: { 'content-type': 'text/html', 'x-frame-options': 'DENY' } })).toBeNull();
    expect(upstreamRefusal({ status: 403, headers: { 'x-shield-ref': 'EVT-AAAAAAAA', 'content-type': 'text/html' } })).toBeNull();
    expect(upstreamRefusal({ status: 403, headers: { 'content-type': 'application/json' } })).not.toBeNull();
    expect(upstreamRefusal({ status: 403, headers: { 'content-type': 'text/html' } })).not.toBeNull();
    // an empty body falls back to the same header check
    expect(upstreamRefusal({ status: 429, headers: { 'x-frame-options': 'DENY' }, body: '' })).toBeNull();
    expect(upstreamRefusal({ status: 429, headers: {}, body: '' })).not.toBeNull();
  });
});

describe('mayRerunAfterPlatformBlock: re-run only from a clean state', () => {
  it('re-runs an attack SAVORA saw none of, whatever the suite', () => {
    expect(mayRerunAfterPlatformBlock({ id: 'AT-AUTH-01', suite: 'auth' }, { refused: 8, of: 8 })).toBe(true);
    expect(mayRerunAfterPlatformBlock({ id: 'AT-SESS-06', suite: 'session' }, { refused: 1, of: 1 })).toBe(true);
  });

  it('never repeats a half-seen stateful attack (brute force, session tests)', () => {
    expect(mayRerunAfterPlatformBlock({ id: 'AT-AUTH-01', suite: 'auth' }, { refused: 3, of: 8 })).toBe(false);
    expect(mayRerunAfterPlatformBlock({ id: 'AT-SESS-07', suite: 'session' }, { refused: 1, of: 4 })).toBe(false);
    expect(mayRerunAfterPlatformBlock({ id: 'AT-COL-02', suite: 'collateral' }, { refused: 1, of: 2 })).toBe(false);
  });

  it('repeats stateless suites even when SAVORA saw part of them (same rule as the Retry-After retry)', () => {
    expect(mayRerunAfterPlatformBlock({ id: 'AT-INJ-01', suite: 'injection' }, { refused: 2, of: 6 })).toBe(true);
    expect(mayRerunAfterPlatformBlock({ id: 'AT-CFG-04', suite: 'config' }, { refused: 1, of: 3 })).toBe(true);
  });

  it('never repeats credential stuffing (the 25-attempt cap is per run) and nothing without platform refusals', () => {
    expect(mayRerunAfterPlatformBlock({ id: 'AT-AUTH-02', suite: 'auth' }, { refused: 25, of: 25 })).toBe(false);
    expect(mayRerunAfterPlatformBlock({ id: 'AT-INJ-01', suite: 'injection' }, undefined)).toBe(false);
    expect(mayRerunAfterPlatformBlock({ id: 'AT-AUTH-01', suite: 'auth' }, { refused: 0, of: 0 })).toBe(false);
  });
});

describe('traffic counters', () => {
  it('counts responses and platform refusals and reports the difference between two snapshots', () => {
    const t = emptyTraffic();
    countResponse(t, 200, null);
    const before = { ...t };
    countResponse(t, 0, null); // no response: not counted as a response
    countResponse(t, 403, 'Vercel Firewall (x-vercel-mitigated: deny)');
    countResponse(t, 401, null);
    expect(t).toEqual({ responses: 3, upstream: 1, lastSource: 'Vercel Firewall (x-vercel-mitigated: deny)' });
    expect(trafficSince(t, before)).toEqual({ responses: 2, upstream: 1, source: 'Vercel Firewall (x-vercel-mitigated: deny)' });
    expect(trafficSince(t, t)).toEqual({ responses: 0, upstream: 0, source: null });
  });
});

describe('applyUpstreamImpact: verdict correction', () => {
  it('turns a VULNERABLE built on platform refusals into INCONCLUSIVE and keeps the raw verdict', () => {
    const r = applyUpstreamImpact(result(), { refused: 8, of: 8, source: 'Vercel Firewall (x-vercel-mitigated: deny)' });
    expect(r.verdict).toBe('INCONCLUSIVE');
    expect(r.layer).toMatch(/Hosting platform firewall/);
    expect(r.notes[0]).toMatch(/8 of 8 request\(s\) were refused by the hosting platform before they reached SAVORA/);
    expect(r.notes[0]).toMatch(/would have read VULNERABLE/);
    expect(r.notes[1]).toMatch(/No lockout after 8 wrong passwords/); // the original note is kept
    expect(r.evidence.upstream).toEqual({ refused: 8, of: 8, source: 'Vercel Firewall (x-vercel-mitigated: deny)', verdictBefore: 'VULNERABLE' });
    expect(r.evidence.status).toBe(403);
    expect(touchedByPlatform(r)).toBe(true);
  });

  it('never claims BLOCKED for an attack the platform stopped either', () => {
    const r = applyUpstreamImpact(result({ verdict: 'BLOCKED', notes: [] }), { refused: 1, of: 4, source: 'x' });
    expect(r.verdict).toBe('INCONCLUSIVE');
    expect(r.evidence.upstream?.verdictBefore).toBe('BLOCKED');
  });

  it('leaves an attack untouched when nothing was refused upstream', () => {
    const original = result();
    expect(applyUpstreamImpact(original, { refused: 0, of: 8, source: 'x' })).toBe(original);
    expect(touchedByPlatform(original)).toBe(false);
  });

  it('reports attacks that were never sent as INCONCLUSIVE "not run"', () => {
    const r = notRunResult(getDef('AT-COL-03'), 'api', 'Vercel Firewall (x-vercel-mitigated: deny)', 360);
    expect(r).toMatchObject({ id: 'AT-COL-03', verdict: 'INCONCLUSIVE', actual: 'not run', mode: 'api' });
    expect(r.notes[0]).toMatch(/Not run: the hosting platform was still blocking this IP after a 360s pause/);
    expect(r.evidence.upstream).toEqual({ refused: 0, of: 0, source: 'Vercel Firewall (x-vercel-mitigated: deny)', verdictBefore: null });
  });
});

describe('UpstreamGuard: pause instead of attacking into a platform block', () => {
  const LIMITS: GuardLimits = { budgetMs: 3000, pollMs: 1000, cleanupExtraMs: 2000 };

  function fake(sequence: ResponseShape[], limits: GuardLimits = LIMITS, aborted = () => false) {
    const slept: number[] = [];
    const logs: string[] = [];
    let probes = 0;
    const guard = new UpstreamGuard(
      {
        probe: async () => sequence[Math.min(probes++, sequence.length - 1)],
        sleep: async (ms) => {
          slept.push(ms);
        },
        log: (l) => logs.push(stripAnsi(l)),
        isAborted: aborted,
      },
      limits
    );
    return { guard, slept, logs, probes: () => probes };
  }

  it('a healthy site costs one probe and no waiting', async () => {
    const f = fake([HEALTH_OK]);
    expect(await f.guard.ensureClear()).toBe('clear');
    expect(f.probes()).toBe(1);
    expect(f.slept).toEqual([]);
    expect(f.guard.incidents).toEqual([]);
  });

  it('polls the health route until the block lifts, then reports the pause', async () => {
    const f = fake([VERCEL_DENY, VERCEL_DENY, HEALTH_OK]);
    expect(await f.guard.ensureClear()).toBe('lifted');
    expect(f.slept).toEqual([1000, 1000]);
    expect(f.guard.incidents).toEqual([{ purpose: 'attacks', source: 'Vercel Firewall (x-vercel-mitigated: deny)', waitedSec: 2, lifted: true }]);
    expect(f.guard.remainingMs).toBe(1000);
    expect(f.logs.join('\n')).toMatch(/not SAVORA's\. Pausing all attack traffic/);
    expect(f.logs.join('\n')).toMatch(/lifted after 2s/);
  });

  it('gives up when the shared budget is spent, and the clean-up still gets its own extra allowance', async () => {
    const f = fake([UNTAGGED_403]);
    expect(await f.guard.ensureClear('attacks')).toBe('stuck');
    expect(f.slept).toEqual([1000, 1000, 1000]);
    expect(f.guard.remainingMs).toBe(0);
    expect(f.guard.lastStuckSource).toMatch(/HTTP 403 without SAVORA's fingerprint/);

    // budget used up: an attack pause does not wait at all
    expect(await f.guard.ensureClear('attacks')).toBe('stuck');
    expect(f.slept).toHaveLength(3);
    expect(f.logs.join('\n')).toMatch(/pause budget is used up/);

    // the clean-up may still wait cleanupExtraMs so no test account is left behind
    expect(await f.guard.ensureClear('clean-up')).toBe('stuck');
    expect(f.slept).toEqual([1000, 1000, 1000, 1000, 1000]);
    expect(f.guard.waitedSec).toBe(5);
  });

  it('stops waiting on Ctrl+C', async () => {
    let abort = false;
    const f = fake([VERCEL_DENY], LIMITS, () => abort);
    abort = true;
    expect(await f.guard.ensureClear()).toBe('stuck');
    expect(f.slept).toEqual([]);
  });

  it('treats a probe without any answer as "not a platform block" but never hides the request budget', async () => {
    const broken = new UpstreamGuard({ probe: async () => Promise.reject(new Error('ECONNRESET')), sleep: async () => undefined, log: () => undefined });
    expect(await broken.ensureClear()).toBe('clear');
    const budgetErr = Object.assign(new Error('request budget of 500 exceeded'), { name: 'BudgetExceededError' });
    const spent = new UpstreamGuard({ probe: async () => Promise.reject(budgetErr), sleep: async () => undefined, log: () => undefined });
    await expect(spent.ensureClear()).rejects.toThrow('request budget');
  });
});

describe('scoring and reporting with platform refusals', () => {
  const touched = applyUpstreamImpact(result({ mode: 'visual' }), { refused: 3, of: 3, source: 'Vercel Firewall (x-vercel-mitigated: deny)' });

  it('a twin that reached SAVORA wins over a twin the platform refused, whatever their verdicts', () => {
    const clean = result({ verdict: 'BLOCKED', actual: 'statuses 401,401,401,401,401,429,429,429', notes: [] });
    const [merged] = mergeByAttack([touched, clean]);
    expect(merged.verdict).toBe('BLOCKED');
    expect(merged.also).toEqual([touched]);
    // both refused: the attack stays inconclusive (never VULNERABLE)
    const [both] = mergeByAttack([touched, applyUpstreamImpact(result(), { refused: 8, of: 8, source: 'x' })]);
    expect(both.verdict).toBe('INCONCLUSIVE');
  });

  it('explains the outcome: all re-run cleanly, or how many attacks stayed unjudged', () => {
    expect(platformOutcomeText(0)).toMatch(/re-run after the block lifted, so all verdicts describe SAVORA itself/);
    expect(platformOutcomeText(3)).toBe('3 attack(s) could not be judged because of it: INCONCLUSIVE, not VULNERABLE, and excluded from the score.');
  });

  it('platform-refused attacks are excluded from the score and never count as vulnerable', () => {
    const s = summarise([touched, result({ id: 'AT-INJ-01', verdict: 'BLOCKED' })]);
    expect(s.vulnerable).toBe(0);
    expect(s.inconclusive).toBe(1);
    expect(s.score).toBe(100);
  });

  it('collateral checks the platform refused are "could not be judged", not failures', () => {
    const def = getDef('AT-COL-01');
    const col = applyUpstreamImpact(result({ id: def.id, name: def.name, suite: 'collateral', actual: 'login -> 403', notes: ['The bystander could not log in after the attacks.'] }), { refused: 1, of: 1, source: 'Vercel Firewall (x-vercel-mitigated: deny)' });
    const [check] = collateralFrom([col]);
    expect(check).toMatchObject({ name: def.name, passed: false, inconclusive: true });

    const report: RunReport = {
      meta: {
        runId: 'r',
        startedAt: 's',
        finishedAt: 'f',
        target: 'https://savora-new.vercel.app',
        mode: 'all',
        nextVersion: '15.5.0',
        nodeVersion: process.version,
        requestsSent: 279,
        requestBudget: 500,
        adminEvidence: true,
        hostingFirewall: { refusals: 57, pauses: 2, waitedSec: 140, stillBlocked: false, unjudged: 1 },
        accountsCreated: 4,
        accountsDeleted: 4,
        cleanupVerified: true,
        tool: 't',
      },
      results: [col, result({ id: 'AT-INJ-01', verdict: 'BLOCKED', notes: [] })],
      collateral: [check],
      summary: summarise([col, result({ id: 'AT-INJ-01', verdict: 'BLOCKED', notes: [] })]),
    };

    const text = stripAnsi(renderConsole(report));
    expect(text).toContain('[ ?? ] Bystander unaffected');
    expect(text).not.toContain('[FAIL]');
    expect(text).toContain('Hosting platform firewall');
    expect(text).toMatch(/refused 57 request\(s\) from this IP/);
    expect(text).toContain('INCONCLUSIVE, not VULNERABLE');

    expect(text).toContain('1 attack(s) could not be judged because of it');

    const html = renderHtml(report);
    expect(html).toContain('class="dot unk"');
    expect(html).toContain('Some collateral checks could not be judged');
    expect(html).not.toContain('WARNING: a collateral check failed');
    expect(html).toContain('Hosting platform firewall');
    expect(html).toMatch(/57 request\(s\) refused by the platform before reaching SAVORA/);
  });
});
