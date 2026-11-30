/** Word lists used by feature extraction (cuisine inference, flavor traits), pantry matching and the Chef prompt. */
import type { FlavorTrait } from '../types';

/** English filler that carries no taste information. */
export const STOPWORDS = new Set([
  'a', 'an', 'and', 'or', 'of', 'the', 'with', 'for', 'in', 'to', 'on', 'at', 'by', 'from', 'as', 'is', 'it', 'no', 'not',
  'taste', 'garnish', 'topping', 'serving', 'needed', 'optional', 'style', 'homemade', 'easy', 'quick', 'classic', 'simple',
]);

/** Words that describe preparation / size, not WHICH ingredient it is. */
export const NOISE_WORDS = new Set([
  'fresh', 'freshly', 'large', 'small', 'medium', 'big', 'ripe', 'raw', 'chopped', 'diced', 'minced', 'sliced', 'grated',
  'shredded', 'crushed', 'melted', 'softened', 'peeled', 'cubed', 'finely', 'frozen', 'boneless', 'skinless', 'whole',
  'mixed', 'plain', 'dried', 'ground', 'powdered', 'cooked', 'canned', 'can', 'cup', 'tbsp', 'tsp', 'piece', 'slice',
  'clove', 'bunch', 'pinch', 'extra', 'virgin', 'warm', 'cold', 'hot', 'unsalted', 'salted', 'light', 'dark', 'thick',
]);

/** Pantry staples that are assumed to be at home (ignored by the pantry matcher). Applied to normalised names. */
export const STAPLE_RE =
  /^(salt|pepper|black pepper|salt and pepper|water|ice|ice cube|(olive |vegetable |cooking |sunflower |canola |refined )?oil)( to taste)?$/;

/** Tags added by other features / the system; they must not influence taste vectors. */
export const SYSTEM_TAG_RE = /^(vk:|based-on:)|^(variant|planner-pool|ai-generated|rule-generated)$/i;

/** Cuisine -> indicative keywords (matched against normalised title + ingredient names). Weight 1 per hit, 2 for the first entry. */
export const CUISINES: Record<string, string[]> = {
  Indian: ['masala', 'tikka', 'paneer', 'garam', 'dal', 'lassi', 'naan', 'ghee', 'cardamom', 'turmeric', 'curry', 'biryani', 'chaat', 'tandoori', 'raita', 'jeera', 'chapati', 'roti', 'sabzi', 'pulao', 'khichdi', 'idli', 'dosa', 'samosa', 'poha', 'upma', 'paratha', 'aloo', 'bhurji'],
  Italian: ['pasta', 'spaghetti', 'linguine', 'penne', 'risotto', 'arborio', 'parmesan', 'mozzarella', 'basil', 'ciabatta', 'carbonara', 'pancetta', 'balsamic', 'caprese', 'scampi', 'pesto', 'lasagna', 'pizza', 'focaccia', 'gnocchi'],
  Thai: ['thai', 'lemongrass', 'fish sauce', 'curry paste', 'coconut milk', 'galangal', 'pad'],
  Mexican: ['taco', 'salsa', 'tortilla', 'burrito', 'quesadilla', 'guacamole', 'jalapeno', 'enchilada', 'nacho', 'fajita'],
  Mediterranean: ['feta', 'olive', 'greek', 'hummus', 'tahini', 'oregano', 'chickpea', 'falafel', 'couscous', 'tzatziki', 'quinoa', 'kale'],
  Asian: ['soy sauce', 'sesame oil', 'wok', 'stir', 'ginger', 'noodle', 'tofu', 'fried rice', 'teriyaki', 'miso', 'sushi', 'ramen', 'bok choy', 'bamboo'],
  American: ['pancake', 'maple', 'caesar', 'banana bread', 'smoothie', 'granola', 'burger', 'bbq', 'mac', 'sandwich', 'toast', 'syrup', 'waffle', 'brownie'],
  French: ['croissant', 'baguette', 'brie', 'ratatouille', 'creme', 'souffle', 'quiche', 'crepe', 'lava'],
};
export const CUISINE_NAMES = Object.keys(CUISINES);

