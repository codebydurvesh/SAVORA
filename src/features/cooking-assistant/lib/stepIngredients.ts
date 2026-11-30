/**
 * Step <-> ingredient linking. For every recipe step we work out which ingredients it mentions, so cook mode can show
 * "you need now: 2 tbsp butter" chips (scaled), order the mise-en-place checklist by first use, and answer
 * "how much salt?" from the right line.
 *
 * Algorithm: each ingredient name is split into alternatives ("salt and pepper", "pancetta or bacon"), singularised and stripped
 * of noise words (fresh, chopped, colours...). A group matches a step when
 *   - all of its significant tokens appear, or
 *   - a non-head token (>= 4 letters) appears ("olive" in "olive oil"), or
 *   - its head noun appears and that head is not generic OR is unique among the recipe's ingredients ("oil", "butter").
 * Complexity O(S * I * k) with k = tokens per ingredient (about 5 x 8 x 3 for a typical recipe).
 */
import { findFood, normalizeName } from '@/lib/food';

const NOISE = new Set([
  'fresh', 'freshly', 'large', 'small', 'medium', 'big', 'ripe', 'raw', 'chopped', 'minced', 'sliced', 'diced', 'grated', 'shredded', 'crushed',
  'melted', 'softened', 'peeled', 'cubed', 'finely', 'roughly', 'thinly', 'frozen', 'optional', 'extra', 'whole', 'mixed', 'warm', 'hot', 'cold',
  'taste', 'to', 'of', 'the', 'a', 'an', 'for', 'with', 'in', 'and', 'or', 'some', 'little', 'more', 'plus', 'red', 'green', 'black', 'white', 'yellow',
  'mixed', 'color', 'colour', 'piece', 'slice', 'clove', 'cup', 'tbsp', 'tsp', 'can', 'pinch', 'pure', 'plain', 'boneless', 'skinless',
]);
const GENERIC_HEAD = new Set(['oil', 'powder', 'sauce', 'paste', 'flake', 'seed', 'juice', 'stock', 'broth', 'cream', 'milk', 'butter', 'flour', 'sugar', 'water', 'cheese', 'leaf']);

function tokensOf(phrase: string): string[] {
  return normalizeName(phrase)
    .split(' ')
    .filter((t) => t && !NOISE.has(t));
}

interface Group {
  tokens: string[];
  head: string;
}

function groupsFor(name: string): Group[] {
  const parts = name.toLowerCase().split(/\band\b|\bor\b|[/,&]/);
  const out: Group[] = [];
  for (const p of parts) {
    const tokens = tokensOf(p);
    if (tokens.length) out.push({ tokens, head: tokens[tokens.length - 1] });
  }
  return out;
}

export interface StepIngredientMap {
  /** byStep[stepIndex] = indexes into `ingredients` used by that step */
  byStep: number[][];
  /** firstUse[ingredientIndex] = first step index mentioning it, or null (seasoning / finishing) */
  firstUse: (number | null)[];
}

export function linkIngredients(ingredients: { name: string }[], steps: { text: string }[]): StepIngredientMap {
  const groups = ingredients.map((i) => groupsFor(i.name));
  const headCount = new Map<string, number>();
  for (const gs of groups) for (const g of gs) headCount.set(g.head, (headCount.get(g.head) ?? 0) + 1);

  const byStep: number[][] = steps.map(() => []);
  const firstUse: (number | null)[] = ingredients.map(() => null);

  steps.forEach((step, si) => {
    const have = new Set(tokensOf(step.text));
    groups.forEach((gs, ii) => {
      const hit = gs.some((g) => {
        if (g.tokens.every((t) => have.has(t))) return true;
        const nonHead = g.tokens.slice(0, -1).filter((t) => t.length >= 4);
        if (nonHead.some((t) => have.has(t))) return true;
        if (have.has(g.head)) return !GENERIC_HEAD.has(g.head) || (headCount.get(g.head) ?? 0) === 1;
        return false;
      });
      if (hit) {
        byStep[si].push(ii);
        if (firstUse[ii] === null) firstUse[ii] = si;
      }
    });
  });
  return { byStep, firstUse };
}

/** Best ingredient for a free-text query ("salt", "the parmesan"); null when nothing overlaps. */
export function findIngredientIndex(query: string, ingredients: { name: string }[]): number | null {
  const qTokens = tokensOf(query);
  if (qTokens.length === 0) return null;
  const qFood = findFood(query)?.id;
  let best = -1;
  let bestScore = 0;
  ingredients.forEach((ing, i) => {
    let score = 0;
    for (const g of groupsFor(ing.name)) {
      const shared = g.tokens.filter((t) => qTokens.includes(t)).length;
      if (shared) score = Math.max(score, shared / g.tokens.length + (shared === qTokens.length ? 0.5 : 0));
    }
    if (qFood && qFood === findFood(ing.name)?.id) score = Math.max(score, 1.2);
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  });
  return best >= 0 && bestScore >= 0.5 ? best : null;
}
