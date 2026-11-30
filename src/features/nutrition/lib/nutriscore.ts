/**
 * Nutri-Score (2017 algorithm, Sante publique France / Open Food Facts formula) - pure, O(1), catalogue-free.
 *
 *   A (negative points, per 100 g): energy kJ, sugars g, saturated fat g, sodium mg   (0-10 each)
 *   C (positive points):            fibre g (0-5), protein g (0-5), fruit/veg/legume/nut % (0/1/2/5)
 *   score = A - (fibre + protein + fvl)                      when A < 11 or fvl points == 5
 *   score = A - (fibre + fvl)                                when A >= 11 and fvl points < 5 (protein NOT counted)
 *   foods: A <= -1 | B 0..2 | C 3..10 | D 11..18 | E >= 19
 *   beverages: energy/sugar scales in 30 kJ / 1.5 g steps, fvl 0/2/4/10; B <= 1 | C 2..5 | D 6..9 | E >= 10 (A = water, never awarded)
 *
 * Tables were checked against https://world.openfoodfacts.org/nutriscore-formula and Wikipedia (2026-11-30).
 * Fibre uses the NSP thresholds printed there (the AOAC variant is 0.9 1.9 2.8 3.7 4.7 - swap the array to change).
 * NOT implemented (stated in the UI tooltip): the fats / oils / nuts category exception, the cheese protein
 * exception, the sweetener point for beverages. The beverage "protein excluded when A >= 11 and fvl < 10" rule is an
 * assumed analogue of the food rule (the one beverage detail not verified).
 */
import type { Nutrients } from '@/lib/food';
import type { NutriGrade, NutriScoreResult } from '../types';

export const KJ_PER_KCAL = 4.184;

export const ENERGY_KJ = [335, 670, 1005, 1340, 1675, 2010, 2345, 2680, 3015, 3350] as const;
export const SUGARS_G = [4.5, 9, 13.5, 18, 22.5, 27, 31, 36, 40, 45] as const;
export const SAT_FAT_G = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
export const SODIUM_MG = [90, 180, 270, 360, 450, 540, 630, 720, 810, 900] as const;
export const FIBRE_G = [0.7, 1.4, 2.1, 2.8, 3.5] as const;
export const PROTEIN_G = [1.6, 3.2, 4.8, 6.4, 8.0] as const;

/** Points = number of thresholds strictly exceeded. */
export function pointsFor(value: number, thresholds: readonly number[]): number {
  let p = 0;
  for (const t of thresholds) if (value > t) p++;
  return p;
}

/** Beverage energy / sugars: 0 when <= 0, otherwise ceil(value / step) capped at 10. */
function beverageSteps(value: number, step: number): number {
  if (!(value > 0)) return 0;
  return Math.min(10, Math.ceil(value / step - 1e-9));
}

export function fvlPoints(pct: number, kind: 'food' | 'beverage'): number {
  if (kind === 'beverage') return pct > 80 ? 10 : pct > 60 ? 4 : pct > 40 ? 2 : 0;
  return pct > 80 ? 5 : pct > 60 ? 2 : pct > 40 ? 1 : 0;
}

export function gradeFromScore(score: number, kind: 'food' | 'beverage' = 'food'): NutriGrade {
  if (kind === 'beverage') return score <= 1 ? 'B' : score <= 5 ? 'C' : score <= 9 ? 'D' : 'E';
  return score <= -1 ? 'A' : score <= 2 ? 'B' : score <= 10 ? 'C' : score <= 18 ? 'D' : 'E';
}

const clampPct = (n: number) => (Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0);
const safe = (n: number) => (Number.isFinite(n) && n > 0 ? n : 0);

