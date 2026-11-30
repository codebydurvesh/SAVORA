/**
 * Presentation + vocabulary data shared by the browser and the server: allergen icons and copy, diet definitions,
 * intolerance rules, cuisines and dislike suggestions. Client-safe: imports only constants and types.
 * Emoji are written as unicode escapes so the file stays plain ASCII.
 */
import { ALLERGEN_IDS, DIET_IDS } from '@/lib/food/types';
import type { AllergenId, DietId } from '@/lib/food/types';

export { ALLERGEN_IDS, DIET_IDS };

export interface AllergenMeta {
  label: string;
  /** emoji glyph (unicode escape) */
  icon: string;
  /** one-line "where it hides" hint */
  hides: string;
}

export const ALLERGEN_META: Record<AllergenId, AllergenMeta> = {
  gluten: { label: 'Gluten', icon: '\u{1F33E}', hides: 'maida, atta, sooji, semolina, seitan, soy sauce, beer, hing' },
  crustaceans: { label: 'Crustaceans', icon: '\u{1F990}', hides: 'prawn, crab, lobster, shrimp paste, some curry pastes' },
  eggs: { label: 'Eggs', icon: '\u{1F95A}', hides: 'mayonnaise, meringue, albumin, lysozyme (E1105), fresh pasta' },
  fish: { label: 'Fish', icon: '\u{1F41F}', hides: 'fish sauce, Worcestershire, Caesar dressing, dashi, isinglass' },
  peanuts: { label: 'Peanuts', icon: '\u{1F95C}', hides: 'groundnut oil, moongphali, satay, chikki' },
  soy: { label: 'Soy', icon: '\u{1FAD8}', hides: 'tofu, soya chunks, miso, lecithin (E322), soy sauce' },
  milk: { label: 'Milk', icon: '\u{1F95B}', hides: 'ghee, paneer, khoya, casein, whey, malai, butter' },
  tree_nuts: { label: 'Tree nuts', icon: '\u{1F330}', hides: 'marzipan, pesto, nougat, praline, badam, kaju, korma gravies' },
  celery: { label: 'Celery', icon: '\u{1F96C}', hides: 'stock cubes, vegetable broth, soup mixes, celery salt' },
  mustard: { label: 'Mustard', icon: '\u{1F33C}', hides: 'sarson, rai, curry powder, pickles (achar), dressings' },
  sesame: { label: 'Sesame', icon: '\u{1F96F}', hides: 'tahini, hummus, til, gingelly oil, halva' },
  sulphites: { label: 'Sulphites', icon: '\u{1F377}', hides: 'wine, balsamic, dried apricots, E220-E228' },
  lupin: { label: 'Lupin', icon: '\u{1F338}', hides: 'lupin flour in some pasta and bakery' },
  molluscs: { label: 'Molluscs', icon: '\u{1F41A}', hides: 'squid, mussels, oyster sauce, snails' },
};

export interface DietMeta {
  label: string;
  description: string;
  /** strict diets are rule-based (any violation fails); the others are macro / energy-ratio based */
  strict: boolean;
}

export const DIET_META: Record<DietId, DietMeta> = {
  vegetarian: { label: 'Vegetarian', description: 'No meat, fish or egg. Dairy and honey are fine (Indian definition).', strict: true },
  vegan: { label: 'Vegan', description: 'Nothing animal-derived: no meat, fish, egg, dairy or honey.', strict: true },
  eggetarian: { label: 'Eggetarian', description: 'Vegetarian plus eggs.', strict: true },
  pescatarian: { label: 'Pescatarian', description: 'No meat or poultry. Fish, eggs and dairy are fine.', strict: true },
  jain: { label: 'Jain', description: 'Vegetarian without root vegetables, onion, garlic, mushrooms, yeast, wine or honey.', strict: true },
  gluten_free: { label: 'Gluten-free', description: 'No wheat, barley, rye or hidden gluten.', strict: true },
  dairy_free: { label: 'Dairy-free', description: 'No milk, ghee, paneer, whey or casein (eggs are fine).', strict: true },
  paleo: { label: 'Paleo', description: 'No grains, legumes, dairy, refined sugar or soy.', strict: true },
  keto: { label: 'Keto', description: 'Net carbs at most 10% of calories.', strict: false },
  low_carb: { label: 'Low-carb', description: 'Net carbs at most 25% of calories.', strict: false },
  high_protein: { label: 'High-protein', description: 'Protein at least 25% of calories.', strict: false },
};

export const DIET_ORDER: DietId[] = ['vegetarian', 'eggetarian', 'vegan', 'pescatarian', 'jain', 'gluten_free', 'dairy_free', 'paleo', 'keto', 'low_carb', 'high_protein'];

