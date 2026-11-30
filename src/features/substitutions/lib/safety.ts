/**
 * Fail-closed safety layer. A substitute is UNSAFE if ANY source says so:
 *   1. the node's own tags (allergens + diet flags)            - authoritative for graph nodes
 *   2. the resolved catalogue FoodItem (structural flags)      - `foodOf(node)` from @/lib/food
 *   3. name-based `detectAllergens([name])` / `checkDiet([name], diet)` from @/lib/food (try/catch), except where a
 *      reviewed exemption exists in SAFETY_EXEMPT (name heuristics that are known false positives)
 * AI-proposed substitutes have no tags: they use the AI-declared flags (union) + checks 2 and 3. An AI node that is not in
 * the catalogue is flagged `unverified`: with allergen / intolerance constraints it is EXCLUDED (fail-closed); with a
 * diet-only restriction it is shown with a "double-check the label" caution.
 *
 * Keto / low-carb / paleo have no node tag; they use the catalogue food's own macros / category (food unknown = not
 * excluded). high_protein is a ranking bias, not a filter.
 */
import { ALLERGEN_IDS, checkDiet, detectAllergens, type AllergenId, type DietId, type FoodItem } from '@/lib/food';
import type { NodeSpec } from '../types';
import { foodOf, resolveIngredient } from './graph';
import { keyOf, tokens } from './text';

export interface Constraints {
  allergens: Set<AllergenId>;
  diets: DietId[];
  intolerances: string[];
  dislikedIds: Set<string>;
  dislikedWords: string[];
}

export const NO_CONSTRAINTS: Constraints = {
  allergens: new Set(),
  diets: [],
  intolerances: [],
  dislikedIds: new Set(),
  dislikedWords: [],
};

export interface ConstraintParts {
  allergens?: readonly AllergenId[];
  diets?: ReadonlyArray<DietId | 'none' | undefined | null>;
  intolerances?: readonly string[];
  disliked?: readonly string[];
}

/** Merge several constraint sources (profile, query overrides, goal) into one. */
export function buildConstraints(...parts: ConstraintParts[]): Constraints {
  const c: Constraints = { allergens: new Set(), diets: [], intolerances: [], dislikedIds: new Set(), dislikedWords: [] };
  for (const p of parts) {
    for (const a of p.allergens ?? []) if ((ALLERGEN_IDS as readonly string[]).includes(a)) c.allergens.add(a);
    for (const d of p.diets ?? []) if (d && d !== 'none' && !c.diets.includes(d)) c.diets.push(d);
    for (const i of p.intolerances ?? []) {
      const k = i.trim().toLowerCase();
      if (k && !c.intolerances.includes(k)) c.intolerances.push(k);
    }
    for (const w of p.disliked ?? []) {
      const word = keyOf(w);
      if (!word) continue;
      if (!c.dislikedWords.includes(word)) c.dislikedWords.push(word);
      for (const n of resolveIngredient(w).nodes) c.dislikedIds.add(n.id);
    }
  }
  return c;
}

export function hasActiveConstraints(c: Constraints): boolean {
  return c.allergens.size > 0 || c.diets.length > 0 || c.intolerances.length > 0;
}

/** Reviewed name-heuristic false positives: nodeId -> allergen / diet ids whose name-check is ignored. */
const PLANT_DIETS = ['vegan', 'vegetarian', 'eggetarian', 'pescatarian', 'jain'];
export const SAFETY_EXEMPT: Record<string, readonly string[]> = {
  'flax-egg': ['eggs', ...PLANT_DIETS],
  'chia-egg': ['eggs', ...PLANT_DIETS],
  'plant-mince': PLANT_DIETS, // "mince" reads as meat
  'cashew-cream': ['milk', 'vegan', 'dairy_free'], // "cream" reads as dairy
  'coconut-yogurt': ['vegan'], // "yogurt" reads as dairy
  'sunflower-butter': ['vegan', 'dairy_free', 'milk'], // "butter" reads as dairy
  'ragi-flour': ['gluten', 'gluten_free'], // finger millet is gluten-free
  'corn-tortilla': ['gluten', 'gluten_free'], // resolves to the wheat tortilla in the catalogue
  tamari: ['gluten', 'gluten_free'], // usually wheat-free; the label caution is shown instead
};

/** Jain also avoids these (fungi, fermentation, root-derived starch); honey is flagged separately. */
const JAIN_AVOID = new Set(['mushroom', 'yeast', 'nutritional-yeast', 'white-wine', 'red-wine', 'potato-starch']);

const ALLERGEN_SHORT: Record<AllergenId, string> = {
  gluten: 'gluten',
  crustaceans: 'crustaceans',
  eggs: 'egg',
  fish: 'fish',
  peanuts: 'peanuts',
  soy: 'soy',
  milk: 'milk',
  tree_nuts: 'tree nuts',
  celery: 'celery',
  mustard: 'mustard',
  sesame: 'sesame',
  sulphites: 'sulphites',
  lupin: 'lupin',
  molluscs: 'molluscs',
};
export const allergenLabel = (a: AllergenId): string => ALLERGEN_SHORT[a] ?? a;

