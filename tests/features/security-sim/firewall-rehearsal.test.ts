import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { AccountManager } from '../../../security/attack-simulator/accounts';
import { stripAnsi } from '../../../security/attack-simulator/ansi';
import { DEFAULT_ARGS, type CliArgs } from '../../../security/attack-simulator/args';
import { timingsFor } from '../../../security/attack-simulator/config';
import { startMockApp, type MockApp, type MockOptions } from '../../../security/attack-simulator/dev/mock-app';
import { AdminEvidence } from '../../../security/attack-simulator/evidence';
import { buildAllowlist } from '../../../security/attack-simulator/guard';
import { HttpClient, RequestBudget } from '../../../security/attack-simulator/http';
import { runApiMode, verifyReferences } from '../../../security/attack-simulator/runner';
import { summarise } from '../../../security/attack-simulator/score';
import { emptyState, readState } from '../../../security/attack-simulator/state';
import { UpstreamGuard, type GuardLimits } from '../../../security/attack-simulator/upstream';

/**
 * API mode against the mock app with an imitation of Vercel's firewall in front of it: after a few shield blocks the
 * "platform" refuses EVERY request from the client for a while, exactly what happened on the first production run.
 * The simulator must pause instead of attacking into the block, never report the platform's refusals as SAVORA
 * failures, and never leave a test account behind for good.
 */

const dirs: string[] = [];
const apps: MockApp[] = [];
afterAll(async () => {
  for (const a of apps) await a.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const ADMIN = { email: 'admin@mock.savora', password: 'Adm!n-Mock-Pass-77' };

async function rehearseBehindFirewall(firewall: NonNullable<MockOptions['firewall']>, limits: GuardLimits, over: Partial<CliArgs> = {}) {
  const app = await startMockApp({ graceMs: 800, firewall });
  apps.push(app);
  const dir = mkdtempSync(join(tmpdir(), 'savora-firewall-'));
  dirs.push(dir);
  const target = new URL(app.url);
  const budget = new RequestBudget(500);
  const base = { target, allowlist: buildAllowlist({}), budget, paceMs: 0, timeoutMs: 15_000 };
  const http = new HttpClient(base);
  const store = { file: join(dir, '.sim-state.json'), state: emptyState() };
  const accounts = new AccountManager({ http, store, runId: 'run-firewall', log: () => undefined });
  const admin = new AdminEvidence(new HttpClient({ ...base, readOnly: true, adminEmail: ADMIN.email }), ADMIN, () => undefined);
  const logs: string[] = [];
  const log = (line: string) => logs.push(stripAnsi(line));
  const guard = new UpstreamGuard({ probe: () => http.get('/api/health', { timeoutMs: 5_000 }), sleep: (ms) => new Promise((r) => setTimeout(r, ms)), log }, limits);
  const args: CliArgs = { ...DEFAULT_ARGS, mode: 'api', fast: true, ...over };
  const out = await runApiMode({ http, admin, accounts, args, timings: timingsFor(true), target, nextVersion: '15.5.0', log, upstream: guard });
  const results = await verifyReferences(out.results, admin, 10, () => undefined);
  return { app, out, results, store, guard, logs, http, budget };
}

const brief = (r: { id: string; notes: string[] }) => `${r.id}: ${r.notes[0]}`;

describe('rehearsal behind an imitation of the hosting platform firewall', () => {
  it(
    'a short block: the run pauses, re-runs the one affected attack and ends exactly like a clean run',
    async () => {
      const { app, out, results, store, guard, logs, http } = await rehearseBehindFirewall({ afterShieldBlocks: 4, durationMs: 1_500 }, { budgetMs: 20_000, pollMs: 300, cleanupExtraMs: 5_000 });
      http.destroy();

      expect(out.fatal).toBeUndefined();
      expect(app.firewall.activations).toBe(1);
      expect(app.firewall.refused).toBeGreaterThan(0);
      expect(results).toHaveLength(61);

      // the platform's refusals never turn into SAVORA verdicts
      expect(results.filter((r) => r.verdict === 'VULNERABLE').map(brief)).toEqual([]);
      expect(results.filter((r) => r.verdict === 'INCONCLUSIVE').map(brief)).toEqual([]);

      // it paused (no attack traffic) until the block lifted, then re-ran the affected attack on a clear line
      expect(guard.incidents.length).toBeGreaterThanOrEqual(1);
      expect(guard.incidents.every((i) => i.lifted)).toBe(true);
      expect(logs.join('\n')).toMatch(/Pausing all attack traffic/);
      const rerun = results.filter((r) => r.notes.includes('Re-run once after the hosting platform firewall block lifted.'));
      expect(rerun).toHaveLength(1);
      expect(rerun[0].verdict).toBe('BLOCKED');
      expect(rerun[0].evidence.upstream).toBeUndefined();

      // the score is the clean-run score, and nothing is left behind
      const summary = summarise(results);
      expect(summary.vulnerable).toBe(0);
      expect(summary.grade).toMatch(/^A/);
      expect(readState(store.file).accounts).toEqual([]);
      expect([...app.users.keys()]).toEqual([ADMIN.email]);
    },
    180_000
  );

  it(
    'a block that outlasts the pause budget: the run stops, judges nothing it could not see, and --cleanup finishes later',
    async () => {
      // header:false = no x-vercel-mitigated: only the missing SAVORA fingerprint gives the platform away
      const { app, out, results, store, guard, logs, http } = await rehearseBehindFirewall({ afterShieldBlocks: 4, durationMs: 600_000, header: false }, { budgetMs: 900, pollMs: 300, cleanupExtraMs: 600 });

      expect(out.fatal).toBeUndefined();
      expect(app.firewall.activations).toBe(1);
      expect(results).toHaveLength(61);
      expect(results.filter((r) => r.verdict === 'VULNERABLE').map(brief)).toEqual([]);

      // exactly one attack ran into the block (raw verdict kept); everything after it was not sent at all
      const touched = results.filter((r) => r.evidence.upstream && r.evidence.upstream.verdictBefore !== null);
      expect(touched).toHaveLength(1);
      expect(touched[0].verdict).toBe('INCONCLUSIVE');
      expect(touched[0].evidence.upstream?.source).toMatch(/without SAVORA's fingerprint/);
      const notRun = results.filter((r) => r.evidence.upstream?.verdictBefore === null);
      expect(notRun.length).toBeGreaterThan(40);
      for (const r of notRun) expect(r.actual).toBe('not run');
      expect(guard.incidents.some((i) => !i.lifted)).toBe(true);
      expect(logs.join('\n')).toMatch(/remaining attack\(s\) not sent/);

      // while blocked it sent only health probes and the clean-up attempt: a handful of requests, no attack traffic
      expect(app.firewall.refused).toBeLessThan(30);

      // the clean-up was refused by the platform: the accounts are recorded for --cleanup ...
      const leftovers = readState(store.file).accounts;
      expect(leftovers.length).toBeGreaterThan(0);
      expect(logs.join('\n')).toMatch(/hosting platform firewall refused the clean-up, not SAVORA/);

      // ... and once the block lifts, --cleanup removes every one of them
      app.firewall.lift();
      const later = await new AccountManager({ http, store, runId: 'run-firewall-cleanup', log: () => undefined }).cleanupStored([...store.state.accounts]);
      http.destroy();
      expect(later.failed).toEqual([]);
      expect(later.deleted).toBe(leftovers.length);
      expect(readState(store.file).accounts).toEqual([]);
      expect([...app.users.keys()]).toEqual([ADMIN.email]);
    },
    180_000
  );
});
