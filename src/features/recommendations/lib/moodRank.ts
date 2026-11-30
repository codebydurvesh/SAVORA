/**
 * Mood ranking: structured MoodFilters -> ranked recipes (pure).
 *
 *   S     = sum_c w_c * crit_c / sum_c w_c   over the criteria the user actually asked for (the rest are dropped):
 *           flavor .30 | vibe .20 | lexical (include terms) .25 | time fit .10 | category/cuisine match .10 | temperature .05
 *   final = 0.75 * S + 0.25 * personal   (personal = the balanced hybrid score, scaled by its maximum)
 * Hard filters: constraints (allergen / diet / dislikes), excluded words, the extra diet the query asked for,
 * `total <= maxMinutes` and the requested categories. When fewer than 3 recipes survive, time is relaxed x1.5, then
 * categories (reported in `relaxed`). Allergens are never relaxed. O(N * L), then MMR (lambda 0.8).
 */
import { normalizeName } from '@/lib/food';
import type { DietId } from '@/lib/food/types';
import type { MoodFilters, RecItem, Vibe } from '../types';
import { dietCompliant } from './constraints';
import { mmr } from './fusion';
import { expandExclusions } from './moodParser';
import {
  byScore,
  eligible,
  poolOf,
  prepareUser,
  renderItem,
  scorePool,
  simBetween,
  type Candidate,
  type RecModel,
  type UserSignals,
} from './recommender';
import { containsPhrase } from './text';

const WEIGHTS = { flavor: 0.3, vibe: 0.2, lexical: 0.25, time: 0.1, match: 0.1, temp: 0.05 } as const;
const PROTEIN_WORDS = /\b(paneer|chicken|egg|dal|lentil|tofu|chickpea|bean|fish|shrimp|prawn|beef|lamb|mutton|yogurt|curd|quinoa|soy)\b/;

const mean = (xs: number[]): number => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
const clamp01 = (x: number): number => Math.max(0, Math.min(1, x));

/** How well a recipe fits one vibe, 0..1 (flavor traits + metadata). */
export function vibeScore(c: Candidate, vibe: Vibe): number {
  const { r, f } = c;
  const fl = f.flavors;
  const cal = r.calories;
  switch (vibe) {
    case 'comfort':
      return clamp01(0.5 * fl.hearty + 0.25 * fl.creamy + 0.25 * (f.temperature === 'hot' ? 1 : 0));
    case 'healthy':
      return clamp01(0.4 * fl.fresh + 0.3 * (cal === undefined ? 0.5 : cal <= 450 ? 1 : cal <= 600 ? 0.5 : 0) + 0.3 * (1 - 0.5 * fl.creamy - 0.5 * fl.crispy));
    case 'indulgent':
      return r.category === 'Dessert' ? 1 : clamp01(0.4 * fl.creamy + 0.3 * fl.sweet + 0.3 * fl.crispy);
    case 'light':
      return clamp01(0.4 * fl.fresh + 0.3 * (cal === undefined ? 0.5 : cal <= 400 ? 1 : cal <= 550 ? 0.5 : 0) + 0.3 * (f.totalTime <= 30 ? 1 : 0));
    case 'festive':
      return clamp01(0.5 * (r.servings >= 4 ? 1 : 0) + 0.3 * (r.category === 'Dessert' || r.difficulty !== 'Easy' ? 1 : 0) + 0.2 * fl.creamy);
    case 'protein':
      if (r.protein !== undefined) return clamp01(r.protein / 30);
      return f.ingredients.some((i) => PROTEIN_WORDS.test(i.norm)) ? 0.6 : 0;
    case 'budget':
      return clamp01(1 - (r.ingredients.length - 4) / 8);
    case 'impressive':
      return clamp01((r.difficulty === 'Hard' ? 0.8 : r.difficulty === 'Medium' ? 0.5 : 0.2) + (f.totalTime >= 45 ? 0.2 : 0));
  }
}

export interface MoodRankResult {
  items: RecItem[];
  relaxed: string[];
  candidates: number;
}