const DIET_LABEL: Record<string, string> = {
  vegan: 'vegan',
  vegetarian: 'vegetarian',
  eggetarian: 'eggetarian',
  pescatarian: 'pescatarian',
  jain: 'Jain',
  dairy_free: 'dairy-free',
  gluten_free: 'gluten-free',
  keto: 'keto',
  low_carb: 'low-carb',
  paleo: 'paleo',
  high_protein: 'high-protein',
};

const has = (n: NodeSpec, f: NodeSpec['flags'][number]) => n.flags.includes(f);

/** Diets a node complies with, derived from its tags (shown as badges). */
export function dietsOfNode(node: NodeSpec): DietId[] {
  const out: DietId[] = [];
  if (node.declared) {
    if (node.declared.vegan) out.push('vegan', 'vegetarian', 'eggetarian', 'pescatarian');
    else if (node.declared.vegetarian) out.push('vegetarian', 'eggetarian', 'pescatarian');
    if (node.declared.dairyFree) out.push('dairy_free');
    if (node.declared.glutenFree) out.push('gluten_free');
    return [...new Set(out)];
  }
  const animalish = has(node, 'animal') || has(node, 'honey');
  if (!animalish) out.push('vegan');
  if (!has(node, 'meat') && !has(node, 'seafood') && !has(node, 'egg')) out.push('vegetarian');
  if (!has(node, 'meat') && !has(node, 'seafood')) out.push('eggetarian');
  if (!has(node, 'meat')) out.push('pescatarian');
  if (!tagDietViolation(node, 'jain')) out.push('jain');
  if (!has(node, 'dairy') && !node.allergens.includes('milk')) out.push('dairy_free');
  if (!node.allergens.includes('gluten')) out.push('gluten_free');
  return out;
}

/** Why the node breaks `diet`, from tags only (null = fine). */
export function tagDietViolation(node: NodeSpec, diet: DietId): string | null {
  if (node.declared) {
    const d = node.declared;
    if (diet === 'vegan' && !d.vegan) return 'not confirmed vegan';
    if ((diet === 'vegetarian' || diet === 'eggetarian' || diet === 'pescatarian' || diet === 'jain') && !d.vegetarian && !d.vegan) {
      return 'not confirmed vegetarian';
    }
    if (diet === 'dairy_free' && !d.dairyFree) return 'may contain dairy';
    if (diet === 'gluten_free' && !d.glutenFree) return 'may contain gluten';
    return null;
  }
  switch (diet) {
    case 'vegan':
      return has(node, 'animal') || has(node, 'honey') ? 'animal-derived' : null;
    case 'vegetarian':
      return has(node, 'meat') || has(node, 'seafood') || has(node, 'egg') ? 'contains meat, fish or egg' : null;
    case 'eggetarian':
      return has(node, 'meat') || has(node, 'seafood') ? 'contains meat or fish' : null;
    case 'pescatarian':
      return has(node, 'meat') ? 'contains meat' : null;
    case 'jain':
      return has(node, 'meat') || has(node, 'seafood') || has(node, 'egg')
        ? 'contains meat, fish or egg'
        : has(node, 'root')
          ? 'root vegetable'
          : has(node, 'honey') || JAIN_AVOID.has(node.id)
            ? 'not part of a Jain diet'
            : null;
    case 'dairy_free':
      return has(node, 'dairy') || node.allergens.includes('milk') ? 'contains dairy' : null;
    case 'gluten_free':
      return node.allergens.includes('gluten') ? 'contains gluten' : null;
    default:
      return null;
  }
}

function foodDietViolation(food: FoodItem, diet: DietId): string | null {
  switch (diet) {
    case 'vegan':
      return food.isAnimal ? 'animal-derived' : null;
    case 'vegetarian':
      return food.isMeat || food.isSeafood || food.isEgg ? 'contains meat, fish or egg' : null;
    case 'eggetarian':
      return food.isMeat || food.isSeafood ? 'contains meat or fish' : null;
    case 'pescatarian':
      return food.isMeat ? 'contains meat' : null;
    case 'jain':
      return food.isMeat || food.isSeafood || food.isEgg ? 'contains meat, fish or egg' : food.isRootVegetable ? 'root vegetable' : null;
    case 'dairy_free':
      return food.isDairy ? 'contains dairy' : null;
    case 'gluten_free':
      return food.containsGluten ? 'contains gluten' : null;
    case 'keto': {
      const net = food.per100g.carbs - food.per100g.fiber;
      return net > 15 ? 'too many carbs' : null;
    }
    case 'low_carb': {
      const net = food.per100g.carbs - food.per100g.fiber;
      return net > 30 ? 'too many carbs' : null;
    }
    case 'paleo':
      return food.category === 'grain' || food.category === 'legume' || food.category === 'dairy' || food.category === 'bakery' || food.containsGluten
        ? 'not paleo'
        : null;
    default:
      return null;
  }
}

const TAG_DIETS = new Set<DietId>(['vegan', 'vegetarian', 'eggetarian', 'pescatarian', 'jain', 'dairy_free', 'gluten_free']);

