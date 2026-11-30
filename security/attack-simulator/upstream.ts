import { dim, green, yellow } from './ansi';
import { UPSTREAM_CLEANUP_EXTRA_SEC, UPSTREAM_POLL_SEC, UPSTREAM_WAIT_BUDGET_SEC } from './config';
import { CONTRACT } from './contract';
import type { AttackDef, AttackResult, RunMode } from './types';
import { safeJson } from './verdict';

/**
 * Hosting-platform firewall awareness.
 *
 * On a real deployment the simulator's traffic passes the hosting platform's own firewall BEFORE it reaches SAVORA.
 * Vercel's firewall / DDoS mitigation answers 403 for EVERY path of the site, for a few minutes, once one IP has sent
 * enough attack payloads. Such a refusal says nothing about SAVORA: a brute force that never reached the login route was
 * not "unthrottled", and a bystander refused by Vercel was not hurt by SAVORA. So:
 *  - every response is classified. SAVORA always tags its own 403/429 (the X-Shield-Ref header of a shield block, or the
 *    {"success": false, ...} JSON envelope of src/lib/api/responses.ts); Vercel marks its blocks with x-vercel-mitigated.
 *  - an attack with any request refused upstream is INCONCLUSIVE (never VULNERABLE, never BLOCKED); the verdict the raw
 *    evidence would have produced is kept in evidence.upstream so nothing is hidden.
 *  - when the whole site is blocked for this IP (GET /api/health is refused too) the run PAUSES - no attack traffic at
 *    all, one health probe per poll - until the block lifts; the affected attack is then re-run once. If the block outlasts
 *    the pause budget the run stops cleanly and the remaining attacks are reported as not run.
 * Everything except UpstreamGuard is pure; the guard gets its probe, sleep and log injected, so all of it is unit tested.
 */

export const PLATFORM_MITIGATION_HEADER = 'x-vercel-mitigated';
export const HOSTING_LAYER = 'Hosting platform firewall (outside SAVORA)';

/** Statuses a platform firewall uses to refuse a client (deny / rate limit). */
const REFUSAL_STATUSES: ReadonlySet<number> = new Set([403, 429]);

export interface ResponseShape {
  status: number;
  /** lower-cased header names */
  headers: Record<string, string>;
  /** undefined when the body was not read (browser response listener): the content type decides then */
  body?: string;
}

/**
 * SAVORA's middleware stamps X-Frame-Options: DENY on EVERY response it serves (pages, API answers, 401s and shield
 * blocks). The platform's refusals seen on the first production run carried no X-Frame-Options and no X-Shield-Ref,
 * although they were application/json: so the content type proves nothing and is not used.
 */
const SAVORA_STAMP_HEADER = 'x-frame-options';

/** Does the response carry SAVORA's own fingerprint (shield reference header, the JSON envelope, or its middleware stamp)? */
export function isSavoraResponse(r: ResponseShape): boolean {
  if (r.headers[CONTRACT.refHeader]) return true;
  // body not read (browser listener) or empty: only headers can decide
  if (r.body === undefined || r.body === '') return !!r.headers[SAVORA_STAMP_HEADER];
  const json = safeJson(r.body);
  if (json !== null && typeof json === 'object' && !Array.isArray(json) && typeof (json as { success?: unknown }).success === 'boolean') return true;
  return CONTRACT.blockedMessageRe.test(r.body.slice(0, 4000));
}

/**
 * Why this response was refused by the hosting platform rather than by SAVORA, or null when it was not.
 * Only refusals count: a 2xx/3xx, a 401/404 or a 5xx is never attributed to the platform.
 */
export function upstreamRefusal(r: ResponseShape): string | null {
  if (r.status < 400) return null;
  const mitigated = r.headers[PLATFORM_MITIGATION_HEADER];
  if (mitigated) return `Vercel Firewall (${PLATFORM_MITIGATION_HEADER}: ${mitigated})`;
  if (!REFUSAL_STATUSES.has(r.status) || isSavoraResponse(r)) return null;
  return `HTTP ${r.status} without SAVORA's fingerprint (no X-Shield-Ref header, no SAVORA JSON body)`;
}

