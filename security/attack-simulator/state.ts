import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * `.sim-state.json` (inside the gitignored security/reports folder):
 *  - the synthetic accounts that exist right now, so `--cleanup` (or the next run) can delete them after a crash
 *  - when the previous run ended, so the next run can wait for the shield cool-down
 * The accounts are throw-away `*@savora.test` identities; the file is removed from disk entries as soon as they are deleted.
 */

export interface StoredAccount {
  email: string;
  password: string;
  name: string;
  role: string;
  runId: string;
  createdAt: string;
}

export interface LastRun {
  endedAt: string;
  mode: string;
  target: string;
  /** The run pushed the IP failure budget (credential stuffing) and therefore needs a cool-down before the next one. */
  heavy: boolean;
}

export interface SimState {
  accounts: StoredAccount[];
  lastRun?: LastRun;
}

export function emptyState(): SimState {
  return { accounts: [] };
}

export function readState(file: string): SimState {
  try {
    if (!existsSync(file)) return emptyState();
    const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (!raw || typeof raw !== 'object') return emptyState();
    const r = raw as Partial<SimState>;
    return {
      accounts: Array.isArray(r.accounts) ? r.accounts.filter((a): a is StoredAccount => !!a && typeof a.email === 'string' && typeof a.password === 'string') : [],
      lastRun: r.lastRun && typeof r.lastRun.endedAt === 'string' ? r.lastRun : undefined,
    };
  } catch {
    return emptyState();
  }
}

export function writeState(file: string, state: SimState): void {
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(state, null, 2), 'utf8');
  } catch {
    /* state is best effort: a failed write must never abort an attack run */
  }
}

/** Seconds still to wait for the shield cool-down (0 = go ahead). Only heavy runs against the same target need one. */
export function cooldownRemainingSec(state: SimState, nowMs: number, target: string, cooldownSec: number): number {
  const last = state.lastRun;
  if (!last || !last.heavy || last.target !== target) return 0;
  const ended = Date.parse(last.endedAt);
  if (!Number.isFinite(ended)) return 0;
  const remaining = Math.ceil(cooldownSec - (nowMs - ended) / 1000);
  return remaining > 0 ? Math.min(remaining, cooldownSec) : 0;
}

export function addAccount(state: SimState, account: StoredAccount): SimState {
  return { ...state, accounts: [...state.accounts.filter((a) => a.email !== account.email), account] };
}

export function removeAccount(state: SimState, email: string): SimState {
  return { ...state, accounts: state.accounts.filter((a) => a.email !== email) };
}
