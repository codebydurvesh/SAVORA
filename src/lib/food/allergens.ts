/**
 * Allergen detection (EU-14 list).
 *
 * Two evidence sources per ingredient, merged and de-duplicated:
 *  1. CATALOGUE  - the matched FoodItem's curated `allergens` (reliable: "paneer" -> milk, "soy sauce" ->
 *                  soy + gluten, "tahini" -> sesame).
 *  2. KEYWORDS   - word-boundary regexes on the ingredient text, for foods the catalogue does not know
 *                  ("egg noodles" -> eggs + gluten, "worcestershire" -> fish). Plant-based prefixes are
 *                  honoured: "coconut milk", "almond milk", "peanut butter", "cocoa butter", "eggless mayo"
 *                  do NOT trigger milk/eggs; "rice flour", "besan", "corn flour" do NOT trigger gluten.
 * "May contain traces of ..." cross-contact phrases are ignored - only real ingredients count.
 * Spice mixes in the catalogue ("fish masala") are trusted as spices and not keyword-scanned.
 *
 * Returns the allergen ids in canonical order plus the `hits` that explain each one (shown in the UI as
 * "Contains milk: paneer").
 */
import { ALLERGEN_IDS } from './types';
import type { AllergenId, ParsedIngredient } from './types';
import { freeFromClaims, resolveIngredient } from './resolve';

export const ALLERGEN_LABELS: Record<AllergenId, string> = {
  gluten: 'Gluten (wheat, barley, rye)',
  crustaceans: 'Crustaceans',
  eggs: 'Eggs',
  fish: 'Fish',
  peanuts: 'Peanuts',
  soy: 'Soy',
  milk: 'Milk / dairy',
  tree_nuts: 'Tree nuts',
  celery: 'Celery',
  mustard: 'Mustard',
  sesame: 'Sesame',
  sulphites: 'Sulphites',
  lupin: 'Lupin',
  molluscs: 'Molluscs',
};

const PLANT = '(?:coconut|almond|soy|soya|oat|rice|cashew|hazelnut|hemp|peanut|cocoa|shea|nut|apple|sunflower|vegan|plant|dairy[- ]free|eggless|egg[- ]free)';
const NP = `(?<!\\b${PLANT}\\s)`;
const NON_WHEAT_FLOUR = '(?:rice|chickpea|gram|corn|almond|coconut|tapioca|potato|buckwheat|millet|sorghum|jowar|bajra|ragi|soy|besan|lentil|cassava|arrowroot|amaranth|quinoa|singhara|kuttu|makki)';
const NON_WHEAT_NOODLE = '(?:rice|glass|mung|konjac|bean thread|shirataki|corn|maize)';

