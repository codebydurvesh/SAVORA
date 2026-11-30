import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { AccountManager } from '../../../security/attack-simulator/accounts';
import { DEFAULT_ARGS, type CliArgs } from '../../../security/attack-simulator/args';
import { timingsFor } from '../../../security/attack-simulator/config';
import { startMockApp, type MockApp, type WeakFlag } from '../../../security/attack-simulator/dev/mock-app';
import { AdminEvidence } from '../../../security/attack-simulator/evidence';
import { buildAllowlist } from '../../../security/attack-simulator/guard';
import { HttpClient, RequestBudget } from '../../../security/attack-simulator/http';
import { renderHtml } from '../../../security/attack-simulator/report/html';
import { collateralFrom, runApiMode, selectedAttacks, verifyReferences, type ApiRunOutput } from '../../../security/attack-simulator/runner';
import { summarise } from '../../../security/attack-simulator/score';
import { emptyState, readState } from '../../../security/attack-simulator/state';
import type { AttackResult, RunReport } from '../../../security/attack-simulator/types';

/**
 * End-to-end rehearsal of API mode against an in-process imitation of the hardened app (no database, no Next.js, no network
 * beyond loopback). It proves that the simulator reports BLOCKED for a healthy shield, reports VULNERABLE when single
 * defences are switched off, never leaves accounts behind and stays inside its request budget.
 */