type TraitWords = Record<FlavorTrait, string[]>;
/** Flavor trait -> stems / words (matched on normalised, singularised text). Multi-word entries are phrases. */
export const FLAVOR_WORDS: TraitWords = {
  spicy: ['chili', 'chilli', 'chile', 'jalapeno', 'cayenne', 'masala', 'curry', 'tikka', 'pepper flake', 'red pepper', 'sriracha', 'harissa', 'garam', 'spicy', 'hot sauce', 'schezwan', 'peri peri', 'vindaloo', 'chaat', 'tandoori', 'green chili', 'curry paste'],
  sweet: ['sugar', 'honey', 'jaggery', 'maple', 'syrup', 'chocolate', 'cocoa', 'banana', 'mango', 'berry', 'vanilla', 'caramel', 'sweet', 'cake', 'cookie', 'date', 'condensed milk', 'jam', 'dessert', 'granola', 'pancake'],
  tangy: ['lemon', 'lime', 'tamarind', 'vinegar', 'tomato', 'yogurt', 'curd', 'amchur', 'pickle', 'tangy', 'sour', 'balsamic', 'kokum', 'orange', 'salsa', 'feta'],
  creamy: ['cream', 'coconut milk', 'butter', 'cheese', 'paneer', 'yogurt', 'mozzarella', 'parmesan', 'creamy', 'ghee', 'milk', 'mayonnaise', 'avocado', 'tahini', 'ricotta'],
  savory: ['soy sauce', 'garlic', 'onion', 'mushroom', 'parmesan', 'savory', 'umami', 'broth', 'bacon', 'pancetta', 'miso', 'cheese', 'fish sauce', 'stock', 'herb'],
  smoky: ['smoked', 'grill', 'grilled', 'charred', 'bbq', 'tandoori', 'tikka', 'smoky', 'paprika', 'roast', 'roasted', 'bacon', 'chipotle'],
  fresh: ['salad', 'cucumber', 'lettuce', 'romaine', 'mint', 'coriander', 'cilantro', 'basil', 'fresh', 'refreshing', 'crisp', 'lemon', 'lime', 'sprout', 'smoothie', 'lassi', 'kale', 'parsley', 'spinach'],
  hearty: ['rice', 'pasta', 'spaghetti', 'linguine', 'potato', 'bread', 'lentil', 'dal', 'chickpea', 'bean', 'stew', 'hearty', 'comfort', 'risotto', 'curry', 'noodle', 'bake', 'quinoa', 'pulao', 'khichdi', 'sweet potato', 'flour'],
  crispy: ['fry', 'fried', 'crispy', 'crunchy', 'crouton', 'toast', 'tempura', 'pakora', 'crisp', 'golden', 'breadcrumb', 'granola', 'taco shell', 'toasted'],
};

/** Words that make a dish a cold / chilled one. */
export const COLD_RE = /\b(smoothie|lassi|salad|ice|iced|cold|chilled|shake|raita|sandwich|slaw|cooler|juice)\b/;

/** Allergen id -> plain words the AI Chef prompt gets as "banned" hints (validation uses detectAllergens, not this). */
export const ALLERGEN_WORDS: Record<string, string> = {
  gluten: 'wheat, flour, bread, pasta, semolina, barley, rye',
  crustaceans: 'shrimp, prawn, crab, lobster',
  eggs: 'egg, mayonnaise',
  fish: 'fish, anchovy, fish sauce, worcestershire',
  peanuts: 'peanut, groundnut, peanut butter, peanut oil',
  soy: 'soy, soya, tofu, soy sauce, edamame, miso',
  milk: 'milk, butter, ghee, cream, cheese, paneer, yogurt, curd',
  tree_nuts: 'almond, cashew, walnut, pistachio, hazelnut, pecan',
  celery: 'celery',
  mustard: 'mustard, mustard seeds',
  sesame: 'sesame, tahini',
  sulphites: 'wine, balsamic vinegar',
  lupin: 'lupin',
  molluscs: 'squid, mussels, oysters, clams',
};
