/**
 * FDA-style Nutrition Facts model (21 CFR 101.9(c) rounding, % Daily Value from the UNROUNDED amount).
 * Rounding rules and DRVs checked 2026-11-30 at https://www.law.cornell.edu/cfr/text/21/101.9
 *
 *   calories      <5 -> 0 | <=50 -> nearest 5 | >50 -> nearest 10
 *   fat, sat fat  <0.5 -> 0 | <5 g -> nearest 0.5 | >=5 g -> nearest 1
 *   cholesterol   <2 -> 0 | 2..5 -> "less than 5 mg" | else nearest 5
 *   sodium        <5 -> 0 | 5..140 -> nearest 5 | >140 -> nearest 10
 *   carbs/fibre/sugars/protein  <0.5 -> 0 | <1 -> "less than 1 g" (fibre, sugars) | else nearest 1
 *   %DV           nearest whole percent; none for total sugars and protein
 *
 * Honest by construction: trans fat, added sugars, vitamin D, calcium, iron and potassium are not in `Nutrients`,
 * so they are omitted and the footnote says so - nothing is invented. "FDA-style", never "FDA-compliant".
 */
import type { Nutrients } from '@/lib/food';
import { FDA_DV } from '../data/daily-values';
import type { LabelModel, LabelRow } from '../types';

const nearest = (v: number, step: number) => Math.round(v / step) * step;
const fix = (n: number) => Math.round(n * 10) / 10;

export function roundCalories(v: number): number {
  if (!(v >= 5)) return 0;
  return v <= 50 ? nearest(v, 5) : nearest(v, 10);
}

type LabelKey = LabelRow['key'];

/** FDA-rounded amount + display text for one nutrient. */
export function formatLabelAmount(key: LabelKey, value: number): { amount: number; text: string } {
  const v = Number.isFinite(value) && value > 0 ? value : 0;
  const unit = key === 'cholesterol' || key === 'sodium' ? 'mg' : 'g';
  const out = (amount: number, text?: string) => ({ amount, text: text ?? `${fix(amount)} ${unit}` });

  switch (key) {
    case 'fat':
    case 'saturatedFat':
      if (v < 0.5) return out(0);
      return out(v < 5 ? nearest(v, 0.5) : Math.round(v));
    case 'cholesterol':
      if (v < 2) return out(0);
      if (v <= 5) return out(5, 'less than 5 mg');
      return out(nearest(v, 5));
    case 'sodium':
      if (v < 5) return out(0);
      return out(v <= 140 ? nearest(v, 5) : nearest(v, 10));
    case 'fiber':
    case 'sugar':
      if (v < 0.5) return out(0);
      if (v < 1) return out(1, 'less than 1 g');
      return out(Math.round(v));
    default: // carbs, protein
      if (v < 0.5) return out(0);
      return out(Math.max(1, Math.round(v)));
  }
}

const ROWS: { key: LabelKey; label: string; indent: boolean; bold: boolean }[] = [
  { key: 'fat', label: 'Total Fat', indent: false, bold: true },
  { key: 'saturatedFat', label: 'Saturated Fat', indent: true, bold: false },
  { key: 'cholesterol', label: 'Cholesterol', indent: false, bold: true },
  { key: 'sodium', label: 'Sodium', indent: false, bold: true },
  { key: 'carbs', label: 'Total Carbohydrate', indent: false, bold: true },
  { key: 'fiber', label: 'Dietary Fiber', indent: true, bold: false },
  { key: 'sugar', label: 'Total Sugars', indent: true, bold: false },
  { key: 'protein', label: 'Protein', indent: false, bold: true },
];

export const LABEL_FOOTNOTE =
  'Estimate. Trans fat, added sugars, vitamin D, calcium, iron and potassium are not tracked. % Daily Value is based on a 2,000 calorie diet.';

/** @param perServing per-serving nutrients @param servingGrams estimated finished weight of one serving */
export function buildLabel(perServing: Nutrients, servingGrams: number, servings: number): LabelModel {
  const rows: LabelRow[] = ROWS.map((r) => {
    const raw = perServing[r.key];
    const f = formatLabelAmount(r.key, raw);
    const dvBase = FDA_DV[r.key];
    return {
      key: r.key,
      label: r.label,
      text: f.text,
      amount: f.amount,
      unit: r.key === 'cholesterol' || r.key === 'sodium' ? 'mg' : 'g',
      dv: dvBase ? Math.round((Math.max(0, raw) / dvBase) * 100) : null,
      indent: r.indent,
      bold: r.bold,
    };
  });
  const grams = Number.isFinite(servingGrams) && servingGrams > 0 ? Math.round(servingGrams) : null;
  return {
    servings,
    servingText: grams ? `1 serving (about ${grams} g)` : '1 serving',
    calories: roundCalories(perServing.calories),
    rows,
    footnote: LABEL_FOOTNOTE,
  };
}

/** Bands used for the % Daily Value badge: <= 5 low, >= 20 high. */
export function dvBand(dv: number | null): 'low' | 'mid' | 'high' | null {
  if (dv === null) return null;
  return dv <= 5 ? 'low' : dv >= 20 ? 'high' : 'mid';
}