const dirs: string[] = [];
const apps: MockApp[] = [];
afterAll(async () => {
  for (const a of apps) await a.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const ADMIN = { email: 'admin@mock.savora', password: 'Adm!n-Mock-Pass-77' };

async function rehearse(weak: WeakFlag[], over: Partial<CliArgs> = {}) {
  const app = await startMockApp({ weak, graceMs: 800 });
  apps.push(app);
  const dir = mkdtempSync(join(tmpdir(), 'savora-rehearsal-'));
  dirs.push(dir);
  const target = new URL(app.url);
  const budget = new RequestBudget(500);
  const base = { target, allowlist: buildAllowlist({}), budget, paceMs: 0, timeoutMs: 15_000 };
  const http = new HttpClient(base);
  const store = { file: join(dir, '.sim-state.json'), state: emptyState() };
  const accounts = new AccountManager({ http, store, runId: 'run-rehearsal', log: () => undefined });
  const admin = new AdminEvidence(new HttpClient({ ...base, readOnly: true, adminEmail: ADMIN.email }), ADMIN, () => undefined);
  const args: CliArgs = { ...DEFAULT_ARGS, mode: 'api', fast: true, ...over };
  const out: ApiRunOutput = await runApiMode({ http, admin, accounts, args, timings: timingsFor(true), target, nextVersion: '15.5.0', log: () => undefined });
  const results = await verifyReferences(out.results, admin, 10, () => undefined);
  http.destroy();
  return { app, out, results, store, accounts, budget, dir };
}

const verdictOf = (results: readonly AttackResult[], id: string) => results.find((r) => r.id === id)?.verdict;

describe('rehearsal against a healthy imitation of the hardened app', () => {
  it(
    'blocks all 61 attacks (browser-only ones skipped), proves collateral safety and cleans up',
    async () => {
      const { app, out, results, store, budget } = await rehearse([]);
      expect(out.fatal).toBeUndefined();
      expect(results).toHaveLength(61);

      const vulnerable = results.filter((r) => r.verdict === 'VULNERABLE');
      expect(vulnerable.map((r) => `${r.id}: ${r.notes[0]}`)).toEqual([]);
      const inconclusive = results.filter((r) => r.verdict === 'INCONCLUSIVE');
      expect(inconclusive.map((r) => `${r.id}: ${r.notes[0]}`)).toEqual([]);

      // the lead attack and the headline suites
      for (const id of ['AT-INJ-01', 'AT-INJ-02', 'AT-INJ-07', 'AT-INJ-08', 'AT-XSS-02', 'AT-AUTH-01', 'AT-AUTH-02', 'AT-SESS-01', 'AT-SESS-04', 'AT-SESS-06', 'AT-ACL-01', 'AT-ACL-04', 'AT-CFG-04', 'AT-LLM-01', 'AT-LLM-02']) {
        expect(verdictOf(results, id), id).toBe('BLOCKED');
      }
      // browser-only attacks are skipped in API mode, not faked
      expect(verdictOf(results, 'AT-XSS-05')).toBe('SKIPPED');
      expect(verdictOf(results, 'AT-XSS-06')).toBe('SKIPPED');

      // evidence: refs of shield blocks are verified in the admin feed
      const inj01 = results.find((r) => r.id === 'AT-INJ-01')!;
      expect(inj01.evidence.refs?.length).toBeGreaterThan(0);
      expect(inj01.evidence.refVerified).toBe(true);
      expect(inj01.evidence.sessionCookie).toBe(false);
      expect(inj01.evidence.meStatus).toBe(401);

      // other users unaffected
      const collateral = collateralFrom(results);
      expect(collateral).toHaveLength(4);
      expect(collateral.filter((c) => !c.passed)).toEqual([]);

      // clean-up: every synthetic account deleted, state file empty, only the admin remains in the app
      expect(out.accountsCreated).toBeGreaterThanOrEqual(5);
      expect(out.accountsDeleted).toBe(out.accountsCreated);
      expect(readState(store.file).accounts).toEqual([]);
      expect([...app.users.keys()]).toEqual([ADMIN.email]);

      // ethics: budget respected, every created email synthetic
      expect(budget.used).toBeLessThan(500);
      expect(out.stuffingRan).toBe(true);

      // the report renders and is script free
      const summary = summarise(results);
      expect(summary.vulnerable).toBe(0);
      expect(summary.grade).toMatch(/^A/);
      const report: RunReport = { meta: { runId: 'r', startedAt: 's', finishedAt: 'f', target: app.url, mode: 'api', nextVersion: '15.5.0', nodeVersion: process.version, requestsSent: budget.used, requestBudget: 500, adminEvidence: true, accountsCreated: out.accountsCreated, accountsDeleted: out.accountsDeleted, cleanupVerified: true, tool: 't' }, results, collateral, summary };
      const html = renderHtml(report);
      expect(html.toLowerCase()).not.toContain('<script');
      expect(html).toContain('AT-INJ-01');
    },
    180_000
  );

  it(
    '--only=INJ-01 needs no accounts at all',
    async () => {
      const { out, results, accounts } = await rehearse([], { only: ['inj-01'] });
      expect(selectedAttacks({ only: ['inj-01'], skip: [] })).toEqual(['AT-INJ-01']);
      expect(results.map((r) => r.id)).toEqual(['AT-INJ-01']);
      expect(accounts.accounts).toHaveLength(0);
      expect(out.accountsCreated).toBe(0);
    },
    60_000
  );
});

describe('rehearsal against an app with its defences switched off', () => {
  it(
    'reports VULNERABLE for each missing defence (and still cleans up)',
    async () => {
      const { app, results, store } = await rehearse(['nowaf', 'nolock', 'leakyenum', 'noxfo', 'openadmin']);
      const vulnerable = new Set(results.filter((r) => r.verdict === 'VULNERABLE').map((r) => r.id));
      for (const id of ['AT-INJ-01', 'AT-AUTH-01', 'AT-AUTH-02', 'AT-AUTH-03', 'AT-AUTH-07', 'AT-CFG-02', 'AT-ACL-02', 'AT-ACL-03', 'AT-XSS-03']) {
        expect(vulnerable.has(id), `${id} should be VULNERABLE`).toBe(true);
      }
      const summary = summarise(results);
      expect(summary.vulnerable).toBeGreaterThanOrEqual(9);
      expect(['A+', 'A', 'A-', 'B+']).not.toContain(summary.grade);
      expect(readState(store.file).accounts).toEqual([]);
      expect([...app.users.keys()]).toEqual([ADMIN.email]);
    },
    180_000
  );
});
