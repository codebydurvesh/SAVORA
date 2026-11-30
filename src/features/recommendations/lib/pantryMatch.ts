/**
 * Pantry match (pure). Staples (salt, pepper, water, oil, ice) are ignored on both sides of the ratio.
 *   coverage(c) = |matched non-staple ingredients| / |non-staple ingredients|
 *   pantry(c)   = min(1, coverage + 0.25 * sum_{matched} urgency / |non-staple ingredients|)
 *   urgency     = 1 when the item expires within 3 days, 0.5 within 7 days, else 0   (days = IST calendar days)
 * Expired items never count. Matching order: catalogue id, normalised name, whole-word phrase inside the ingredient.
 */
import { findFood } from '@/lib/food';
import type { PantryMatchInfo } from '../types';
import type { IngredientFeature } from './features';
import { DAY_MS } from './signals';
import { containsPhrase, ingredientNorm } from './text';

export interface PantryEntry {
  name: string;
  foodId?: string;
  /** epoch ms; null = unknown (never urgent, never expired) */
  expiresAt: number | null;
}

export interface PantryIndex {
  /** `food:<id>` / `norm:<phrase>` -> urgency 0 | 0.5 | 1 */
  keys: Map<string, number>;
  /** normalised phrases for whole-word containment matching */
  phrases: { phrase: string; urgency: number }[];
  size: number;
}

export interface PantryResult extends PantryMatchInfo {
  score: number;
}

const IST_OFFSET_MS = 330 * 60_000;
/** IST calendar-day index of an instant. */
export const istDay = (t: number): number => Math.floor((t + IST_OFFSET_MS) / DAY_MS);
/** Whole IST days from `now` until `expiresAt` (negative = already expired). */
export const daysLeft = (expiresAt: number, now: number): number => istDay(expiresAt) - istDay(now);

export function urgencyOf(expiresAt: number | null, now: number): number {
  if (expiresAt === null) return 0;
  const d = daysLeft(expiresAt, now);
  return d <= 3 ? 1 : d <= 7 ? 0.5 : 0;
}

export function buildPantryIndex(entries: PantryEntry[], now: number): PantryIndex {
  const keys = new Map<string, number>();
  const phraseMap = new Map<string, number>();
  let size = 0;
  const put = (m: Map<string, number>, k: string, u: number) => m.set(k, Math.max(m.get(k) ?? 0, u));
  for (const e of entries) {
    if (e.expiresAt !== null && e.expiresAt <= now) continue; // expired stock is not usable
    const urgency = urgencyOf(e.expiresAt, now);
    const id = e.foodId ?? findFood(e.name)?.id;
    const norm = ingredientNorm(e.name);
    if (!id && !norm) continue;
    size++;
    if (id) put(keys, `food:${id}`, urgency);
    if (norm) {
      put(keys, `norm:${norm}`, urgency);
      if (norm.length >= 3) put(phraseMap, norm, urgency);
    }
  }
  return { keys, phrases: [...phraseMap].map(([phrase, urgency]) => ({ phrase, urgency })), size };
}

function matchUrgency(ing: IngredientFeature, idx: PantryIndex): number | null {
  const byId = ing.key.startsWith('food:') ? idx.keys.get(ing.key) : undefined;
  if (byId !== undefined) return byId;
  const byNorm = idx.keys.get(`norm:${ing.norm}`);
  if (byNorm !== undefined) return byNorm;
  for (const p of idx.phrases) if (containsPhrase(ing.norm, p.phrase)) return p.urgency;
  return null;
}

export function pantryMatch(ingredients: IngredientFeature[], idx: PantryIndex): PantryResult {
  const real = ingredients.filter((i) => !i.staple);
  if (real.length === 0 || idx.size === 0) {
    return { score: 0, coverage: 0, matched: [], missing: real.map((i) => i.name), expiringSoon: [] };
  }
  const matched: string[] = [];
  const missing: string[] = [];
  const expiringSoon: string[] = [];
  let urgencySum = 0;
  for (const ing of real) {
    const u = matchUrgency(ing, idx);
    if (u === null) {
      missing.push(ing.name);
    } else {
      matched.push(ing.name);
      urgencySum += u;
      if (u >= 1) expiringSoon.push(ing.name);
    }
  }
  const coverage = matched.length / real.length;
  const score = matched.length === 0 ? 0 : Math.min(1, coverage + (0.25 * urgencySum) / real.length);
  return { score, coverage, matched, missing, expiringSoon };
}
