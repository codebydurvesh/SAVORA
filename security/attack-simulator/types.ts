/** Shared types of the attack simulator (pure, no runtime imports). */

export type Verdict = 'BLOCKED' | 'MITIGATED' | 'VULNERABLE' | 'INCONCLUSIVE' | 'SKIPPED';
export type Severity = 'critical' | 'high' | 'medium';
export type Mode = 'api' | 'visual' | 'all';
export type RunMode = 'api' | 'visual';

export type SuiteId =
  | 'config'
  | 'injection'
  | 'xss'
  | 'access'
  | 'session'
  | 'auth'
  | 'abuse'
  | 'llm'
  | 'collateral';

/** OWASP Top 10:2021 categories plus LLM01 from the OWASP Top 10 for LLM Applications. */
export type OwaspId = 'A01' | 'A02' | 'A03' | 'A04' | 'A05' | 'A06' | 'A07' | 'A08' | 'A09' | 'A10' | 'LLM01' | 'NONE';

/** One entry of the attack catalogue (docs/plans/09-security-threat-model.md section 7). */
export interface AttackDef {
  id: string;
  suite: SuiteId;
  name: string;
  owasp: OwaspId;
  severity: Severity;
  /** Which defensive layer is expected to stop it (threat model section 3). */
  layer: string;
  /** What is sent, in one line (inert strings only). */
  technique: string;
  /** Human readable expected defence. */
  expected: string;
  /** Statuses that count as the intended defence (verdict BLOCKED). */
  blockedStatuses: number[];
  /** Statuses that are safe but come from a deeper layer than intended (verdict MITIGATED). */
  softStatuses: number[];
  /** Representative payload shown in the report (escaped there). */
  payload: string;
  /** Visual scene id (V1..V10) that re-runs this attack through the real UI. */
  visualScene?: string;
  /** True for the control attacks that prove the app still works (no false positives). */
  control?: boolean;
}

export interface Evidence {
  status?: number;
  /** Public event reference returned by the app (EVT-XXXXXXXX). */
  ref?: string;
  /** All refs collected from the requests of this attack. */
  refs?: string[];
  /** Whether the ref was found in the admin live feed (null = could not be verified). */
  refVerified?: boolean | null;
  latencyMs?: number;
  baselineMs?: number;
  sessionCookie?: boolean;
  meStatus?: number | null;
  retryAfterSec?: number | null;
  layer?: string;
  /** Free-form key/value facts shown in the report (never secrets). */
  facts?: Record<string, string | number | boolean | null>;
  /** Selected response headers (never Set-Cookie values). */
  headers?: Record<string, string>;
  /** Visual scenes only: what the page itself showed to the user. */
  uiMessage?: string;
  dialogFired?: boolean;
  /** JPEG screenshot, base64 (visual scenes only). */
  screenshot?: string;
  /** Per-request log lines of multi-request attacks (method path -> status). */
  requests?: string[];
  /** Requests of this attack that the hosting platform refused before they reached SAVORA (upstream.ts). */
  upstream?: UpstreamEvidence;
}

export interface UpstreamEvidence {
  /** requests refused by the hosting platform (0 for an attack that was not run at all) */
  refused: number;
  /** responses received in total during the attack */
  of: number;
  /** why the refusal was attributed to the platform (x-vercel-mitigated, or no SAVORA fingerprint) */
  source: string;
  /** the verdict the evidence would have produced without the correction; null = the attack was not run */
  verdictBefore: Verdict | null;
}

export interface AttackResult {
  id: string;
  name: string;
  suite: SuiteId;
  owasp: OwaspId;
  severity: Severity;
  mode: RunMode;
  verdict: Verdict;
  layer: string;
  payload: string;
  expected: string;
  actual: string;
  notes: string[];
  evidence: Evidence;
  durationMs: number;
}

export interface CollateralCheck {
  name: string;
  passed: boolean;
  /** Could not be judged (e.g. the hosting platform refused the check): neither a pass nor a failure. */
  inconclusive?: boolean;
  detail: string;
}

/** Present when the hosting platform's firewall refused requests during the run. */
export interface HostingFirewallMeta {
  /** responses refused by the platform (API client + browser documents/fetches) */
  refusals: number;
  /** how often the run paused because the whole site was blocked for this IP */
  pauses: number;
  waitedSec: number;
  /** a pause ended without the block lifting (the run stopped early or the clean-up failed) */
  stillBlocked: boolean;
  /** attacks left unjudged because of the platform (refused and not cleanly re-run, or not run) */
  unjudged: number;
}

export interface RunMeta {
  runId: string;
  startedAt: string;
  finishedAt: string;
  target: string;
  mode: Mode;
  nextVersion: string | null;
  nodeVersion: string;
  requestsSent: number;
  requestBudget: number;
  adminEvidence: boolean;
  shieldModeNote?: string;
  hostingFirewall?: HostingFirewallMeta;
  accountsCreated: number;
  accountsDeleted: number;
  cleanupVerified: boolean;
  tool: string;
}

export interface RunReport {
  meta: RunMeta;
  results: AttackResult[];
  collateral: CollateralCheck[];
  summary: Summary;
}

export interface Summary {
  total: number;
  blocked: number;
  mitigated: number;
  vulnerable: number;
  inconclusive: number;
  skipped: number;
  /** 0..100, severity weighted, SKIPPED/INCONCLUSIVE excluded. */
  score: number;
  grade: string;
  /** Raw scenarios executed (an attack re-run through the real UI counts twice here, once in `total`). */
  scenarios: number;
}
