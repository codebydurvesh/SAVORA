import type { CookRecipe } from '@/features/cooking-assistant/types';

const steps = (...texts: string[]) => texts.map((text, i) => ({ number: i + 1, text }));

/** Classic Pancakes (seed recipe wording). */
export const PANCAKES: CookRecipe = {
  id: '64b000000000000000000001',
  title: 'Classic Pancakes',
  description: 'Fluffy pancakes',
  servings: 4,
  prepTime: 10,
  cookTime: 20,
  difficulty: 'Easy',
  allergens: ['gluten', 'eggs', 'milk'],
  dietTags: ['vegetarian'],
  ingredients: [
    { name: 'All-purpose flour', quantity: '2 cups' },
    { name: 'Milk', quantity: '1.5 cups' },
    { name: 'Eggs', quantity: '2 large' },
    { name: 'Sugar', quantity: '3 tbsp' },
    { name: 'Baking powder', quantity: '2 tsp' },
    { name: 'Butter', quantity: '4 tbsp melted' },
  ],
  steps: steps(
    'Mix flour, sugar, baking powder, and salt in a large bowl.',
    'In another bowl, whisk together milk, eggs, and melted butter.',
    'Pour wet ingredients into dry ingredients and mix until just combined.',
    'Heat a non-stick pan over medium heat and pour 1/4 cup batter per pancake.',
    'Cook until bubbles form on surface, then flip and cook until golden.'
  ),
};

/** Mushroom Risotto (seed recipe wording). */
export const RISOTTO: CookRecipe = {
  id: '64b000000000000000000002',
  title: 'Mushroom Risotto',
  description: 'Creamy risotto',
  servings: 4,
  prepTime: 15,
  cookTime: 30,
  difficulty: 'Medium',
  allergens: ['milk', 'sulphites'],
  dietTags: ['vegetarian'],
  ingredients: [
    { name: 'Arborio rice', quantity: '300g' },
    { name: 'Mushrooms', quantity: '250g sliced' },
    { name: 'White wine', quantity: '1/2 cup' },
    { name: 'Vegetable broth', quantity: '4 cups warm' },
    { name: 'Parmesan cheese', quantity: '1/2 cup grated' },
    { name: 'Butter', quantity: '4 tbsp' },
    { name: 'Shallots', quantity: '2 minced' },
  ],
  steps: steps(
    'Sauté mushrooms in butter until golden, set aside.',
    'Cook shallots in butter until soft, add rice and toast for 2 minutes.',
    'Add wine and stir until absorbed.',
    'Add warm broth one ladle at a time, stirring constantly.',
    'Fold in mushrooms and parmesan when rice is creamy and al dente.'
  ),
};

/** Thai Green Curry + Banana Bread step wordings used by the timer tests. */
export const SEED_STEP_TEXTS = {
  curryPaste: 'Heat a splash of coconut milk in a wok and fry curry paste for 1 minute.',
  simmer: 'Add bamboo shoots, fish sauce, and sugar. Simmer for 10 minutes.',
  stir: 'Add garlic and ginger, stir for 30 seconds.',
  rest: 'Let chicken rest for 5 minutes, then slice.',
  bake: 'Pour into pan and bake for 60-65 minutes until a toothpick comes out clean.',
  preheat: 'Preheat oven to 350°F (175°C). Grease a 9x5 inch loaf pan.',
};
