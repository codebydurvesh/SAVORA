/**
 * Deterministic "safer swap" suggestions (no AI, no network). The first rule whose key appears in the offending
 * ingredient text wins; otherwise a default per allergen / diet is used. Pure data + one lookup function.
 */
import type { AllergenId, DietId } from '@/lib/food/types';

interface Swap {
  swap: string;
  reason: string;
}

/** ingredient keyword -> swap (checked in order) */
const KEYWORD_SWAPS: [string, Swap][] = [
  ['ghee', { swap: 'Coconut oil or a neutral vegetable oil', reason: 'dairy-free fat with a similar cooking temperature' }],
  ['butter', { swap: 'Plant-based butter or olive oil', reason: 'removes dairy' }],
  ['paneer', { swap: 'Firm tofu or soya chunks (check soy) or mashed chickpeas', reason: 'similar protein and bite without dairy' }],
  ['cream', { swap: 'Coconut cream or blended soaked sunflower seeds', reason: 'creamy texture without dairy' }],
  ['yogurt', { swap: 'Coconut or soy yogurt', reason: 'plant-based yogurt' }],
  ['curd', { swap: 'Coconut or soy yogurt', reason: 'plant-based yogurt' }],
  ['milk', { swap: 'Oat, soy or coconut milk (check your other allergens)', reason: 'plant-based milk' }],
  ['cheese', { swap: 'Nutritional yeast or a plant-based cheese', reason: 'savoury, cheesy flavour without dairy' }],
  ['egg', { swap: 'Flax egg: 1 tbsp ground flaxseed + 3 tbsp water per egg', reason: 'binds baking and batters without egg' }],
  ['mayonnaise', { swap: 'Hung curd or an eggless mayo', reason: 'creamy spread without egg' }],
  ['maida', { swap: 'Rice flour, besan or a certified gluten-free flour blend', reason: 'wheat-free flour' }],
  ['flour', { swap: 'Rice flour, besan or a certified gluten-free flour blend', reason: 'wheat-free flour' }],
  ['atta', { swap: 'Jowar, bajra or ragi flour (check for cross-contact)', reason: 'wheat-free flour' }],
  ['soy sauce', { swap: 'Certified gluten-free tamari, or coconut aminos for a soy-free option', reason: 'regular soy sauce contains wheat and soy' }],
  ['fish sauce', { swap: 'Mushroom soy sauce or a splash of tamari + lime', reason: 'umami without fish' }],
  ['worcestershire', { swap: 'Tamari + a little tamarind paste', reason: 'contains anchovy' }],
  ['tahini', { swap: 'Sunflower seed butter', reason: 'sesame-free creamy paste' }],
  ['sesame', { swap: 'Sunflower or groundnut-free neutral oil', reason: 'sesame-free fat' }],
  ['peanut', { swap: 'Sunflower seed butter or roasted chickpeas', reason: 'peanut-free crunch and fat' }],
  ['honey', { swap: 'Maple syrup or date syrup', reason: 'not a bee product' }],
  ['wine', { swap: 'Grape juice with a splash of lemon or vinegar', reason: 'removes sulphites and alcohol' }],
  ['balsamic', { swap: 'Lemon juice or tamarind water', reason: 'removes sulphites' }],
  ['shrimp', { swap: 'Firm tofu or hearts of palm', reason: 'plant-based seafood texture' }],
  ['prawn', { swap: 'Firm tofu or hearts of palm', reason: 'plant-based seafood texture' }],
  ['chicken', { swap: 'Paneer, tofu, soya chunks or jackfruit', reason: 'vegetarian protein' }],
  ['pancetta', { swap: 'Smoked tofu or mushrooms (if allowed)', reason: 'smoky savoury note without meat' }],
  ['bacon', { swap: 'Smoked tofu or mushrooms (if allowed)', reason: 'smoky savoury note without meat' }],
  ['beef', { swap: 'Soya mince, lentils or walnut-free bean crumble', reason: 'vegetarian mince' }],
  ['potato', { swap: 'Raw banana or pumpkin', reason: 'above-ground alternative for Jain cooking' }],
  ['onion', { swap: 'A pinch of hing (asafoetida) + cabbage or tomato base', reason: 'Jain-friendly flavour base' }],
  ['garlic', { swap: 'A pinch of hing (asafoetida)', reason: 'Jain-friendly flavour' }],
];