/** @param per100 nutrients per 100 g (or 100 ml) of the finished product @param fvlPct fruit/veg/legume/nut share, 0-100 */
export function computeNutriScore(per100: Nutrients, fvlPct: number, kind: 'food' | 'beverage' = 'food'): NutriScoreResult {
  const kj = safe(per100.calories) * KJ_PER_KCAL;
  const pct = clampPct(fvlPct);
  const energy = kind === 'beverage' ? beverageSteps(kj, 30) : pointsFor(kj, ENERGY_KJ);
  const sugars = kind === 'beverage' ? beverageSteps(safe(per100.sugar), 1.5) : pointsFor(safe(per100.sugar), SUGARS_G);
  const satFat = pointsFor(safe(per100.saturatedFat), SAT_FAT_G);
  const sodium = pointsFor(safe(per100.sodium), SODIUM_MG);
  const fibre = pointsFor(safe(per100.fiber), FIBRE_G);
  const protein = pointsFor(safe(per100.protein), PROTEIN_G);
  const fvl = fvlPoints(pct, kind);

  const negative = energy + sugars + satFat + sodium;
  const fvlMax = kind === 'beverage' ? 10 : 5;
  const proteinCounted = negative < 11 || fvl === fvlMax;
  const score = negative - (fibre + fvl + (proteinCounted ? protein : 0));

  const result: NutriScoreResult = {
    score,
    grade: gradeFromScore(score, kind),
    kind,
    points: { negative: { energy, sugars, satFat, sodium }, positive: { fibre, protein, fvl }, proteinCounted },
    per100,
    fvlPct: pct,
  };
  const hint = gradeHint(result);
  if (hint) result.hint = hint;
  return result;
}

const NEXT_BETTER_MAX: Record<'food' | 'beverage', { grade: NutriGrade; maxScore: number }[]> = {
  food: [
    { grade: 'D', maxScore: 18 },
    { grade: 'C', maxScore: 10 },
    { grade: 'B', maxScore: 2 },
    { grade: 'A', maxScore: -1 },
  ],
  beverage: [
    { grade: 'D', maxScore: 9 },
    { grade: 'C', maxScore: 5 },
    { grade: 'B', maxScore: 1 },
  ],
};

/**
 * "What would move this up a grade": the cheapest single negative component (relative to its current value) whose
 * reduction by whole points reaches the next better grade. Loop over 4 components x <= 10 thresholds. Approximate -
 * ignores the protein rule flipping when A drops below 11.
 */
export function gradeHint(r: NutriScoreResult): string | undefined {
  const next = NEXT_BETTER_MAX[r.kind].find((g) => g.maxScore < r.score && r.grade > g.grade);
  if (!next) return undefined;
  const need = r.score - next.maxScore; // points to shed
  const kj = r.per100.calories * KJ_PER_KCAL;
  const bev = r.kind === 'beverage';
  const comps: { label: string; unit: string; value: number; pts: number; table: readonly number[]; step?: number }[] = [
    { label: 'sugars', unit: 'g', value: r.per100.sugar, pts: r.points.negative.sugars, table: SUGARS_G, step: bev ? 1.5 : undefined },
    { label: 'saturated fat', unit: 'g', value: r.per100.saturatedFat, pts: r.points.negative.satFat, table: SAT_FAT_G },
    { label: 'sodium', unit: 'mg', value: r.per100.sodium, pts: r.points.negative.sodium, table: SODIUM_MG },
    { label: 'energy', unit: 'kcal', value: kj, pts: r.points.negative.energy, table: ENERGY_KJ, step: bev ? 30 : undefined },
  ];
  let best: { text: string; rel: number } | null = null;
  for (const c of comps) {
    if (c.pts < need || c.value <= 0) continue;
    const newPts = c.pts - need;
    // `newPts` points means: value <= threshold #newPts (points = thresholds strictly exceeded / ceil(value / step))
    const target = c.step !== undefined ? newPts * c.step : c.table[newPts];
    const cut = c.value - target;
    if (cut <= 0) continue;
    const rel = cut / c.value;
    const shown = c.label === 'energy' ? cut / KJ_PER_KCAL : cut;
    const text = `Cutting ${c.label} by about ${shown >= 10 ? Math.round(shown) : Math.round(shown * 10) / 10} ${c.unit} per 100 g would lift this to ${next.grade}.`;
    if (!best || rel < best.rel) best = { text, rel };
  }
  return best?.text;
}
