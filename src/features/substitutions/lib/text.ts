/**
 * Text helpers: ingredient-name normalisation, alternatives splitting, label sanitising.
 * Pure and isomorphic.
 */
import { normalizeName } from '@/lib/food';

/** Words (already singular) that never change WHICH ingredient something is. */
export const NOISE = new Set([
  'fresh', 'freshly', 'large', 'small', 'medium', 'big', 'ripe', 'raw', 'organic', 'chopped', 'diced', 'minced', 'sliced',
  'grated', 'shredded', 'crushed', 'melted', 'softened', 'peeled', 'cubed', 'finely', 'roughly', 'thinly', 'coarsely', 'frozen',
  'thawed', 'seedless', 'skinless', 'boneless', 'lean', 'whole', 'mixed', 'optional', 'extra', 'unsalted', 'salted', 'plain',
  'unsweetened', 'sweetened', 'dried', 'ground', 'toasted', 'roasted', 'full', 'fat', 'low', 'skimmed', 'skim', 'toned', 'light',
  'heavy', 'pure', 'good', 'quality', 'homemade', 'drained', 'cooked', 'boiled', 'packed', 'heaped', 'level', 'a', 'of', 'the',
  'cup', 'tbsp', 'tsp', 'gram', 'kg', 'handful', 'bunch', 'piece', 'slice', 'sprig', 'to', 'taste', 'for', 'topping', 'garnish',
]);

/** Single-word head nouns too vague to identify an ingredient on their own ("cocoa butter" is not butter). */
export const GENERIC_HEAD = new Set([
  'butter', 'milk', 'cream', 'oil', 'sauce', 'paste', 'powder', 'flour', 'seed', 'juice', 'syrup', 'sugar', 'pepper', 'cheese',
  'bread', 'nut', 'broth', 'stock', 'vinegar', 'salt', 'leaf', 'spice', 'mix', 'dressing', 'flake', 'extract', 'water', 'root',
  'bean', 'rice', 'wine',
]);

export function tokens(phrase: string): string[] {
  return phrase ? phrase.split(' ').filter(Boolean) : [];
}

/** Normalised phrase key (lower-case, no punctuation, singular words). */
export function keyOf(text: string): string {
  return normalizeName(text);
}

/** Normalised key with noise words removed. */
export function strippedKey(norm: string): string {
  return tokens(norm)
    .filter((t) => !NOISE.has(t) && !/^\d/.test(t))
    .join(' ');
}

/** Split "X or Y" / "X and Y" / "X / Y" into parts. `kind` says how they were joined. */
export function splitAlternatives(raw: string): { parts: string[]; kind: 'or' | 'and' | 'none' } {
  const clean = raw.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  const orParts = clean.split(/\s+or\s+|\s*\/\s*/i).map((s) => s.trim()).filter(Boolean);
  if (orParts.length > 1) return { parts: orParts, kind: 'or' };
  const andParts = clean.split(/\s+and\s+|\s*&\s*|\s*\+\s*|\s*,\s*/i).map((s) => s.trim()).filter(Boolean);
  if (andParts.length > 1) return { parts: andParts, kind: 'and' };
  return { parts: [clean], kind: 'none' };
}

export function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** User / AI supplied ingredient text: letters, digits, spaces and a few separators only. */
export const INGREDIENT_TEXT_RE = /^[\p{L}\p{M}\p{N}\s\-'’,.()/&%]+$/u;

/** Strips markup / control characters from AI or user text so it is safe to store and show. */
export function sanitizeLabel(input: unknown, max = 60): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/<[^>]*>/g, ' ')
    .replace(/[<>{}$`\\]/g, ' ')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    .trim()
    .slice(0, max);
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

export function capitalize(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}
