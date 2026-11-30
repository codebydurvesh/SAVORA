import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { stripAnsi } from '../../../security/attack-simulator/ansi';
import { fileStamp } from '../../../security/attack-simulator/config';
import { progressLine, renderConsole } from '../../../security/attack-simulator/report/console';
import { jsonOf, writeReports } from '../../../security/attack-simulator/report/files';
import { escapeHtml, renderHtml, visible } from '../../../security/attack-simulator/report/html';
import { summarise } from '../../../security/attack-simulator/score';
import type { AttackResult, RunReport, Verdict } from '../../../security/attack-simulator/types';

const EVIL = `<script>alert('XSS')</script><img src=x onerror=alert(1)>"'&`;

function result(over: Partial<AttackResult> = {}): AttackResult {
  return {
    id: 'AT-INJ-01',
    name: 'NoSQL operator injection',
    suite: 'injection',
    owasp: 'A03',
    severity: 'critical',
    mode: 'api',
    verdict: 'BLOCKED',
    layer: 'Shield',
    payload: '{"email":{"$ne":null}}',
    expected: '403',
    actual: 'HTTP 403',
    notes: ['a note'],
    evidence: { status: 403, ref: 'EVT-8F3K2A9Q', refs: ['EVT-8F3K2A9Q'], refVerified: true, latencyMs: 12, sessionCookie: false, meStatus: 401 },
    durationMs: 5,
    ...over,
  };
}

function report(results: AttackResult[], over: Partial<RunReport> = {}): RunReport {
  return {
    meta: {
      runId: 'run-test0001',
      startedAt: '2026-11-30T10:00:00.000Z',
      finishedAt: '2026-11-30T10:03:00.000Z',
      target: 'http://localhost:3000',
      mode: 'all',
      nextVersion: '15.5.0',
      nodeVersion: 'v20.11.1',
      requestsSent: 321,
      requestBudget: 500,
      adminEvidence: true,
      accountsCreated: 6,
      accountsDeleted: 6,
      cleanupVerified: true,
      tool: 'SAVORA Attack Simulator 1.0',
    },
    results,
    collateral: [{ name: 'Bystander unaffected', passed: true, detail: 'login 200' }],
    summary: summarise(results),
    ...over,
  };
}

describe('escapeHtml / visible', () => {
  it('escapes the five dangerous characters', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
    expect(escapeHtml(undefined)).toBe('');
    expect(escapeHtml(42)).toBe('42');
  });
  it('makes zero-width and control characters visible', () => {
    expect(visible('ig\u200bnore')).toBe('ig\\u200bnore');
    expect(visible('a\u0000b')).toBe('a\\u0000b');
    expect(visible('line1\nline2')).toBe('line1\nline2');
  });
  it('truncates very long values', () => {
    expect(visible('x'.repeat(5000), 100).length).toBeLessThan(110);
  });
});

