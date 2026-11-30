/**
 * Item representation: a bag of typed, field-weighted terms (BM25F-flavoured) + derived flavor traits, cuisine and
 * temperature. Everything is inferred from the recipe itself, so it works whether or not `cuisine` / `tags` are set.
 */
import { normalizeName } from '@/lib/food';
import {
  COLD_RE,
  CUISINES,
  CUISINE_NAMES,
  FLAVOR_WORDS,
  STAPLE_RE,
  SYSTEM_TAG_RE,
} from '../data/lexicon';
import { FLAVOR_TRAITS, type FlavorTrait } from '../types';
import { containsPhrase, ingredientKey, ingredientNorm, slug, tokenize } from './text';

/** The slice of a Recipe the recommender needs (plain data, ids as strings). */
export interface RecipeLite {
  id: string;
  title: string;
  description: string;
  imageUrl: string;
  category: string;
  dietType: string;
  cuisine?: string;
  tags: string[];
  prepTime: number;
  cookTime: number;
  servings: number;
  difficulty: string;
  source: string;
  ingredients: { name: string; foodId?: string }[];
  authorId: string;
  variantOf?: string;
  createdAt: number;
  likes: string[];
  allergens?: string[];
  dietTags?: string[];
  calories?: number;
  protein?: number;
}

export interface IngredientFeature {
  name: string;
  key: string;
  norm: string;
  staple: boolean;
}

export interface RecipeFeatures {
  /** term -> field weight x (1 + ln(count)) (idf is applied later) */
  terms: Map<string, number>;
  flavors: Record<FlavorTrait, number>;
  cuisine: string;
  temperature: 'hot' | 'cold';
  ingredients: IngredientFeature[];
  totalTime: number;
}

const FLAVOR_NORM = Object.fromEntries(
  FLAVOR_TRAITS.map((t) => [t, FLAVOR_WORDS[t].map((w) => normalizeName(w))])
) as Record<FlavorTrait, string[]>;
const CUISINE_NORM = Object.entries(CUISINES).map(([name, words]) => [name, words.map((w) => normalizeName(w))] as const);

const FIELD_WEIGHT = { ing: 1, title: 0.8, cuisine: 1.5, tag: 1, cat: 0.7, diet: 0.5, flavor: 1, time: 0.5, diff: 0.3 } as const;

export const totalMinutes = (r: Pick<RecipeLite, 'prepTime' | 'cookTime'>): number => (r.prepTime || 0) + (r.cookTime || 0);

export function timeBucket(total: number): 'quick' | 'medium' | 'long' {
  return total <= 25 ? 'quick' : total <= 60 ? 'medium' : 'long';
}

/** Maps a free-text cuisine ("North Indian", "italian") onto a known cuisine name, else Title Case of the input. */
export function canonicalCuisine(raw: string | undefined | null): string | null {
  const s = (raw ?? '').trim();
  if (!s) return null;
  const lower = s.toLowerCase();
  const known = CUISINE_NAMES.find((c) => lower.includes(c.toLowerCase()));
  if (known) return known;
  return s.replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 30);
}

function phraseHits(text: string, phrases: string[]): number {
  let hits = 0;
  for (const p of phrases) if (containsPhrase(text, p)) hits++;
  return hits;
}

/** Cuisine by keyword vote over normalised title + ingredient text (first keyword of a cuisine counts double). */
export function inferCuisine(r: RecipeLite, text?: string): string {
  const given = canonicalCuisine(r.cuisine);
  if (given) return given;
  const hay = text ?? normalizeName(`${r.title} ${r.ingredients.map((i) => i.name).join(' ')}`);
  let best = 'International';
  let bestScore = 0;
  for (const [cuisine, words] of CUISINE_NORM) {
    let score = 0;
    words.forEach((w, i) => {
      if (containsPhrase(hay, w)) score += i === 0 ? 2 : 1;
    });
    if (score > bestScore) {
      best = cuisine;
      bestScore = score;
    }
  }
  return best;
}

/** Trait strength 0..1: ingredient hits count 1, title / description hits 0.5; `cookTime === 0` adds freshness. */
export function flavorTraits(r: RecipeLite): Record<FlavorTrait, number> {
  const ingText = normalizeName(r.ingredients.map((i) => i.name).join(' , '));
  const topText = normalizeName(`${r.title} ${r.description} ${r.tags.join(' ')}`);
  const out = {} as Record<FlavorTrait, number>;
  for (const trait of FLAVOR_TRAITS) {
    const words = FLAVOR_NORM[trait];
    let score = phraseHits(ingText, words) + 0.5 * phraseHits(topText, words);
    if (trait === 'fresh' && r.cookTime === 0 && r.category !== 'Dessert') score += 1;
    out[trait] = Math.min(1, score / 2);
  }
  return out;
}

export function temperatureOf(r: RecipeLite, text?: string): 'hot' | 'cold' {
  const hay = text ?? `${r.title} ${r.ingredients.map((i) => i.name).join(' ')}`.toLowerCase();
  if (COLD_RE.test(hay) && (r.cookTime === 0 || /smoothie|lassi|shake|salad|sandwich|raita/.test(hay))) return 'cold';
  return r.cookTime === 0 && r.category === 'Beverage' ? 'cold' : 'hot';
}

export function extractFeatures(r: RecipeLite): RecipeFeatures {
  const counts = new Map<string, number>();
  const bump = (term: string, w: number) => counts.set(term, (counts.get(term) ?? 0) + w);

  const ingredients: IngredientFeature[] = r.ingredients.map((i) => {
    const norm = ingredientNorm(i.name);
    return { name: i.name, key: ingredientKey(i.name, i.foodId), norm, staple: STAPLE_RE.test(norm) || !norm };
  });
  const rawCounts = new Map<string, number>();
  const count = (term: string) => rawCounts.set(term, (rawCounts.get(term) ?? 0) + 1);

  for (const ing of ingredients) {
    if (ing.staple) continue;
    if (ing.key.startsWith('food:')) count(ing.key);
    else for (const t of ing.norm.split(' ')) if (t) count(`ing:${t}`);
  }
  for (const t of tokenize(r.title)) count(`title:${t}`);
  for (const tag of r.tags) if (!SYSTEM_TAG_RE.test(tag)) count(`tag:${slug(tag)}`);
  const hay = normalizeName(`${r.title} ${r.ingredients.map((i) => i.name).join(' ')}`);
  const cuisine = inferCuisine(r, hay);
  count(`cuisine:${slug(cuisine)}`);
  count(`cat:${slug(r.category)}`);
  count(`diet:${slug(r.dietType)}`);
  count(`time:${timeBucket(totalMinutes(r))}`);
  count(`diff:${slug(r.difficulty)}`);
  const flavors = flavorTraits(r);
  for (const trait of FLAVOR_TRAITS) if (flavors[trait] >= 0.5) count(`flavor:${trait}`);

  for (const [term, c] of rawCounts) {
    const field = term.slice(0, term.indexOf(':')) as keyof typeof FIELD_WEIGHT;
    bump(term, (FIELD_WEIGHT[field] ?? 1) * (1 + Math.log(c)));
  }

  return { terms: counts, flavors, cuisine, temperature: temperatureOf(r), ingredients, totalTime: totalMinutes(r) };
}
