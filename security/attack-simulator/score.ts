import { SEVERITY_WEIGHT } from './catalogue';
import type { AttackResult, Summary, Verdict } from './types';

/** Credit per verdict (threat model section 8). SKIPPED and INCONCLUSIVE are excluded from the score entirely. */
export const VERDICT_CREDIT: Record<Verdict, number | null> = {
  BLOCKED: 1,
  MITIGATED: 0.6,
  VULNERABLE: 0,
  INCONCLUSIVE: null,
  SKIPPED: null,
};

const RANK: Record<Verdict, number> = { VULNERABLE: 4, INCONCLUSIVE: 3, MITIGATED: 2, BLOCKED: 1, SKIPPED: 0 };

export interface MergedResult extends AttackResult {
  /** Other results for the same attack id (e.g. the browser twin of an API attack). */
  also: AttackResult[];
}

/**
 * An attack that ran both through the API and through the real UI counts ONCE: the worst verdict wins, and a SKIPPED
 * twin never hides a real result. A twin the hosting platform refused (evidence.upstream: SAVORA never saw it) never
 * hides a twin that did reach SAVORA. The losing result is kept in `also` so the report can show both pieces of evidence.
 */
export function mergeByAttack(results: readonly AttackResult[]): MergedResult[] {
  const groups = new Map<string, AttackResult[]>();
  const order: string[] = [];
  for (const r of results) {
    if (!groups.has(r.id)) {
      groups.set(r.id, []);
      order.push(r.id);
    }
    groups.get(r.id)!.push(r);
  }
  const out: MergedResult[] = [];
  for (const id of order) {
    const list = groups.get(id)!;
    const real = list.filter((r) => r.verdict !== 'SKIPPED');
    const reachedSavora = real.filter((r) => r.evidence.upstream === undefined);
    const pool = reachedSavora.length > 0 ? reachedSavora : real.length > 0 ? real : list;
    const primary = pool.reduce((a, b) => (RANK[b.verdict] > RANK[a.verdict] ? b : a));
    out.push({ ...primary, also: list.filter((r) => r !== primary) });
  }
  return out;
}

export function gradeFor(score: number, counted: number, vulnerable: number): string {
  if (counted === 0) return 'N/A';
  const table: [number, string][] = [
    [97, 'A+'],
    [93, 'A'],
    [90, 'A-'],
    [87, 'B+'],
    [83, 'B'],
    [80, 'B-'],
    [77, 'C+'],
    [73, 'C'],
    [70, 'C-'],
    [60, 'D'],
  ];
  let grade = 'F';
  for (const [min, g] of table) {
    if (score >= min) {
      grade = g;
      break;
    }
  }
  // A single working attack must never be hidden behind a high average.
  if (vulnerable > 0) {
    const cap = vulnerable >= 3 ? 'C' : 'B';
    const order = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D', 'F'];
    if (order.indexOf(grade) < order.indexOf(cap)) grade = cap;
  }
  return grade;
}

export function summarise(results: readonly AttackResult[]): Summary {
  const merged = mergeByAttack(results);
  let blocked = 0;
  let mitigated = 0;
  let vulnerable = 0;
  let inconclusive = 0;
  let skipped = 0;
  let earned = 0;
  let possible = 0;
  let counted = 0;
  for (const r of merged) {
    switch (r.verdict) {
      case 'BLOCKED':
        blocked++;
        break;
      case 'MITIGATED':
        mitigated++;
        break;
      case 'VULNERABLE':
        vulnerable++;
        break;
      case 'INCONCLUSIVE':
        inconclusive++;
        break;
      case 'SKIPPED':
        skipped++;
        break;
    }
    const credit = VERDICT_CREDIT[r.verdict];
    if (credit === null) continue;
    const w = SEVERITY_WEIGHT[r.severity];
    earned += w * credit;
    possible += w;
    counted++;
  }
  const score = possible === 0 ? 0 : Math.round((earned / possible) * 1000) / 10;
  return {
    total: merged.length,
    blocked,
    mitigated,
    vulnerable,
    inconclusive,
    skipped,
    score,
    grade: gradeFor(score, counted, vulnerable),
    scenarios: results.length,
  };
}

export function exitCodeFor(summary: Pick<Summary, 'vulnerable'>): number {
  return summary.vulnerable > 0 ? 1 : 0;
}