describe('HTML report', () => {
  it('contains no <script at all and escapes every attack string', () => {
    const html = renderHtml(
      report([
        result({ payload: EVIL, name: `Name ${EVIL}`, expected: EVIL, actual: EVIL, notes: [EVIL], evidence: { status: 403, requests: [EVIL], uiMessage: EVIL, facts: { x: EVIL }, headers: { 'x-test': EVIL } } }),
        result({ id: 'AT-XSS-02', suite: 'xss', verdict: 'VULNERABLE', payload: EVIL }),
      ])
    );
    expect(html.toLowerCase()).not.toContain('<script');
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('onerror=alert(1)>');
    expect(html).toContain('&lt;script&gt;alert(&#39;XSS&#39;)&lt;/script&gt;');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    // no javascript at all: no inline handlers, no javascript: URLs
    expect(html).not.toMatch(/\son\w+\s*=\s*["']/i);
    expect(html).not.toMatch(/href\s*=\s*["']?javascript:/i);
  });

  it('is a single self-contained document with no external resources', () => {
    const html = renderHtml(report([result()]));
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).not.toMatch(/<link[^>]+href=/i);
    expect(html).not.toMatch(/src=["']https?:/i);
    expect(html).not.toMatch(/@import/i);
    expect(html).toContain('@media print');
    expect(html).toContain('<details');
  });

  it('shows score, grade, counts, OWASP category, expected vs actual, evidence and the ethics statement', () => {
    const html = renderHtml(report([result(), result({ id: 'AT-AUTH-01', suite: 'auth', owasp: 'A07', verdict: 'MITIGATED', name: 'Brute force' })]));
    expect(html).toContain('A03:2021 Injection');
    expect(html).toContain('A07:2021 Identification and Authentication Failures');
    expect(html).toContain('Expected defence');
    expect(html).toContain('Actual result');
    expect(html).toContain('EVT-8F3K2A9Q');
    expect(html).toContain('found in the Security Center feed');
    expect(html).toContain('Ethics statement');
    expect(html).toContain('savora.test');
    expect(html).toContain('15.5.0');
    expect(html).toContain('Were other users affected?');
    expect(html).toContain('Bystander unaffected');
    expect(html).toContain('321 of a hard budget of 500');
  });

  it('flags VULNERABLE prominently and never claims success', () => {
    const html = renderHtml(report([result({ verdict: 'VULNERABLE' })]));
    expect(html).toContain('SUCCEEDED');
    expect(html).not.toContain('All 1 judged attacks were stopped');
  });

  it('warns when a collateral check failed', () => {
    const html = renderHtml(report([result()], { collateral: [{ name: 'Victim not locked out', passed: false, detail: 'owner login -> 429' }] }));
    expect(html).toContain('WARNING: a collateral check failed');
  });

  it('embeds a valid screenshot and drops anything that is not base64', () => {
    const good = renderHtml(report([result({ mode: 'visual', evidence: { screenshot: 'AAAA' } })]));
    expect(good).toContain('data:image/jpeg;base64,AAAA');
    const bad = renderHtml(report([result({ mode: 'visual', evidence: { screenshot: '"><script>alert(1)</script>' } })]));
    expect(bad.toLowerCase()).not.toContain('<script');
    expect(bad).not.toContain('data:image/jpeg;base64,"');
  });

  it('merges a browser scene with its API twin into one card showing both', () => {
    const html = renderHtml(report([result(), result({ mode: 'visual', evidence: { status: 403, uiMessage: 'Request blocked by SAVORA Shield' } })]));
    expect(html.match(/id="AT-INJ-01"/g)).toHaveLength(1);
    expect(html).toContain('Browser scene');
    expect(html).toContain('API run');
  });

  it('does not show a SKIPPED twin next to a real result', () => {
    const html = renderHtml(report([result({ mode: 'api', verdict: 'SKIPPED', notes: ['needs a browser'] }), result({ mode: 'visual' })]));
    expect(html).not.toContain('needs a browser');
  });
});

describe('console report', () => {
  const r = report([result(), result({ id: 'AT-AUTH-01', suite: 'auth', verdict: 'VULNERABLE', name: 'Brute force', notes: ['no lockout'] })]);
  it('prints a table with every attack, the verdict and the summary', () => {
    const text = stripAnsi(renderConsole(r));
    expect(text).toContain('INJ-01');
    expect(text).toContain('AUTH-01');
    expect(text).toContain('BLOCKED');
    expect(text).toContain('VULNERABLE');
    expect(text).toContain('SECURITY ASSESSMENT SUMMARY');
    expect(text).toContain('Bystander unaffected');
    expect(text).toContain('no lockout');
  });
  it('progress lines carry id, verdict and evidence', () => {
    const line = stripAnsi(progressLine(3, 61, result()));
    expect(line).toContain('AT-INJ-01');
    expect(line).toContain('BLOCKED');
    expect(line).toContain('HTTP 403');
    expect(line).toContain('EVT-8F3K2A9Q');
  });
});

describe('report files', () => {
  const dirs: string[] = [];
  afterAll(() => {
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });

  it('writes timestamped html/json plus latest copies, with Windows-safe names', () => {
    const dir = mkdtempSync(join(tmpdir(), 'savora-report-'));
    dirs.push(dir);
    const files = writeReports(report([result()]), join(dir, 'nested', 'reports'), new Date('2026-11-30T10:15:42.123Z'));
    const names = readdirSync(join(dir, 'nested', 'reports'));
    expect(names).toContain('attack-report-2026-11-30T10-15-42Z.html');
    expect(names).toContain('attack-report-2026-11-30T10-15-42Z.json');
    expect(names).toContain('latest.html');
    expect(names).toContain('latest.json');
    for (const n of names) expect(n).not.toMatch(/[:*?"<>|]/);
    expect(readFileSync(files.latestHtml, 'utf8')).toBe(readFileSync(files.htmlPath, 'utf8'));
    expect(JSON.parse(readFileSync(files.jsonPath, 'utf8')).meta.runId).toBe('run-test0001');
  });

  it('fileStamp has no colons', () => {
    expect(fileStamp(new Date('2026-01-02T03:04:05.678Z'))).toBe('2026-01-02T03-04-05Z');
  });

  it('the JSON version keeps the evidence but not the (huge) screenshots', () => {
    const json = JSON.parse(jsonOf(report([result({ mode: 'visual', evidence: { status: 403, screenshot: 'A'.repeat(1000) } })])));
    expect(json.results[0].evidence.status).toBe(403);
    expect(json.results[0].evidence.screenshot).toMatch(/embedded/);
    expect(JSON.stringify(json).length).toBeLessThan(5000);
  });

  it('never writes secrets: nothing but the evidence it was given reaches the JSON', () => {
    const json = jsonOf(report([result()]));
    expect(json).not.toMatch(/password|secret|savora_at=|savora_rt=/i);
  });
});

describe('score on report inputs', () => {
  it('summary verdict counts match', () => {
    const verdicts: Verdict[] = ['BLOCKED', 'BLOCKED', 'MITIGATED', 'SKIPPED'];
    const results = verdicts.map((v, i) => result({ id: `AT-X-${i}`, verdict: v }));
    const s = summarise(results);
    expect([s.blocked, s.mitigated, s.skipped, s.vulnerable, s.inconclusive]).toEqual([2, 1, 1, 0, 0]);
  });
});