export interface IntoleranceDef {
  id: string;
  label: string;
  hint: string;
  /** free-text spellings that map to this rule */
  aliases: string[];
  /** allergen findings (non-trace, confidence >= 0.4) that trigger it */
  allergens?: AllergenId[];
  /** ingredient phrases that trigger it */
  terms?: string[];
  /** true when additives flagged with this id (see additives.ts `intolerances`) trigger it */
  additive?: boolean;
}

export const INTOLERANCES: IntoleranceDef[] = [
  { id: 'lactose', label: 'Lactose', hint: 'milk, cream, paneer, curd', aliases: ['lactose', 'lactose intolerance', 'lactose intolerant', 'dairy intolerance'], allergens: ['milk'] },
  { id: 'gluten_sensitivity', label: 'Gluten sensitivity', hint: 'wheat, barley, rye', aliases: ['gluten', 'gluten sensitivity', 'gluten intolerance', 'celiac', 'coeliac'], allergens: ['gluten'] },
  { id: 'sulphite_sensitivity', label: 'Sulphite sensitivity', hint: 'wine, dried fruit', aliases: ['sulphite', 'sulphites', 'sulfite', 'sulfites'], allergens: ['sulphites'] },
  { id: 'msg', label: 'MSG', hint: 'Ajinomoto, yeast extract, E621', aliases: ['msg', 'monosodium glutamate', 'ajinomoto'], additive: true, terms: ['monosodium glutamate', 'ajinomoto', 'msg', 'yeast extract', 'hydrolysed vegetable protein', 'taste enhancer', 'flavour enhancer'] },
  { id: 'caffeine', label: 'Caffeine', hint: 'coffee, tea, cocoa', aliases: ['caffeine'], terms: ['coffee', 'espresso', 'tea', 'matcha', 'cocoa', 'chocolate', 'cola', 'guarana'] },
  { id: 'fructose', label: 'Fructose', hint: 'honey, apple, mango', aliases: ['fructose', 'fructose intolerance'], terms: ['honey', 'agave', 'high fructose corn syrup', 'apple', 'mango', 'pear', 'watermelon', 'date', 'fig', 'jaggery'] },
  { id: 'histamine', label: 'Histamine', hint: 'aged cheese, wine, vinegar', aliases: ['histamine', 'histamine intolerance'], terms: ['wine', 'vinegar', 'parmesan', 'cheddar', 'soy sauce', 'sauerkraut', 'pickle', 'fermented', 'spinach', 'tomato'] },
  { id: 'nightshades', label: 'Nightshades', hint: 'tomato, potato, brinjal, chilli', aliases: ['nightshade', 'nightshades'], terms: ['tomato', 'potato', 'eggplant', 'brinjal', 'baingan', 'bell pepper', 'capsicum', 'chilli', 'chili', 'paprika', 'cayenne'] },
  { id: 'alcohol', label: 'Alcohol', hint: 'wine, beer, spirits', aliases: ['alcohol'], terms: ['wine', 'beer', 'rum', 'vodka', 'whisky', 'brandy', 'cooking wine', 'liqueur'] },
];

export const CUISINES = ['North Indian', 'South Indian', 'Gujarati', 'Bengali', 'Punjabi', 'Maharashtrian', 'Indo-Chinese', 'Italian', 'Mediterranean', 'Mexican', 'Thai', 'Japanese', 'Continental', 'Middle Eastern'];

export const COMMON_DISLIKES = ['mushroom', 'bitter gourd', 'brinjal', 'okra', 'coriander', 'olives', 'cauliflower', 'cabbage', 'beetroot', 'paneer', 'tofu', 'fish', 'egg', 'onion', 'garlic', 'spicy food'];

export const HEALTH_GOALS = [
  { id: 'lose', label: 'Lose weight' },
  { id: 'maintain', label: 'Maintain' },
  { id: 'gain', label: 'Gain weight' },
  { id: 'muscle', label: 'Build muscle' },
] as const;

export const ACTIVITY_LEVELS = [
  { id: 'sedentary', label: 'Sedentary' },
  { id: 'light', label: 'Lightly active' },
  { id: 'moderate', label: 'Moderately active' },
  { id: 'active', label: 'Active' },
  { id: 'very_active', label: 'Very active' },
] as const;

export const COOKING_SKILLS = [
  { id: 'beginner', label: 'Beginner' },
  { id: 'intermediate', label: 'Intermediate' },
  { id: 'advanced', label: 'Advanced' },
] as const;

/** "lactose" -> "Lactose"; unknown free text is shown as typed. */
export function intoleranceLabel(value: string): string {
  const v = value.trim().toLowerCase();
  return INTOLERANCES.find((i) => i.id === v || i.aliases.includes(v))?.label ?? value;
}
