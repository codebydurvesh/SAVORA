import type { FoodItem } from '@/lib/food/types';
import { STRIP_WORDS } from '../data/lineWords';
import type { EngineEnv, Requirement, SourceRef } from './types';
import { preferredUnit, round2, toBase } from './units';

/** Naive English singular (tomatoes -> tomato, berries -> berry, peas -> pea). */
export function singular(word: string): string {
  if (word.length <= 3) return word;
  if (word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (/(ches|shes|sses|xes|zes|oes)$/.test(word)) return word.slice(0, -2);
  if (word.endsWith('ss') || word.endsWith('us') || word.endsWith('is')) return word;
  if (word.endsWith('s')) return word.slice(0, -1);
  return word;
}

/** Lower-case, no parentheses / punctuation, no prep / size / filler words, singular tokens. */
export function canonicalName(name: string): string {
  const cleaned = String(name ?? '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z\s-]/g, ' ')
    .replace(/-/g, ' ');
  const tokens = cleaned
    .split(/\s+/)
    .filter(Boolean)
    .filter((t) => !STRIP_WORDS.has(t))
    .map(singular);
  return tokens.join(' ');
}

export function titleCase(s: string): string {
  return s.replace(/\b([a-z])([a-z]*)/g, (_m, a: string, b: string) => a.toUpperCase() + b);
}

/** Display name: the catalogue name when the food is known, else a cleaned-up Title Case of what was written. */
function displayName(food: FoodItem | null, written: string): string {
  if (food) return food.name;
  const cleaned = written.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  return titleCase((cleaned || written || 'Item').slice(0, 80));
}

/** "pancetta or bacon" -> the first alternative the food library recognises, else the first one. */
export function pickAlternative(name: string, env: EngineEnv): string {
  const parts = name.split(/\s+or\s+/i).map((s) => s.trim()).filter(Boolean);
  if (parts.length < 2) return name.trim();
  return parts.find((p) => env.findFood(p)) ?? parts[0];
}

/** "salt and pepper" -> ['salt', 'pepper'] only when every part is a known food; otherwise the original. */
export function splitCompound(name: string, env: EngineEnv): string[] {
  const parts = name.split(/\s+(?:and|&)\s+/i).map((s) => s.trim()).filter(Boolean);
  if (parts.length < 2 || parts.length > 3) return [name.trim()];
  return parts.every((p) => env.findFood(p)) ? parts : [name.trim()];
}

export interface LineInput {
  name: string;
  quantity: string;
  foodId?: string;
}

export interface NormalizedLine {
  reqs: Requirement[];
  /** the raw text could not be understood (no amount and not a "to taste" phrase) */
  unparsed: boolean;
}

const VAGUE_RE = /\b(to taste|as needed|as required|as desired|for (the )?(topping|garnish|garnishing|serving|dusting|drizzling|frying|decoration|sprinkling|greasing)|a little|a bit|some|adjust)\b/i;
const OPTIONAL_RE = /\boptional\b/i;

/**
 * One recipe ingredient line -> 0..3 requirements (a compound "salt and pepper" gives two).
 * `factor` = servings scale, `meta` = who asked for it.
 */
export function normalizeLine(line: LineInput, env: EngineEnv, factor: number, meta: { recipe?: string; title: string }): NormalizedLine {
  const rawName = String(line.name ?? '').trim();
  const quantity = String(line.quantity ?? '').trim();
  if (!rawName) return { reqs: [], unparsed: false };

  const optional = OPTIONAL_RE.test(rawName) || OPTIONAL_RE.test(quantity);
  const picked = pickAlternative(rawName.replace(/\(\s*optional\s*\)/gi, ' ').trim(), env);
  const names = splitCompound(picked, env);
  const rangeF = env.rangeFactor(quantity);
  const reqs: Requirement[] = [];
  let unparsed = false;

  for (const nm of names) {
    const p = env.parseRecipeIngredient(nm, quantity);
    if (!p.food && names.length === 1 && line.foodId) p.food = env.getFoodById(line.foodId);
    const food = p.food;
    const base = toBase(p, factor * rangeF);
    const vague = VAGUE_RE.test(`${quantity} ${rawName}`) || (!quantity && !!food);
    const unquantified = base == null;
    if (unquantified && !vague && quantity) unparsed = true;

    const unit = base?.unit ?? preferredUnit(food);
    const canon = canonicalName(p.name || nm) || canonicalName(nm) || nm.toLowerCase();
    const key = food ? (unit === preferredUnit(food) ? food.id : `${food.id}|${unit}`) : `${canon}|${unit}`;
    const src: SourceRef = { recipe: meta.recipe, title: meta.title, qty: base?.qty ?? 0 };
    reqs.push({
      key,
      name: displayName(food, p.name || nm),
      foodId: food?.id,
      unit,
      gross: base ? round2(base.qty) : 0,
      sources: [src],
      prep: p.preparation ? p.preparation.split(',').map((s) => s.trim()).filter(Boolean) : [],
      optional,
      unquantified,
      estimated: unquantified && !vague,
    });
  }
  return { reqs, unparsed };
}