const ALLERGEN_DEFAULT: Record<AllergenId, Swap> = {
  milk: { swap: 'Plant-based milk, coconut cream or vegan butter', reason: 'dairy-free substitutes' },
  eggs: { swap: 'Flax egg or mashed banana', reason: 'egg-free binders' },
  gluten: { swap: 'Rice flour, besan or a certified gluten-free blend', reason: 'wheat-free flours' },
  soy: { swap: 'Coconut aminos instead of soy sauce; chickpeas instead of tofu', reason: 'soy-free options' },
  peanuts: { swap: 'Sunflower seed butter', reason: 'peanut-free' },
  tree_nuts: { swap: 'Roasted sunflower or pumpkin seeds', reason: 'nut-free crunch' },
  sesame: { swap: 'Sunflower seed butter or a neutral oil', reason: 'sesame-free' },
  fish: { swap: 'Mushroom soy sauce or seaweed for umami', reason: 'fish-free umami' },
  crustaceans: { swap: 'Firm tofu or hearts of palm', reason: 'shellfish-free' },
  molluscs: { swap: 'Mushrooms (king oyster) or firm tofu', reason: 'shellfish-free' },
  celery: { swap: 'Fennel or a celery-free stock', reason: 'celery-free' },
  mustard: { swap: 'A little lemon juice and turmeric', reason: 'mustard-free tang' },
  sulphites: { swap: 'Fresh lemon juice or tamarind; skip the wine', reason: 'sulphite-free acidity' },
  lupin: { swap: 'Chickpea (besan) flour', reason: 'lupin-free' },
};

const DIET_DEFAULT: Partial<Record<DietId, Swap>> = {
  vegan: { swap: 'Swap dairy, egg and honey for plant-based versions', reason: 'vegan version' },
  vegetarian: { swap: 'Swap meat or fish for paneer, tofu, soya chunks or jackfruit', reason: 'vegetarian protein' },
  eggetarian: { swap: 'Swap meat or fish for paneer, tofu or eggs', reason: 'eggetarian protein' },
  pescatarian: { swap: 'Swap meat for fish, paneer or tofu', reason: 'pescatarian protein' },
  jain: { swap: 'Replace onion and garlic with hing and skip root vegetables', reason: 'Jain-friendly cooking' },
  gluten_free: { swap: 'Use rice flour, besan or tamari instead of wheat products', reason: 'gluten-free cooking' },
  dairy_free: { swap: 'Use coconut cream, plant milk and oil instead of dairy', reason: 'dairy-free cooking' },
  keto: { swap: 'Replace rice, flour and sugar with cauliflower rice, almond-free binders and a low-carb sweetener', reason: 'cuts net carbs' },
  low_carb: { swap: 'Replace part of the grains with vegetables', reason: 'cuts carbs' },
  high_protein: { swap: 'Add paneer, tofu, eggs, lentils or soya chunks', reason: 'adds protein' },
  paleo: { swap: 'Skip grains, legumes and dairy; use vegetables and ghee-free fats', reason: 'paleo cooking' },
};

function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z ]+/g, ' ');
}

/** Best swap for an offending ingredient (by keyword), falling back to the allergen / diet default. */
export function suggestSwap(ingredient: string, hint: { allergen?: AllergenId; diet?: DietId }): { swap: string; reason: string } | null {
  const text = ` ${norm(ingredient)} `;
  for (const [key, s] of KEYWORD_SWAPS) {
    if (text.includes(` ${key}`) || text.includes(`${key} `)) return s;
  }
  if (hint.allergen) return ALLERGEN_DEFAULT[hint.allergen];
  if (hint.diet) return DIET_DEFAULT[hint.diet] ?? null;
  return null;
}