export function rankByMood(model: RecModel, user: UserSignals | null, f: MoodFilters, opts: { limit: number; now: number }): MoodRankResult {
  const { now } = opts;
  const ctx = user ? prepareUser(model, user, now) : null;
  const { list } = eligible(model, ctx, {});
  const excl = expandExclusions(f.exclude).map((e) => normalizeName(e)).filter(Boolean);
  const include = f.include.map((e) => normalizeName(e)).filter(Boolean);

  const base = list.filter((c) => {
    const title = normalizeName(c.r.title);
    if (excl.some((e) => containsPhrase(title, e) || c.f.ingredients.some((i) => containsPhrase(i.norm, e)))) return false;
    return f.diet === 'none' || dietCompliant(c.r, f.diet as DietId, model.safety);
  });
  const select = (timeFactor: number, useCategory: boolean) =>
    base.filter(
      (c) =>
        (!f.maxMinutes || c.f.totalTime <= f.maxMinutes * timeFactor) &&
        (!useCategory || f.categories.length === 0 || f.categories.includes(c.r.category))
    );
  const relaxed: string[] = [];
  let sel = select(1, true);
  if (sel.length < 3 && f.maxMinutes) {
    sel = select(1.5, true);
    relaxed.push('time');
  }
  if (sel.length < 3 && f.categories.length) {
    sel = select(f.maxMinutes ? 1.5 : 1, false);
    relaxed.push('category');
  }

  // criteria the user asked for
  const crit: { w: number; fn: (c: Candidate) => number }[] = [];
  if (f.flavors.length) crit.push({ w: WEIGHTS.flavor, fn: (c) => mean(f.flavors.map((t) => c.f.flavors[t])) });
  if (f.vibe.length) crit.push({ w: WEIGHTS.vibe, fn: (c) => mean(f.vibe.map((v) => vibeScore(c, v))) });
  if (include.length) {
    crit.push({
      w: WEIGHTS.lexical,
      fn: (c) => {
        const title = normalizeName(c.r.title);
        return mean(include.map((p) => (containsPhrase(title, p) || c.f.ingredients.some((i) => containsPhrase(i.norm, p)) ? 1 : 0)));
      },
    });
  }
  const max = f.maxMinutes;
  if (max) crit.push({ w: WEIGHTS.time, fn: (c) => clamp01(1 - Math.max(0, c.f.totalTime - max) / max) });
  if (f.categories.length || f.cuisines.length) {
    crit.push({
      w: WEIGHTS.match,
      fn: (c) =>
        mean([
          ...(f.categories.length ? [f.categories.includes(c.r.category) ? 1 : 0] : []),
          ...(f.cuisines.length ? [f.cuisines.includes(c.f.cuisine) ? 1 : 0] : []),
        ]),
    });
  }
  if (f.temperature !== 'any') crit.push({ w: WEIGHTS.temp, fn: (c) => (c.f.temperature === f.temperature ? 1 : 0) });
  const wSum = crit.reduce((s, x) => s + x.w, 0);

  const sp = scorePool(model, ctx, poolOf(sel, ctx), 'balanced');
  const maxPersonal = Math.max(1e-9, ...sp.scored.map((s) => s.score));
  const ranked = sp.scored.map((s) => {
    const S = wSum > 0 ? crit.reduce((acc, x) => acc + x.w * x.fn(s.c), 0) / wSum : 0;
    const personal = s.score / maxPersonal;
    return { ...s, score: wSum > 0 ? 0.75 * S + 0.25 * personal : personal, S };
  });
  ranked.sort(byScore);
  const picked = mmr(ranked.slice(0, opts.limit * 3), opts.limit, 0.8, simBetween(model));

  const items = picked.map((s) => {
    const parts: string[] = [];
    for (const t of f.flavors) if (s.c.f.flavors[t] >= 0.5) parts.push(t);
    for (const v of f.vibe) if (vibeScore(s.c, v) >= 0.5) parts.push(v);
    for (const p of f.include) if (crit.length && containsPhrase(normalizeName(s.c.r.title), normalizeName(p))) parts.push(p);
    if (f.temperature !== 'any' && s.c.f.temperature === f.temperature) parts.push(f.temperature === 'hot' ? 'served hot' : 'served cold');
    if (f.cuisines.includes(s.c.f.cuisine)) parts.push(s.c.f.cuisine);
    const text = parts.length
      ? `Matches ${[...new Set(parts)].slice(0, 3).join(', ')}${f.maxMinutes ? ` · ready in ${s.c.f.totalTime} min` : ''}`
      : f.maxMinutes
        ? `Ready in ${s.c.f.totalTime} min`
        : '';
    return renderItem(model, ctx, s, sp, now, text ? [{ kind: 'mood' as const, text }] : [], s.score);
  });
  return { items, relaxed, candidates: sel.length };
}
