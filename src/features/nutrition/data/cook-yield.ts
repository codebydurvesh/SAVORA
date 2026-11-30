import type { FoodItem } from '@/lib/food';

/**
 * Water uptake of dry ingredients (cooked weight / dry weight). Used ONLY for the weight of the finished dish
 * (Nutri-Score per 100 g, serving size) - nutrient totals always come from the raw ingredients.
 */
const ABSORBERS: { re: RegExp; yieldFactor: number }[] = [
  { re: /\b(rice|basmati|poha|quinoa|couscous|pasta|spaghetti|penne|macaroni|noodles?|vermicelli|seviyan|fusilli|linguine)\b/i, yieldFactor: 2.3 },
  { re: /\b(dal|dhal|lentils?|toor|tur|moong|masoor|urad|chana|chickpeas?|rajma|kidney beans?|black beans?|beans?|peas)\b/i, yieldFactor: 2.4 },
  { re: /\b(oats|oatmeal|dalia|daliya)\b/i, yieldFactor: 2.0 },
];

/** Names that mean "already hydrated / not an absorber". */
const NOT_DRY = /\b(cooked|boiled|steamed|canned|tinned|sprouts?|sprouted|flour|atta|besan|puffed|flakes|paste|sauce|milk|noodle soup|bread|green peas|snow peas|sugar snap)\b/i;

/** Cooked / dry weight factor for an ingredient (1 = no water uptake). */
export function cookYield(name: string, food: FoodItem | null): number {
  if (food && food.id.endsWith('_cooked')) return 1;
  const label = `${name} ${food?.name ?? ''}`;
  if (NOT_DRY.test(label)) return 1;
  if (food && food.category !== 'grain' && food.category !== 'legume') return 1;
  for (const a of ABSORBERS) if (a.re.test(label)) return a.yieldFactor;
  return 1;
}

/** Listed liquids whose weight already covers part of the absorbed water. */
export function isListedWater(name: string, food: FoodItem | null): boolean {
  if (food?.id === 'water') return true;
  return /\b(water|stock|broth|rasam)\b/i.test(name) && (food?.per100g.calories ?? 0) <= 15;
}

/** Fruit / vegetable / legume / nut share in Nutri-Score excludes starchy tubers. */
export const TUBER_RE = /\b(potato|potatoes|aloo|aalu|sweet potato|shakarkand|cassava|tapioca|yam|suran|arbi|colocasia)\b/i;
export const FVL_OIL_RE = /\b(olive oil|rapeseed oil|canola oil|walnut oil)\b/i;
