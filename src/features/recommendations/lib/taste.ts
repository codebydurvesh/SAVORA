/** "Taste DNA": an explainable summary of what the recommender has learned about one user (pure). */
import { FLAVOR_TRAITS, INTERACTION_TYPES, type InteractionType, type TasteSummary, type Tier } from '../types';
import { confidenceOf } from './fusion';
import { prepareUser, type RecModel, type UserSignals } from './recommender';
import { POSITIVE_MIN } from './signals';
import { urgencyOf } from './pantryMatch';

export function tasteSummary(model: RecModel, user: UserSignals, now: number): TasteSummary {
  const ctx = prepareUser(model, user, now);
  const counts = Object.fromEntries(INTERACTION_TYPES.map((t) => [t, 0])) as Record<InteractionType, number>;
  for (const e of user.events) counts[e.type]++;

  const cuisine = new Map<string, number>();
  const category = new Map<string, number>();
  const ingredient = new Map<string, number>();
  const flavorSum = Object.fromEntries(FLAVOR_TRAITS.map((t) => [t, 0])) as Record<(typeof FLAVOR_TRAITS)[number], number>;
  let total = 0;
  const liked: { title: string; a: number }[] = [];
  for (const { id, a } of ctx.history) {
    const r = model.recipes.get(id);
    const f = model.features.get(id);
    if (!r || !f) continue;
    total += a;
    liked.push({ title: r.title, a });
    cuisine.set(f.cuisine, (cuisine.get(f.cuisine) ?? 0) + a);
    category.set(r.category, (category.get(r.category) ?? 0) + a);
    for (const t of FLAVOR_TRAITS) flavorSum[t] += a * f.flavors[t];
    for (const ing of f.ingredients) if (!ing.staple && ing.norm) ingredient.set(ing.norm, (ingredient.get(ing.norm) ?? 0) + a);
  }
  // cuisine preferences from the dietary profile count as prior evidence
  for (const c of ctx.prefs) cuisine.set(c, (cuisine.get(c) ?? 0) + POSITIVE_MIN);
  const cuisineTotal = [...cuisine.values()].reduce((s, x) => s + x, 0) || 1;
  const top = <T>(m: Map<string, number>, n: number, f: (k: string, v: number) => T): T[] =>
    [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map(([k, v]) => f(k, v));

  const nHist = ctx.taste.nHist;
  const tier: Tier = nHist === 0 ? 'cold' : confidenceOf(nHist) < 0.8 ? 'sparse' : 'warm';
  return {
    tier,
    confidence: confidenceOf(ctx.taste.nEff),
    counts,
    topCuisines: top(cuisine, 5, (name, v) => ({ name, weight: Math.round((v / cuisineTotal) * 100) / 100 })),
    flavors: FLAVOR_TRAITS.map((trait) => ({ trait, value: total > 0 ? Math.round((flavorSum[trait] / total) * 100) / 100 : 0 })),
    topIngredients: top(ingredient, 8, (name) => name),
    categoryMix: top(category, 6, (c, v) => ({ category: c, share: Math.round((v / (total || 1)) * 100) / 100 })),
    likedTitles: liked.sort((a, b) => b.a - a.a).slice(0, 5).map((l) => l.title),
    constraints: { diet: ctx.cons.diet, allergens: ctx.cons.allergens, disliked: ctx.cons.disliked },
    pantry: {
      active: ctx.pantry.size,
      expiringSoon: user.pantry.filter((p) => p.expiresAt !== null && p.expiresAt > now && urgencyOf(p.expiresAt, now) >= 1).length,
    },
  };
}
