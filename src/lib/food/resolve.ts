/**
 * Shared ingredient resolution for the allergen and diet modules.
 *
 * Both accept `Array<string | ParsedIngredient>`. This helper turns either shape into one normalised record
 * (display name, searchable text, FoodItem, grams) and hosts the keyword rules used for foods that are NOT in
 * the catalogue ("egg noodles", "chicken sausage", "vegan mayonnaise"). Keyword rules ignore cross-contact text
 * ("may contain traces of nuts") and plant-based prefixes ("coconut milk", "peanut butter", "eggless mayo").
 *
 * Locked after FOUND: allergens.ts / diets.ts (owned by the dietary feature) import from here.
 */
import { findFood } from './lookup';
import { parseIngredientLine } from './parse';
import type { FoodItem, ParsedIngredient } from './types';

export interface ResolvedIngredient {
  /** Display name for violation / hit messages. */
  name: string;
  /** Lower-case text to run keyword rules on (cross-contact phrases removed). */
  text: string;
  food: FoodItem | null;
  grams: number | null;
  parsed: ParsedIngredient;
}

/** Drop "(may contain ...)", "traces of ...", "processed in a facility ..." - cross-contact is not an ingredient. */
export function stripCrossContact(text: string): string {
  return text
    .replace(/\((?:[^)]*\b(?:may contain|traces? of|processed in|manufactured in|made in a facility)\b[^)]*)\)/gi, ' ')
    .replace(/\b(?:may contain|traces? of|processed in|manufactured in|made in a facility)\b.*$/i, ' ');
}

export function resolveIngredient(input: string | ParsedIngredient): ResolvedIngredient | null {
  if (input == null) return null;
  let parsed: ParsedIngredient;
  if (typeof input === 'string') {
    if (!input.trim()) return null;
    parsed = parseIngredientLine(input);
  } else if (typeof input === 'object') {
    parsed = input;
  } else {
    return null;
  }
  const name = String(parsed.name || parsed.raw || '').trim();
  const food = parsed.food ?? (name ? findFood(name) : null);
  const text = stripCrossContact(`${parsed.name ?? ''} ${parsed.raw ?? ''}`).toLowerCase();
  return {
    name: name || String(parsed.raw ?? ''),
    text,
    food,
    grams: typeof parsed.grams === 'number' ? parsed.grams : null,
    parsed,
  };
}

/** "eggless mayo", "dairy-free butter", "gluten free bread", "vegan cheese": explicit free-from claims override the catalogue. */
export interface FreeFromClaims {
  vegan: boolean;
  eggs: boolean;
  milk: boolean;
  gluten: boolean;
}
export function freeFromClaims(text: string): FreeFromClaims {
  const vegan = /\b(vegan|plant[- ]based)\b/i.test(text);
  return {
    vegan,
    eggs: vegan || /\b(eggless|egg[- ]?free)\b/i.test(text),
    milk: vegan || /\b(dairy[- ]?free|milk[- ]?free|lactose[- ]?free)\b/i.test(text),
    gluten: /\bgluten[- ]?free\b/i.test(text),
  };
}

// Words that turn "milk" / "butter" / "cream" / "yogurt" / "mayo" into a plant-based product.
const PLANT = '(?:coconut|almond|soy|soya|oat|rice|cashew|hazelnut|hemp|peanut|cocoa|shea|nut|apple|sunflower|vegan|plant|dairy[- ]free|eggless|egg[- ]free|vegetable|veg)';
const NOT_PLANT = `(?<!\\b${PLANT}\\s)`;

export interface KeywordFlags {
  meat?: string;
  seafood?: string;
  egg?: string;
  dairy?: string;
  honey?: string;
}

const MEAT_RE = new RegExp(
  `${NOT_PLANT}\\b(chicken|mutton|lamb|beef|pork|bacon|ham|sausages?|salami|turkey|duck|goat|keema|steak|prosciutto|pepperoni|gelatin|gelatine|lard|suet|veal|venison|liver|meat|meatballs?|brisket)\\b`,
  'i'
);
const SEAFOOD_RE = /\b(fish|salmon|tuna|cod|prawns?|shrimps?|crabs?|lobster|squid|oysters?|mussels?|clams?|anchov(?:y|ies)|sardines?|mackerel|calamari|scallops?|worcestershire|hilsa|rohu|pomfret|jhinga)\b/i;
const EGG_RE = new RegExp(`${NOT_PLANT}\\b(eggs?|egg yolks?|egg whites?|mayonnaise|mayo|meringue|aioli|albumin)\\b`, 'i');
const DAIRY_RE = new RegExp(
  `${NOT_PLANT}\\b(milk|cheese|butter(?!\\s+(?:beans?|lettuce|fruit|nut|squash))|ghee|cream(?!\\s+of\\s+tartar)|curd|dahi|yogh?urt|paneer|whey|casein|lactose|khoya|mawa|buttermilk|malai|kulfi|rabri)\\b`,
  'i'
);
const HONEY_RE = /\b(honey|shahad|beeswax)\b/i;

/** Which animal-derived ingredient classes does this text mention? Returns the matched word per class. */
export function animalKeywordFlags(text: string): KeywordFlags {
  const t = stripCrossContact(text);
  const out: KeywordFlags = {};
  let m: RegExpMatchArray | null;
  if ((m = t.match(MEAT_RE))) out.meat = m[1].toLowerCase();
  if ((m = t.match(SEAFOOD_RE))) out.seafood = m[1].toLowerCase();
  if ((m = t.match(EGG_RE))) out.egg = m[1].toLowerCase();
  if ((m = t.match(DAIRY_RE))) out.dairy = m[1].toLowerCase();
  if ((m = t.match(HONEY_RE))) out.honey = m[1].toLowerCase();
  return out;
}

/**
 * Keyword flags for a resolved ingredient. Catalogue spice mixes ("chicken masala", "fish masala") are trusted
 * as spices and never flagged by name, so a masala powder is not mistaken for meat.
 */
export function keywordFlagsFor(r: ResolvedIngredient): KeywordFlags {
  if (r.food && r.food.category === 'spice_herb') return {};
  return animalKeywordFlags(r.text);
}

export const ROOT_VEG_RE = /\b(onions?|garlic|potato(?:es)?|carrots?|radish(?:es)?|beetroots?|ginger|turnips?|yams?|shallots?|scallions?|leeks?|spring onions?|green onions?|mooli|aloo|pyaz|lehsun|adrak|gajar)\b/i;
