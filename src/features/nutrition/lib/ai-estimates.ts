/**
 * Validation + normalisation of AI nutrient estimates for ingredient lines our food database cannot resolve.
 * Nothing the model returns is trusted: every item must pass bounds and an Atwater consistency check, otherwise it
 * is rejected and the line stays "unknown". Pure, O(n).
 *
 *  bounds   per 100 g: kcal 0-900, protein/carbs/fat/fibre/sugar 0-100, P+C+F <= 105, sugar & fibre <= carbs + 1,
 *           saturated fat <= fat + 0.5, sodium 0-40000 mg, cholesterol 0-3000 mg
 *  Atwater  expected = 4P + 4C + 9F; when |kcal - expected| > 0.25 x max(kcal, 40) + 20 the kcal value is replaced by
 *           the macro-derived one and the confidence drops one notch
 */
import type { Nutrients } from '@/lib/food/types';
import type { AiEstimate, Confidence } from '../types';

export interface ExpectedLine {
  /** index of the entry in the analysed list */
  index: number;
  text: string;
  /** grams already known from the quantity (the model's weight is ignored then) */
  knownGrams: number | null;
}

export interface RawAiItem {
  i: number;
  name: string;
  grams: number;
  per100g: Nutrients;
  confidence: Confidence;
}

const NOTCH: Record<Confidence, Confidence> = { high: 'medium', medium: 'low', low: 'low' };

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const between = (n: number, lo: number, hi: number) => n >= lo && n <= hi;

export function plausibleNutrients(n: Nutrients): boolean {
  const vals = Object.values(n);
  if (!vals.every((v) => finite(v) && v >= 0)) return false;
  if (!between(n.calories, 0, 900)) return false;
  for (const k of ['protein', 'carbs', 'fat', 'fiber', 'sugar'] as const) if (!between(n[k], 0, 100)) return false;
  if (n.protein + n.carbs + n.fat > 105) return false;
  if (n.sugar > n.carbs + 1 || n.fiber > n.carbs + 1) return false;
  if (n.saturatedFat > n.fat + 0.5) return false;
  if (!between(n.sodium, 0, 40000) || !between(n.cholesterol, 0, 3000)) return false;
  return true;
}

/** Replace an inconsistent kcal figure by the macro-derived one. */
export function atwaterCorrect(n: Nutrients): { nutrients: Nutrients; corrected: boolean } {
  const expected = 4 * n.protein + 4 * n.carbs + 9 * n.fat;
  if (Math.abs(n.calories - expected) > 0.25 * Math.max(n.calories, 40) + 20) {
    return { nutrients: { ...n, calories: Math.round(expected) }, corrected: true };
  }
  return { nutrients: n, corrected: false };
}

const cleanName = (s: unknown) =>
  String(s ?? '')
    .replace(/[\u0000-\u001f\u007f<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);

export function validateEstimates(items: RawAiItem[], expected: ExpectedLine[]): { accepted: AiEstimate[]; rejected: number } {
  const byIndex = new Map(expected.map((e) => [e.index, e]));
  const seen = new Set<number>();
  const accepted: AiEstimate[] = [];
  let rejected = 0;

  for (const it of Array.isArray(items) ? items : []) {
    const line = byIndex.get(it?.i);
    if (!line || seen.has(it.i)) {
      rejected++;
      continue;
    }
    seen.add(it.i);
    if (!it.per100g || !plausibleNutrients(it.per100g)) {
      rejected++;
      continue;
    }
    const grams = line.knownGrams !== null && line.knownGrams > 0 ? line.knownGrams : it.grams;
    if (!finite(grams) || !between(grams, 0.5, 2000)) {
      rejected++;
      continue;
    }
    const { nutrients, corrected } = atwaterCorrect(it.per100g);
    const base: Confidence = it.confidence === 'high' || it.confidence === 'medium' || it.confidence === 'low' ? it.confidence : 'low';
    accepted.push({
      index: it.i,
      name: cleanName(it.name) || line.text.slice(0, 60),
      grams: Math.round(grams * 10) / 10,
      per100g: nutrients,
      confidence: corrected ? NOTCH[base] : base,
      note: corrected ? 'AI estimate - calories re-derived from macros' : 'AI estimate',
    });
  }
  return { accepted, rejected };
}