// ---------------------------------------------------------------------------------------------------------------
// Traffic counters (kept by the HTTP client and by the visual mode's browser listener)
// ---------------------------------------------------------------------------------------------------------------

export interface TrafficStats {
  /** responses received (status > 0) */
  responses: number;
  /** of those, refused by the hosting platform */
  upstream: number;
  /** classification of the most recent platform refusal */
  lastSource: string | null;
}

export function emptyTraffic(): TrafficStats {
  return { responses: 0, upstream: 0, lastSource: null };
}

export function countResponse(stats: TrafficStats, status: number, refusal: string | null): void {
  if (status > 0) stats.responses++;
  if (refusal) {
    stats.upstream++;
    stats.lastSource = refusal;
  }
}

/** Traffic between two snapshots. `source` is set only when there were platform refusals in between. */
export function trafficSince(now: TrafficStats, before: TrafficStats): { responses: number; upstream: number; source: string | null } {
  const upstream = Math.max(0, now.upstream - before.upstream);
  return { responses: Math.max(0, now.responses - before.responses), upstream, source: upstream > 0 ? now.lastSource : null };
}

// ---------------------------------------------------------------------------------------------------------------
// Verdict correction
// ---------------------------------------------------------------------------------------------------------------

export interface UpstreamImpact {
  refused: number;
  of: number;
  source: string;
}

/**
 * An attack whose requests were (partly) refused by the platform is INCONCLUSIVE: SAVORA's behaviour was not observed.
 * The raw verdict is preserved in the first note and in evidence.upstream.verdictBefore. A clean re-run replaces it.
 */
export function applyUpstreamImpact(result: AttackResult, impact: UpstreamImpact): AttackResult {
  if (impact.refused <= 0) return result;
  const before = result.verdict;
  return {
    ...result,
    verdict: 'INCONCLUSIVE',
    layer: HOSTING_LAYER,
    actual: `${impact.refused} of ${impact.of} request(s) refused by the hosting platform; raw: ${result.actual}`,
    notes: [
      `${impact.refused} of ${impact.of} request(s) were refused by the hosting platform before they reached SAVORA (${impact.source}). SAVORA's behaviour was not observed, so this attack is not judged (the raw evidence would have read ${before}).`,
      ...result.notes,
    ],
    evidence: { ...result.evidence, upstream: { refused: impact.refused, of: impact.of, source: impact.source, verdictBefore: before } },
  };
}

/** Result for an attack that was never sent because the platform kept blocking this IP. */
export function notRunResult(def: AttackDef, mode: RunMode, source: string, waitedSec: number): AttackResult {
  return {
    id: def.id,
    name: def.name,
    suite: def.suite,
    owasp: def.owasp,
    severity: def.severity,
    mode,
    verdict: 'INCONCLUSIVE',
    layer: HOSTING_LAYER,
    payload: def.payload,
    expected: def.expected,
    actual: 'not run',
    notes: [`Not run: the hosting platform was still blocking this IP after a ${waitedSec}s pause (${source}). Nothing about SAVORA can be concluded; re-run later or use the local simulator.`],
    evidence: { upstream: { refused: 0, of: 0, source, verdictBefore: null } },
    durationMs: 0,
  };
}

/** True when this result says nothing about SAVORA because of the platform (refused or not run). */
export function touchedByPlatform(r: AttackResult): boolean {
  return r.evidence.upstream !== undefined;
}

/** One sentence on what the platform's refusals mean for the verdicts of this run. */
export function platformOutcomeText(unjudged: number): string {
  return unjudged === 0
    ? 'Every attack it touched was re-run after the block lifted, so all verdicts describe SAVORA itself.'
    : `${unjudged} attack(s) could not be judged because of it: INCONCLUSIVE, not VULNERABLE, and excluded from the score.`;
}

// ---------------------------------------------------------------------------------------------------------------
// The pause-and-poll guard
// ---------------------------------------------------------------------------------------------------------------

export interface GuardDeps {
  /** One benign request (GET /api/health). Its response decides whether the site is blocked for this IP. */
  probe: () => Promise<ResponseShape>;
  sleep: (ms: number) => Promise<void>;
  log: (line: string) => void;
  /** Ctrl+C: stop waiting. */
  isAborted?: () => boolean;
}