const RULES: { allergen: AllergenId; re: RegExp }[] = [
  {
    allergen: 'milk',
    re: new RegExp(
      `${NP}\\b(milk|paneer|cheese|curd|dahi|yogh?urt|ghee|cream(?!\\s+of\\s+tartar)|butter(?!\\s+(?:beans?|lettuce|fruit|nut|squash))|buttermilk|whey|casein|lactose|khoya|mawa|kheer|lassi|custard|malai|rabri|kulfi)\\b`,
      'i'
    ),
  },
  { allergen: 'eggs', re: new RegExp(`${NP}\\b(eggs?|egg yolks?|egg whites?|mayonnaise|mayo|meringue|aioli|albumin|anda|ande)\\b`, 'i') },
  {
    allergen: 'gluten',
    re: new RegExp(
      `(?<!\\b${NON_WHEAT_FLOUR}\\s)(?<!\\b${NON_WHEAT_NOODLE}\\s)(?<!\\bcorn\\s)(?<!\\bgluten[- ]free\\s)\\b(wheat|flour|atta|maida|bread|pasta|spaghetti|macaroni|noodles?|semolina|suji|sooji|rava|couscous|barley|rye|seitan|croutons?|breadcrumbs?|panko|biscuits?|crackers?|pizza|naan|roti|chapati|paratha|pita|tortillas?|buns?|malt|beer|bulgur|farro|spelt|upma|puri|poori|bhatura|kulcha|dalia|daliya|vermicelli|seviyan|lasagn?e|soy sauce)\\b`,
      'i'
    ),
  },
  { allergen: 'soy', re: /\b(soy|soya|soybeans?|tofu|tempeh|edamame|miso|tamari|shoyu|natto|tvp|nutrela|meal maker)\b/i },
  { allergen: 'peanuts', re: /\b(peanuts?|groundnuts?|moongphali|mungfali|monkey nuts?|arachis)\b/i },
  {
    allergen: 'tree_nuts',
    re: /\b(almonds?|badam|cashews?|kaju|walnuts?|akhrot|pistachios?|pista|hazelnuts?|pecans?|macadamias?|brazil nuts?|pine nuts?|chestnuts?|marzipan|praline|nutella|mixed nuts)\b/i,
  },
  { allergen: 'sesame', re: /\b(sesame|tahini|gingelly|hummus|halva|til seeds?|til ladoo|safed til|kala til)\b/i },
  { allergen: 'mustard', re: /\b(mustard|sarson|kasundi|dijon|rai dana)\b/i },
  {
    allergen: 'fish',
    re: /\b(fish|salmon|tuna|cod|anchov(?:y|ies)|sardines?|mackerel|bangda|rohu|katla|hilsa|ilish|pomfret|tilapia|basa|trout|haddock|herring|worcestershire|surmai|bombil|nam pla)\b/i,
  },
  { allergen: 'crustaceans', re: /\b(shrimps?|prawns?|crabs?|lobsters?|crayfish|crawfish|langoustines?|jhinga|kekda|krill|belacan)\b/i },
  { allergen: 'molluscs', re: /\b(squid|calamari|octopus|mussels?|clams?|oysters?|scallops?|cuttlefish|escargot|abalone)\b/i },
  { allergen: 'celery', re: /\b(celery|celeriac)\b/i },
  { allergen: 'sulphites', re: /\b(wine|sulph?ites?|balsamic|sherry|marsala|dried apricots?)\b/i },
  { allergen: 'lupin', re: /\blupin(?:e|s)?\b/i },
];

export function detectAllergens(ings: Array<string | ParsedIngredient>): {
  allergens: AllergenId[];
  hits: { allergen: AllergenId; ingredient: string; reason: string }[];
} {
  const found = new Set<AllergenId>();
  const hits: { allergen: AllergenId; ingredient: string; reason: string }[] = [];
  const seen = new Set<string>();
  const push = (allergen: AllergenId, ingredient: string, reason: string) => {
    found.add(allergen);
    const key = `${allergen}|${ingredient.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    hits.push({ allergen, ingredient, reason });
  };

  for (const item of Array.isArray(ings) ? ings : []) {
    let r;
    try {
      r = resolveIngredient(item);
    } catch {
      r = null;
    }
    if (!r) continue;

    // Explicit free-from claims ("eggless mayo", "gluten free bread", "vegan butter") override everything else.
    const claims = freeFromClaims(r.text);
    const claimed = (a: AllergenId) => (a === 'eggs' && claims.eggs) || (a === 'milk' && claims.milk) || (a === 'gluten' && claims.gluten);

    if (r.food) {
      for (const a of r.food.allergens) {
        if (!claimed(a)) push(a, r.name, `${r.food.name} contains ${ALLERGEN_LABELS[a].toLowerCase()}`);
      }
    }
    // Catalogue spices/mixes are trusted; everything else is keyword-scanned as well.
    if (r.food?.category !== 'spice_herb') {
      for (const rule of RULES) {
        if (claimed(rule.allergen)) continue;
        const m = r.text.match(rule.re);
        if (m) push(rule.allergen, r.name, `"${m[1].toLowerCase()}" indicates ${ALLERGEN_LABELS[rule.allergen].toLowerCase()}`);
      }
    }
  }

  const allergens = ALLERGEN_IDS.filter((a) => found.has(a));
  hits.sort((x, y) => ALLERGEN_IDS.indexOf(x.allergen) - ALLERGEN_IDS.indexOf(y.allergen));
  return { allergens, hits };
}
