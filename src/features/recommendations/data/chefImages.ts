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
  // Photos of the planner-pool dishes whose picture was checked to show exactly that dish. They are only chosen when the
  // AI dish's TITLE names the dish (SPECIFIC_RULES below), so "Paneer Spinach Curry" gets a paneer photo, not a chicken one.
  paneerButter: recipeImageUrl('Paneer Butter Masala Bowl'),
  saagPaneer: recipeImageUrl('Saag Paneer Bowl'),
  paneerBhurji: recipeImageUrl('Paneer Bhurji with Roti'),
  paneerTikka: recipeImageUrl('Paneer Tikka Bites'),
  dalTadka: recipeImageUrl('Dal Tadka with Jeera Rice'),
  khichdi: recipeImageUrl('Mixed Vegetable Khichdi'),
  chilla: recipeImageUrl('Moong Dal Chilla'),
  poha: recipeImageUrl('Vegetable Poha'),
  rajma: recipeImageUrl('Rajma Chawal'),
  chole: recipeImageUrl('Chole with Roti'),
  chickenCurry: recipeImageUrl('Chicken Curry with Rice'),
  fishCurry: recipeImageUrl('Kerala Fish Curry'),
  masalaOmelette: recipeImageUrl('Masala Omelette'),
  eggBhurji: recipeImageUrl('Egg Bhurji'),
  curdRice: recipeImageUrl('Curd Rice'),
  lemonRice: recipeImageUrl('Lemon Rice'),
  pulao: recipeImageUrl('Vegetable Pulao'),
  raita: recipeImageUrl('Cucumber Raita'),
  tomatoSoup: recipeImageUrl('Tomato Soup'),
  alooParatha: recipeImageUrl('Aloo Paratha with Curd'),
  dhokla: recipeImageUrl('Khaman Dhokla'),
  makhana: recipeImageUrl('Roasted Makhana'),
  nuts: recipeImageUrl('Roasted Almonds and Walnuts'),
} as const;

export type ChefImageKey = keyof typeof CHEF_IMAGES;

/**
 * Dish-specific rules, tried against the TITLE only and before DISH_RULES. A title that names a dish we have a verified
 * photo of gets that photo; everything else falls through to the broad keyword pools below.
 */
export const SPECIFIC_RULES: { re: RegExp; pool: ChefImageKey[] }[] = [
  { re: /\b(palak|saag|spinach)\b.*\bpaneer\b|\bpaneer\b.*\b(palak|saag|spinach)\b/, pool: ['saagPaneer'] },
  { re: /\bpaneer (tikka|skewers?)\b/, pool: ['paneerTikka'] },
  { re: /\bpaneer (bhurji|scramble)\b/, pool: ['paneerBhurji'] },
  { re: /\b(paneer|matar paneer|butter masala)\b/, pool: ['paneerButter'] },
  { re: /\bchicken (curry|masala|gravy)\b/, pool: ['chickenCurry'] },
  { re: /\b(fish|prawn|shrimp) (curry|masala)\b/, pool: ['fishCurry'] },
  { re: /\b(rajma|kidney bean)\b/, pool: ['rajma'] },
  { re: /\b(chole|chana masala|chickpea curry)\b/, pool: ['chole'] },
  { re: /\bkhichdi\b/, pool: ['khichdi'] },
  { re: /\b(chilla|cheela)\b/, pool: ['chilla'] },
  { re: /\b(dal|dhal|lentil)\b/, pool: ['dalTadka'] },
  { re: /\bpoha\b/, pool: ['poha'] },
  { re: /\bcurd rice\b/, pool: ['curdRice'] },
  { re: /\blemon rice\b/, pool: ['lemonRice'] },
  { re: /\b(pulao|pulav)\b/, pool: ['pulao'] },
  { re: /\braita\b/, pool: ['raita'] },
  { re: /\btomato soup\b/, pool: ['tomatoSoup'] },
  { re: /\bparatha\b/, pool: ['alooParatha'] },
  { re: /\bdhokla\b/, pool: ['dhokla'] },
  { re: /\bmakhana\b/, pool: ['makhana'] },
  { re: /\b(almonds?|walnuts?)\b/, pool: ['nuts'] },
  { re: /\begg bhurji\b/, pool: ['eggBhurji'] },
  { re: /\bomelet(te)?\b/, pool: ['masalaOmelette'] },
];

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