export interface GuardLimits {
  /** all attack pauses together */
  budgetMs: number;
  pollMs: number;
  /** extra allowance for the clean-up and for a run that starts blocked */
  cleanupExtraMs: number;
}

export const DEFAULT_GUARD_LIMITS: GuardLimits = {
  budgetMs: UPSTREAM_WAIT_BUDGET_SEC * 1000,
  pollMs: UPSTREAM_POLL_SEC * 1000,
  cleanupExtraMs: UPSTREAM_CLEANUP_EXTRA_SEC * 1000,
};

export type PausePurpose = 'attacks' | 'clean-up' | 'start';

export interface UpstreamIncident {
  purpose: PausePurpose;
  source: string;
  waitedSec: number;
  lifted: boolean;
}

export type ClearState = 'clear' | 'lifted' | 'stuck';

export class UpstreamGuard {
  private spentMs = 0;
  private totalWaitedMs = 0;
  readonly incidents: UpstreamIncident[] = [];

  constructor(
    private readonly deps: GuardDeps,
    private readonly limits: GuardLimits = DEFAULT_GUARD_LIMITS
  ) {}

  get waitedSec(): number {
    return Math.round(this.totalWaitedMs / 1000);
  }

  /** What is left of the shared attack-pause budget. */
  get remainingMs(): number {
    return Math.max(0, this.limits.budgetMs - this.spentMs);
  }

  /** One health probe: the refusal when the whole site is blocked for this IP right now, otherwise null. */
  async siteBlocked(): Promise<string | null> {
    try {
      return upstreamRefusal(await this.deps.probe());
    } catch (err) {
      if ((err as Error).name === 'BudgetExceededError') throw err;
      return null; // no answer at all is not a platform block; the attacks will report it themselves
    }
  }

  /**
   * Sends nothing but one health probe per poll until the platform lets this IP through again.
   * Attack pauses share one budget; the clean-up and a blocked start may use `cleanupExtraMs` on top.
   */
  async waitForLift(source: string, purpose: PausePurpose = 'attacks'): Promise<boolean> {
    let allowance = this.remainingMs + (purpose === 'attacks' ? 0 : this.limits.cleanupExtraMs);
    const { log } = this.deps;
    log(yellow(`  The hosting platform is refusing every request from this IP (${source}).`));
    if (allowance <= 0) {
      log(yellow('  The pause budget is used up: not waiting any longer.'));
      this.incidents.push({ purpose, source, waitedSec: 0, lifted: false });
      return false;
    }
    log(dim(`  That block is the platform's, not SAVORA's. Pausing all ${purpose === 'clean-up' ? 'clean-up' : 'attack'} traffic until it lifts (up to ${Math.ceil(allowance / 1000)}s, one health check every ${Math.round(this.limits.pollMs / 1000)}s)...`));
    let waited = 0;
    let lifted = false;
    while (allowance > 0 && !this.deps.isAborted?.()) {
      const step = Math.min(this.limits.pollMs, allowance);
      await this.deps.sleep(step);
      waited += step;
      allowance -= step;
      if ((await this.siteBlocked()) === null) {
        lifted = true;
        break;
      }
    }
    this.spentMs += waited;
    this.totalWaitedMs += waited;
    const waitedSec = Math.round(waited / 1000);
    this.incidents.push({ purpose, source, waitedSec, lifted });
    log(lifted ? green(`  The platform block lifted after ${waitedSec}s: continuing.`) : yellow(`  Still blocked after ${waitedSec}s.`));
    return lifted;
  }

  /** Probe once; if the site is blocked, pause until it lifts. */
  async ensureClear(purpose: PausePurpose = 'attacks'): Promise<ClearState> {
    const source = await this.siteBlocked();
    if (source === null) return 'clear';
    return (await this.waitForLift(source, purpose)) ? 'lifted' : 'stuck';
  }

  /** The source of the most recent pause that did not end with the block lifting. */
  get lastStuckSource(): string | null {
    for (let i = this.incidents.length - 1; i >= 0; i--) if (!this.incidents[i].lifted) return this.incidents[i].source;
    return null;
  }
}
