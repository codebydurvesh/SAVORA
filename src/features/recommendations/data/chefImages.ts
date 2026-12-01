import { recipeImageUrl } from '@/lib/seed/recipe-image';

/**
 * Image pools for AI Chef recipes. Every entry is the local photo of one core seed recipe
 * (public/images/recipes/<title-slug>.jpg, see src/lib/seed/data/recipes.ts), so it is served from this app and the CSP
 * `img-src 'self'` covers it. A test asserts that each URL below is a seed recipe's image and that the file exists.
 */
export const CHEF_IMAGES = {
  pancakes: recipeImageUrl('Classic Pancakes'),
  avocadoToast: recipeImageUrl('Avocado Toast with Poached Egg'),
  caesar: recipeImageUrl('Grilled Chicken Caesar Salad'),
  stirFry: recipeImageUrl('Vegetable Stir Fry'),
  carbonara: recipeImageUrl('Spaghetti Carbonara'),
  greenCurry: recipeImageUrl('Thai Green Curry'),
  smoothieBowl: recipeImageUrl('Berry Smoothie Bowl'),
  risotto: recipeImageUrl('Mushroom Risotto'),
  greekSalad: recipeImageUrl('Greek Salad'),
  tacos: recipeImageUrl('Beef Tacos'),
  lavaCake: recipeImageUrl('Chocolate Lava Cake'),
  bananaBread: recipeImageUrl('Banana Bread'),
  tikka: recipeImageUrl('Chicken Tikka Masala'),
  buddha: recipeImageUrl('Veggie Buddha Bowl'),
  lassi: recipeImageUrl('Mango Lassi'),
  caprese: recipeImageUrl('Caprese Sandwich'),
  scampi: recipeImageUrl('Shrimp Scampi'),
  cauliflowerRice: recipeImageUrl('Keto Cauliflower Fried Rice'),
} as const;

export type ChefImageKey = keyof typeof CHEF_IMAGES;

/** First matching rule wins; the variant inside a pool is chosen by a hash of the title (deterministic). */
export const DISH_RULES: { re: RegExp; pool: ChefImageKey[] }[] = [
  { re: /\b(pasta|spaghetti|penne|macaroni|lasagna|linguine|noodles?)\b/, pool: ['carbonara', 'scampi'] },
  { re: /\b(fish|prawns?|shrimps?|seafood)\b/, pool: ['scampi'] },
  { re: /\b(curry|masala|gravy|dal|korma|sabzi|stew|kadhi|sambar|rasam|paneer)\b/, pool: ['tikka', 'greenCurry'] },
  { re: /\b(stir fry|stir|wok|fried rice|manchurian|saute|sauteed|bhurji)\b/, pool: ['stirFry', 'cauliflowerRice'] },
  { re: /\b(salad|slaw|raita|chaat|sprouts?)\b/, pool: ['greekSalad', 'caesar', 'buddha'] },
  { re: /\b(bowl|quinoa|grain|poke)\b/, pool: ['buddha', 'greekSalad'] },
  { re: /\b(rice|pulao|biryani|khichdi|risotto|pilaf)\b/, pool: ['risotto', 'cauliflowerRice'] },
  { re: /\b(tacos?|wraps?|burritos?|quesadillas?|rolls?)\b/, pool: ['tacos'] },
  { re: /\b(sandwich|toast|panini|bruschetta|sub)\b/, pool: ['caprese', 'avocadoToast'] },
  { re: /\b(pancakes?|crepes?|dosa|chilla|cheela|omelettes?|omelets?|eggs?|waffles?)\b/, pool: ['pancakes', 'avocadoToast'] },
  { re: /\b(cake|brownie|chocolate|pudding|halwa|kheer|dessert|ladoo|cookies?)\b/, pool: ['lavaCake', 'bananaBread'] },
  { re: /\b(smoothie|lassi|shake|juice|drink|chai|cooler|milkshake)\b/, pool: ['lassi', 'smoothieBowl'] },
  { re: /\b(soup|broth|shorba)\b/, pool: ['greenCurry', 'tikka'] },
];

export const CATEGORY_POOLS: Record<string, ChefImageKey[]> = {
  Breakfast: ['pancakes', 'avocadoToast'],
  Lunch: ['greekSalad', 'buddha'],
  Dinner: ['stirFry', 'tikka'],
  Snack: ['caprese', 'tacos'],
  Dessert: ['lavaCake', 'bananaBread'],
  Beverage: ['lassi', 'smoothieBowl'],
};

/** Last resort: the neutral local placeholder the UI uses for missing / broken images (SmartImage's FALLBACK_IMAGE). */
export const FALLBACK_CHEF_IMAGE = '/images/image-placeholder.svg';
