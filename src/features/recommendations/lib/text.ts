/** Tiny text helpers shared by feature extraction, pantry matching and the parsers. */
import { findFood, normalizeName } from '@/lib/food';
import { NOISE_WORDS, STOPWORDS } from '../data/lexicon';

/** Normalised (lower-case, singular) content words of a phrase, without stopwords. */
export function tokenize(text: string): string[] {
  return normalizeName(text)
    .split(' ')
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

/** Tokens of an ingredient name without preparation / size words: "2 large ripe bananas" -> ['banana']. */
export function ingredientTokens(name: string): string[] {
  return tokenize(name).filter((t) => !NOISE_WORDS.has(t) && !/^\d+$/.test(t));
}

/** Normalised ingredient phrase ("Chopped Tomatoes (ripe)" -> "tomato") used for matching. */
export function ingredientNorm(name: string): string {
  return ingredientTokens(name).join(' ');
}

/** Stable key of an ingredient: its catalogue id when known, else the normalised phrase. */
export function ingredientKey(name: string, foodId?: string): string {
  if (foodId) return `food:${foodId}`;
  const id = findFood(name)?.id;
  return id ? `food:${id}` : `ing:${ingredientNorm(name)}`;
}

/** "a b c" contains the whole-word phrase "b c". */
export function containsPhrase(haystack: string, phrase: string): boolean {
  if (!phrase) return false;
  return ` ${haystack} `.includes(` ${phrase} `);
}

export function slug(s: string): string {
  return normalizeName(s).replace(/\s+/g, '-');
}

export function titleCase(s: string): string {
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Deterministic 32-bit string hash (FNV-1a). */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Strip control characters, angle brackets, URLs and markdown links, collapse whitespace and cap the length. */
export function sanitizeText(input: unknown, max = 200): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+|www\.\S+/gi, ' ')
    .replace(/[\u0000-\u001f\u007f<>`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}
