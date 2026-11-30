/**
 * Implicit-feedback signals (pure; every time-dependent function takes `now`).
 *  - affinity a(u,i): decayed, typed sum of a user's events on a recipe   (half-life 30 days)
 *  - taste vector: Rocchio relevance feedback over TF-IDF vectors (positives pull, dismissals push away)
 *  - popularity: Hacker-News style gravity   P_i = sum_e w_e / (ageDays_e + 2)^1.4
 *  - exploration: UCB-style bonus 1/sqrt(1+n_i) so new / AI recipes get a chance
 */
import type { InteractionType } from '../types';
import { slug } from './text';
import { addScaled, vectorize, type SparseVec, type TfidfIndex } from './tfidf';

export interface InteractionEvent {
  user: string;
  recipe: string;
  type: InteractionType;
  /** epoch ms */
  at: number;
  /** derived from Recipe.likes / User.favorites (no timestamp of its own) */
  pseudo?: boolean;
}

export const DAY_MS = 86_400_000;
export const TYPE_WEIGHT: Record<InteractionType, number> = { view: 0.5, like: 3, save: 4, cook: 5, dismiss: -4 };
export const HALF_LIFE_DAYS = 30;
/** views alone must never look like a positive signal: the cap stays below POSITIVE_MIN */
export const VIEW_CAP = 0.9;
export const AFFINITY_CLAMP = 5;
/** a >= this -> part of the taste profile (H+). A like (3) keeps qualifying for ~47 days. */
export const POSITIVE_MIN = 1;
/** a >= this -> counts as a collaborative-filtering signal */
export const CF_MIN = 1;
/** age assigned to pseudo-events (explicit likes / favourites have no timestamp) */
export const PSEUDO_AGE_DAYS = 14;
export const GRAVITY = 1.4;

export const ageDays = (at: number, now: number): number => Math.max(0, (now - at) / DAY_MS);

/** Exponential decay with the given half-life: 0.5^(age/half). */
export const decay = (age: number, halfLife = HALF_LIFE_DAYS): number => Math.pow(0.5, age / halfLife);

/** a(u,i) per recipe for ONE user's events: decayed typed sum, views capped, clamped to +-5. */
export function affinityMap(events: InteractionEvent[], now: number): Map<string, number> {
  const sums = new Map<string, number>();
  const views = new Map<string, number>();
  for (const e of events) {
    const w = TYPE_WEIGHT[e.type] * decay(ageDays(e.at, now));
    if (e.type === 'view') views.set(e.recipe, Math.min(VIEW_CAP, (views.get(e.recipe) ?? 0) + w));
    else sums.set(e.recipe, (sums.get(e.recipe) ?? 0) + w);
  }
  for (const [r, v] of views) sums.set(r, (sums.get(r) ?? 0) + v);
  for (const [r, a] of sums) sums.set(r, Math.max(-AFFINITY_CLAMP, Math.min(AFFINITY_CLAMP, a)));
  return sums;
}

/** Groups events by user. */
export function groupByUser(events: InteractionEvent[]): Map<string, InteractionEvent[]> {
  const out = new Map<string, InteractionEvent[]>();
  for (const e of events) {
    const list = out.get(e.user);
    if (list) list.push(e);
    else out.set(e.user, [e]);
  }
  return out;
}

/** Gravity popularity per recipe over ALL users' events (dismissals ignored). */
export function popularityScores(events: InteractionEvent[], now: number): Map<string, number> {
  const out = new Map<string, number>();
  for (const e of events) {
    if (e.type === 'dismiss') continue;
    const age = e.pseudo ? PSEUDO_AGE_DAYS : ageDays(e.at, now);
    out.set(e.recipe, (out.get(e.recipe) ?? 0) + TYPE_WEIGHT[e.type] / Math.pow(age + 2, GRAVITY));
  }
  return out;
}

/** Real (non-pseudo) like / save / cook events in the last `days` days, per recipe: "Trending: n cooks this week". */
export function trendingCounts(events: InteractionEvent[], now: number, days = 7): Map<string, number> {
  const out = new Map<string, number>();
  for (const e of events) {
    if (e.pseudo || e.type === 'view' || e.type === 'dismiss') continue;
    if (ageDays(e.at, now) <= days) out.set(e.recipe, (out.get(e.recipe) ?? 0) + 1);
  }
  return out;
}

/** Positive (like / save / cook) events per recipe, any age - the n_i of the exploration bonus. */
export function positiveCounts(events: InteractionEvent[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const e of events) {
    if (e.type === 'view' || e.type === 'dismiss') continue;
    out.set(e.recipe, (out.get(e.recipe) ?? 0) + 1);
  }
  return out;
}

/** UCB-style exploration bonus: 1 for an unseen recipe, shrinking as evidence accumulates. */
export const exploreScore = (n: number): number => 1 / Math.sqrt(1 + Math.max(0, n));

export interface TasteVectors {
  /** un-normalised Rocchio centroid of the positives (+ cuisine prior) */
  pos: SparseVec;
  /** un-normalised centroid of dismissed recipes */
  neg: SparseVec;
  /** sum of positive affinities */
  nHist: number;
  /** nHist + 1.5 per cuisine preference present in the catalogue (prior pseudo-evidence) */
  nEff: number;
}

/**
 * Rocchio-style taste profile:  p = sum_{a_i >= 1.5} a_i v_i + sum_{cuisine prefs} 1.5 e_c ,  n = sum_{a_i < 0} |a_i| v_i
 * Cost O(|H| * L).
 */
export function tasteVectors(index: TfidfIndex, affinity: Map<string, number>, cuisinePrefs: string[] = []): TasteVectors {
  const pos: SparseVec = new Map();
  const neg: SparseVec = new Map();
  let nHist = 0;
  for (const [id, a] of affinity) {
    const v = index.vectors.get(id);
    if (!v) continue;
    if (a >= POSITIVE_MIN) {
      addScaled(pos, v, a);
      nHist += a;
    } else if (a < 0) {
      addScaled(neg, v, -a);
    }
  }
  let prefs = 0;
  for (const c of cuisinePrefs.slice(0, 3)) {
    const pv = vectorize(index, new Map([[`cuisine:${slug(c)}`, 1]]));
    if (pv.size === 0) continue;
    addScaled(pos, pv, 1.5);
    prefs++;
  }
  return { pos, neg, nHist, nEff: nHist + 1.5 * prefs };
}
