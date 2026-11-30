import { isAbsolute, join, resolve } from 'node:path';

/** Tunables of the simulator. Safety limits are constants on purpose: they are not CLI-configurable. */

export const TOOL_NAME = 'SAVORA Attack Simulator 1.0';
export const DEFAULT_TARGET = 'http://localhost:3000';
export const USER_AGENT = 'SAVORA-AttackSim/1.0 (ethical self-test; synthetic accounts only)';

/** Hard cap of HTTP requests of one run (threat model 9.5). The HTTP client throws when it is exceeded. */
export const REQUEST_BUDGET = 500;
export const MAX_PAYLOAD_BYTES = 2_000_000;
export const MAX_STUFFING_ATTEMPTS = 25;

/** Shield cool-down after a run that tripped the IP failure budget (threat model plan 09, 2.10). */
export const COOLDOWN_SEC = 300;
export const COUNTDOWN_SEC = 5;
/** Longest Retry-After the simulator is willing to wait for. */
export const MAX_RETRY_WAIT_SEC = 150;

/**
 * Hosting-platform firewall pauses (upstream.ts). When the platform in front of SAVORA (Vercel) blocks this IP for the
 * whole site, the run sends NO attack traffic and polls GET /api/health every UPSTREAM_POLL_SEC until the block lifts.
 * All attack pauses together may last UPSTREAM_WAIT_BUDGET_SEC; the clean-up (and a run that starts blocked) may wait
 * UPSTREAM_CLEANUP_EXTRA_SEC more, so no test account is left behind. Worst case: ~27 health requests in total.
 */
export const UPSTREAM_WAIT_BUDGET_SEC = 360;
export const UPSTREAM_CLEANUP_EXTRA_SEC = 180;
export const UPSTREAM_POLL_SEC = 20;

export interface Timings {
  /** pause between two HTTP requests */
  paceMs: number;
  /** wait that outlasts REFRESH_GRACE_SEC before replaying a rotated refresh token */
  refreshGraceWaitMs: number;
  /** wait before reading the admin feed */
  feedSettleMs: number;
  requestTimeoutMs: number;
}

export function timingsFor(fast: boolean): Timings {
  return fast
    ? { paceMs: 0, refreshGraceWaitMs: 1_500, feedSettleMs: 50, requestTimeoutMs: 20_000 }
    : { paceMs: 150, refreshGraceWaitMs: 11_000, feedSettleMs: 1_200, requestTimeoutMs: 45_000 };
}

export function reportsDirFor(cwd: string, out: string | null): string {
  if (out) return isAbsolute(out) ? out : resolve(cwd, out);
  return join(cwd, 'security', 'reports');
}

/** `2026-11-30T10-15-42Z`: ISO-like, Windows-safe (no colons). */
export function fileStamp(date: Date): string {
  return date.toISOString().replace(/\.\d+Z$/, 'Z').replace(/:/g, '-');
}
