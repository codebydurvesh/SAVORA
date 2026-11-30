/**
 * Coverage is a 0-1 FRACTION everywhere (ARCHITECTURE section 7b; `Recipe.nutrition.coverage`, `NutritionAnalysis.coverage.score`).
 * This helper only clamps - it NEVER rescales (no division by 100 on stored values).
 */
export function coverageFraction(c: unknown): number {
  const n = typeof c === 'number' ? c : Number(c);
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

/** Shared "how much should I trust this" bands used by the UI (>= 0.9 complete, >= 0.6 approximate). */
export function coverageBand(c: unknown): 'complete' | 'approximate' | 'incomplete' {
  const f = coverageFraction(c);
  return f >= 0.9 ? 'complete' : f >= 0.6 ? 'approximate' : 'incomplete';
}
