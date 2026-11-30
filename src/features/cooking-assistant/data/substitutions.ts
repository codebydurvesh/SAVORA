import type { AllergenId } from '@/lib/food/types';

/**
 * Quick substitution table for the offline "Smart rules" answers (about 30 common swaps). The full, scored experience is the
 * substitutions feature (`/substitutions?ingredient=...`); this file exists so the assistant still answers when the AI is down.
 * Candidates are filtered against the user's allergens and diet at answer time.
 */
export interface SubOption {
  name: string;
  /** human readable, e.g. "1:1" or "3/4 cup per 1 cup" */
  ratio: string;
  notes?: string;
  allergens: AllergenId[];
  vegetarian: boolean;
  vegan: boolean;
}

export interface SubEntry {
  id: string;
  ingredient: string;
  aliases: string[];
  options: SubOption[];
}

const o = (
  name: string,
  ratio: string,
  notes?: string,
  allergens: AllergenId[] = [],
  vegetarian = true,
  vegan = true
): SubOption => ({ name, ratio, notes, allergens, vegetarian, vegan });

export const SUBSTITUTIONS: SubEntry[] = [
  { id: 'buttermilk', ingredient: 'buttermilk', aliases: ['butter milk', 'chaas'], options: [o('milk + lemon juice or vinegar', '1 cup milk + 1 tbsp acid', 'rest 5-10 minutes until it curdles slightly', ['milk'], true, false), o('thin plain yoghurt', '3/4 cup yoghurt + 1/4 cup water', undefined, ['milk'], true, false), o('soy milk + lemon juice', '1 cup + 1 tbsp', 'dairy-free', ['soy'])] },
  { id: 'egg', ingredient: 'egg', aliases: ['eggs'], options: [o('flax egg', '1 tbsp ground flax + 3 tbsp water per egg', 'binding in cakes, pancakes and cookies; rest 5 minutes'), o('mashed ripe banana', '1/4 cup per egg', 'adds sweetness and moisture'), o('unsweetened apple sauce', '1/4 cup per egg', 'for dense bakes'), o('plain yoghurt', '1/4 cup per egg', 'moist cakes', ['milk'], true, false)] },
  { id: 'baking-powder', ingredient: 'baking powder', aliases: [], options: [o('baking soda + cream of tartar', '1/4 tsp soda + 1/2 tsp cream of tartar per 1 tsp'), o('baking soda + lemon juice or yoghurt', '1/4 tsp soda + 1/2 tsp acid per 1 tsp', 'use at once; the rise is fast')] },
  { id: 'baking-soda', ingredient: 'baking soda', aliases: ['bicarbonate of soda', 'bicarb', 'soda bicarbonate'], options: [o('baking powder', '3 tsp powder per 1 tsp soda', 'may taste slightly metallic; drop other acids')] },
  { id: 'self-raising', ingredient: 'self-raising flour', aliases: ['self rising flour'], options: [o('plain flour + baking powder', '1 cup flour + 1 1/2 tsp baking powder + 1/4 tsp salt', undefined, ['gluten'])] },
  { id: 'cake-flour', ingredient: 'cake flour', aliases: [], options: [o('plain flour + cornflour', '1 cup minus 2 tbsp flour + 2 tbsp cornflour', 'sift twice', ['gluten'])] },
  { id: 'brown-sugar', ingredient: 'brown sugar', aliases: ['dark brown sugar'], options: [o('white sugar + molasses or jaggery', '1 cup sugar + 1 tbsp molasses'), o('jaggery powder', '1:1', 'earthy flavour; can be grainy')] },
  { id: 'sugar', ingredient: 'sugar', aliases: ['white sugar', 'caster sugar'], options: [o('jaggery powder', '3/4 cup per 1 cup', 'darker colour'), o('honey', '3/4 cup per 1 cup', 'reduce liquid slightly', [], true, false), o('maple syrup', '3/4 cup per 1 cup', 'reduce liquid slightly')] },
  { id: 'honey', ingredient: 'honey', aliases: [], options: [o('maple syrup', '1:1'), o('jaggery syrup', '1:1', 'melt jaggery with a little water')] },
  { id: 'milk', ingredient: 'milk', aliases: ['dairy milk', 'cow milk'], options: [o('oat milk', '1:1', 'creamy, neutral', ['gluten']), o('almond milk', '1:1', 'thinner', ['tree_nuts']), o('soy milk', '1:1', 'best protein match', ['soy']), o('coconut milk (diluted)', '1:1 with equal water', 'adds coconut flavour')] },
  { id: 'butter', ingredient: 'butter', aliases: [], options: [o('ghee', '3/4 cup per 1 cup', 'richer flavour', ['milk'], true, false), o('olive or neutral oil', '3/4 cup per 1 cup', 'for cakes and sauteing'), o('coconut oil', '1:1', 'solid at room temperature, works like butter')] },
  { id: 'ghee', ingredient: 'ghee', aliases: ['clarified butter'], options: [o('butter', '1:1', 'lower smoke point', ['milk'], true, false), o('neutral oil', '1:1', 'loses the nutty flavour')] },
  { id: 'cream', ingredient: 'heavy cream', aliases: ['cream', 'fresh cream', 'double cream'], options: [o('coconut cream', '1:1', 'dairy-free, adds coconut flavour'), o('milk + butter', '3/4 cup milk + 1/4 cup melted butter', 'not for whipping', ['milk'], true, false), o('blended soaked cashews', '1/2 cup cashews + 1/2 cup water', 'silky curries', ['tree_nuts'])] },
  { id: 'sour-cream', ingredient: 'sour cream', aliases: ['curd', 'dahi', 'yoghurt', 'yogurt'], options: [o('thick plain yoghurt', '1:1', undefined, ['milk'], true, false), o('hung curd', '1:1', 'strain through muslin for 1 hour', ['milk'], true, false), o('coconut yoghurt', '1:1', 'dairy-free')] },
  { id: 'lemon-juice', ingredient: 'lemon juice', aliases: ['lime juice', 'lemon'], options: [o('lime juice', '1:1'), o('white vinegar', '1/2 the amount', 'sharper'), o('amchur (dry mango powder)', '1 tsp per 1 tbsp juice', 'for dry sourness')] },
  { id: 'wine', ingredient: 'white wine', aliases: ['wine', 'cooking wine', 'dry white wine'], options: [o('vegetable stock + 1 tsp lemon juice', '1:1', 'adds acidity'), o('white grape juice + vinegar', '1 cup juice + 1 tbsp vinegar'), o('stock + splash of vinegar', '1:1')] },
  { id: 'paneer', ingredient: 'paneer', aliases: ['cottage cheese'], options: [o('firm tofu (pressed)', '1:1', 'vegan; marinate well', ['soy']), o('halloumi', '1:1', 'salty; reduce added salt', ['milk'], true, false)] },
  { id: 'cornflour', ingredient: 'cornflour', aliases: ['corn starch', 'cornstarch', 'corn flour'], options: [o('arrowroot', '1:1'), o('plain flour', '2 tbsp per 1 tbsp', 'cook 2 minutes to lose raw taste', ['gluten']), o('rice flour', '1:1')] },
  { id: 'fresh-herbs', ingredient: 'fresh herbs', aliases: ['fresh basil', 'fresh coriander', 'fresh cilantro', 'fresh thyme', 'fresh parsley', 'fresh oregano'], options: [o('dried herbs', '1 tsp dried per 1 tbsp fresh', 'add earlier in cooking')] },
  { id: 'garlic', ingredient: 'garlic', aliases: ['garlic cloves', 'fresh garlic'], options: [o('garlic powder', '1/4 tsp per clove'), o('asafoetida (hing)', 'a pinch per 2-3 cloves', 'vegetarian, jain friendly', ['gluten'])] },
  { id: 'onion', ingredient: 'onion', aliases: ['onions', 'shallots'], options: [o('shallots or spring onion whites', '1:1'), o('onion powder', '1 tbsp per medium onion'), o('leek (white part)', '1:1')] },
  { id: 'ginger', ingredient: 'ginger', aliases: ['fresh ginger'], options: [o('dry ginger powder (sonth)', '1/4 tsp per 1 tbsp fresh'), o('galangal', '1:1', 'sharper, more citrusy')] },
  { id: 'tomato-paste', ingredient: 'tomato paste', aliases: ['tomato puree'], options: [o('tomato ketchup', '1 1/2 tbsp per 1 tbsp', 'sweeter'), o('fresh tomatoes, cooked down', '3 tomatoes per 2 tbsp')] },
  { id: 'soy-sauce', ingredient: 'soy sauce', aliases: [], options: [o('tamari (gluten-free)', '1:1', undefined, ['soy']), o('coconut aminos', '1:1', 'sweeter, less salty'), o('salt + a splash of vinegar', '1/4 tsp salt per 1 tbsp', 'no umami')] },
  { id: 'fish-sauce', ingredient: 'fish sauce', aliases: [], options: [o('soy sauce + lime juice', '1:1', 'vegetarian', ['soy']), o('mushroom or vegetable stock + salt', '1:1', 'vegan umami')] },
  { id: 'parmesan', ingredient: 'parmesan', aliases: ['parmesan cheese', 'parmigiano'], options: [o('pecorino', '1:1', 'saltier', ['milk'], false, false), o('nutritional yeast', '1/2 the amount', 'vegan, nutty'), o('aged cheddar (grated)', '1:1', undefined, ['milk'], true, false)] },
  { id: 'breadcrumbs', ingredient: 'breadcrumbs', aliases: ['bread crumbs'], options: [o('crushed cornflakes', '1:1'), o('rolled oats, pulsed', '1:1', undefined, ['gluten']), o('semolina (sooji)', '1:1', 'for coating', ['gluten'])] },
  { id: 'coconut-milk', ingredient: 'coconut milk', aliases: [], options: [o('milk + a little cream', '1:1', 'not vegan', ['milk'], true, false), o('blended cashew cream', '1:1', undefined, ['tree_nuts']), o('oat milk + coconut oil', '1 cup + 1 tbsp', undefined, ['gluten'])] },
  { id: 'mayonnaise', ingredient: 'mayonnaise', aliases: ['mayo'], options: [o('thick plain yoghurt', '1:1', 'tangier', ['milk'], true, false), o('hummus', '1:1', 'for sandwiches', ['sesame']), o('mashed avocado', '1:1', 'for sandwiches and salads')] },
  { id: 'vanilla', ingredient: 'vanilla extract', aliases: ['vanilla essence', 'vanilla'], options: [o('a pinch of cardamom powder', '1/4 tsp per 1 tsp', 'Indian twist'), o('maple syrup', '1:1'), o('almond extract', '1/2 the amount', undefined, ['tree_nuts'])] },
  { id: 'chili', ingredient: 'red chilli', aliases: ['chili', 'chilli', 'green chilli', 'red chili flakes', 'chili flakes', 'cayenne'], options: [o('black pepper', '1/2 the amount', 'less heat, different flavour'), o('paprika + pinch of cayenne', '1:1'), o('bell pepper (no heat)', '1:1', 'for colour only')] },
];