function intoleranceAllergen(i: string): AllergenId | 'lactose' | null {
  if (/lactose|dairy|milk/.test(i)) return 'lactose';
  if (/gluten|wheat|coeliac|celiac/.test(i)) return 'gluten';
  if (/\begg/.test(i)) return 'eggs';
  if (/soy/.test(i)) return 'soy';
  if (/peanut/.test(i)) return 'peanuts';
  if (/\bnut|almond|cashew/.test(i)) return 'tree_nuts';
  if (/sesame/.test(i)) return 'sesame';
  if (/mustard/.test(i)) return 'mustard';
  return null;
}

export interface SafetyDeps {
  food?: (node: NodeSpec) => FoodItem | null;
  /** run the name-based @/lib/food checks (default true) */
  nameChecks?: boolean;
}

export interface SafetyResult {
  safe: boolean;
  reasons: string[];
  cautions: string[];
  unverified: boolean;
}

function safeNameAllergens(name: string): AllergenId[] {
  try {
    return detectAllergens([name]).allergens;
  } catch {
    return [];
  }
}

function safeNameDiet(name: string, diet: DietId): boolean {
  try {
    return checkDiet([name], diet).compliant;
  } catch {
    return true;
  }
}

/** Evaluate one candidate against the constraints. Pure given `deps`. */
export function evaluateSafety(node: NodeSpec, c: Constraints, deps: SafetyDeps = {}): SafetyResult {
  const reasons: string[] = [];
  const cautions: string[] = [];
  const foodFn = deps.food ?? foodOf;
  const food = node.flags.includes('composite') && node.foodHint === undefined ? null : foodFn(node);
  const nameChecks = deps.nameChecks !== false;
  const exempt = new Set(SAFETY_EXEMPT[node.id] ?? []);
  const unverified = node.source === 'ai' && !food;

  // allergens
  let nameAllergens: AllergenId[] | null = null;
  for (const a of c.allergens) {
    let hit = node.allergens.includes(a) || (food?.allergens.includes(a) ?? false);
    if (!hit && node.declared) {
      const d = node.declared;
      if (a === 'milk' && !d.dairyFree) hit = true;
      if (a === 'gluten' && !d.glutenFree) hit = true;
      if ((a === 'tree_nuts' || a === 'peanuts') && !d.nutFree) hit = true;
    }
    if (!hit && nameChecks && !exempt.has(a)) {
      nameAllergens ??= safeNameAllergens(node.name);
      hit = nameAllergens.includes(a);
    }
    if (hit) reasons.push(`Contains ${allergenLabel(a)} (your allergen)`);
    else if (node.caution && node.caution.allergen === a) cautions.push(node.caution.text);
  }

  // diets
  for (const diet of c.diets) {
    let why: string | null = TAG_DIETS.has(diet) ? tagDietViolation(node, diet) : null;
    if (!why && food) why = foodDietViolation(food, diet);
    if (!why && nameChecks && TAG_DIETS.has(diet) && !exempt.has(diet) && !safeNameDiet(node.name, diet)) why = 'flagged by the diet check';
    if (why) reasons.push(`Not ${DIET_LABEL[diet] ?? diet}: ${why}`);
    else if (diet === 'gluten_free' && node.caution?.allergen === 'gluten') cautions.push(node.caution.text);
  }

  // intolerances
  for (const raw of c.intolerances) {
    const kind = intoleranceAllergen(raw);
    if (!kind) continue;
    if (kind === 'lactose') {
      if ((has(node, 'dairy') || node.allergens.includes('milk')) && !has(node, 'lowLactose') && !(node.declared?.dairyFree ?? false)) {
        reasons.push('Contains lactose (your intolerance)');
      }
    } else if (node.allergens.includes(kind) || (food?.allergens.includes(kind) ?? false)) {
      reasons.push(`Contains ${allergenLabel(kind)} (your intolerance)`);
    }
  }

  // dislikes
  if (c.dislikedIds.has(node.id)) reasons.push(`You dislike ${node.name.toLowerCase()}`);
  else if (c.dislikedWords.length > 0) {
    const nameKey = keyOf(node.name);
    const nameTokens = new Set(tokens(nameKey));
    for (const w of c.dislikedWords) {
      if (nameKey === w || (!w.includes(' ') && nameTokens.has(w))) {
        reasons.push(`You dislike ${w}`);
        break;
      }
    }
  }

  // AI node that is not in the catalogue: only the AI-declared flags and the name checks speak for it. Fail closed for
  // allergens and intolerances (excluded, and listed under "hidden"); with a diet-only restriction it is shown with a caution.
  if (unverified && (c.allergens.size > 0 || c.intolerances.length > 0)) {
    reasons.push('Could not verify this ingredient against your allergies / intolerances');
  } else if (unverified && c.diets.length > 0) {
    cautions.push('AI-suggested and not in our food database - double-check the label against your diet.');
  }

  return { safe: reasons.length === 0, reasons, cautions: [...new Set(cautions)], unverified };
}
