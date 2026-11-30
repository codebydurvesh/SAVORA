/**
 * "Did you forget?" rules. `when` looks at the cooking text of the planned dishes (titles + steps, lower-case);
 * `unless` is tested against everything the user already has (list items + pantry). A rule fires only when its
 * condition holds AND nothing matching `unless` is on the list or in the pantry.
 */
export interface RuleContext {
  dishText: string;
  titles: string[];
  haveText: string;
}

export interface SuggestionRule {
  id: string;
  name: string;
  reason: string;
  category: string;
  when: (c: RuleContext) => boolean;
  unless: RegExp;
}

const has = (re: RegExp) => (c: RuleContext) => re.test(c.dishText);
const anyDish = (c: RuleContext) => c.titles.length > 0;

export const SUGGESTION_RULES: SuggestionRule[] = [
  {
    id: 'oil',
    name: 'Cooking oil',
    reason: 'Your recipes fry or saute but no oil or ghee is on your list or in your pantry.',
    category: 'Oils & Condiments',
    when: has(/\b(fry|fried|frying|saute|sauteed|sauté|sear|tadka|tempering|temper)\b/),
    unless: /\b(oil|ghee)\b/,
  },
  {
    id: 'salt',
    name: 'Salt',
    reason: 'Almost every dish needs it, and it is not on your list.',
    category: 'Spices & Masalas',
    when: anyDish,
    unless: /\bsalt\b/,
  },
  { id: 'onion', name: 'Onions', reason: 'Curries, dals and sabzis usually start with onions.', category: 'Produce', when: has(/\b(curry|masala|dal|sabzi|gravy|tadka|biryani|pulao)\b/), unless: /\b(onion|pyaz)\b/ },
  { id: 'tomato', name: 'Tomatoes', reason: 'Gravies and dals usually need tomatoes.', category: 'Produce', when: has(/\b(curry|masala|dal|gravy|sabzi)\b/), unless: /\b(tomato|tamatar|puree)\b/ },
  { id: 'ginger-garlic', name: 'Ginger and garlic', reason: 'The base of most Indian gravies.', category: 'Produce', when: has(/\b(curry|masala|dal|gravy|sabzi|biryani)\b/), unless: /\b(ginger|garlic)\b/ },
  { id: 'turmeric', name: 'Turmeric powder', reason: 'Dals and sabzis rely on haldi.', category: 'Spices & Masalas', when: has(/\b(dal|sabzi|curry|khichdi)\b/), unless: /\b(turmeric|haldi)\b/ },
  { id: 'cumin', name: 'Cumin seeds', reason: 'Used for tempering in dal, rice and sabzi.', category: 'Spices & Masalas', when: has(/\b(dal|tadka|tempering|pulao|jeera)\b/), unless: /\b(cumin|jeera)\b/ },
  { id: 'baking-powder', name: 'Baking powder', reason: 'Baked goods and pancakes need a raising agent.', category: 'Grains & Pulses', when: has(/\b(bake|baked|oven|cake|muffin|pancake|cookie)\b/), unless: /\bbaking (powder|soda)\b/ },
  { id: 'parmesan', name: 'Parmesan cheese', reason: 'Pasta dishes are usually finished with grated cheese.', category: 'Dairy & Eggs', when: has(/\b(pasta|spaghetti|risotto|penne|carbonara)\b/), unless: /\b(parmesan|cheese)\b/ },
  { id: 'bread', name: 'Bread', reason: 'Egg and toast breakfasts need bread.', category: 'Bakery', when: has(/\b(toast|sandwich|egg breakfast)\b/), unless: /\b(bread|pav|bun)\b/ },
  { id: 'butter', name: 'Butter', reason: 'Toast, pancakes and sandwiches are better with butter.', category: 'Dairy & Eggs', when: has(/\b(toast|pancake|sandwich|bhurji)\b/), unless: /\b(butter|ghee)\b/ },
  { id: 'milk', name: 'Milk', reason: 'Tea, coffee, shakes and batters call for milk.', category: 'Dairy & Eggs', when: has(/\b(chai|tea|coffee|shake|smoothie|pancake|kheer|custard)\b/), unless: /\bmilk\b/ },
  { id: 'sugar', name: 'Sugar', reason: 'Tea, coffee and desserts need sweetening.', category: 'Grains & Pulses', when: has(/\b(chai|tea|coffee|kheer|halwa|dessert|cake)\b/), unless: /\b(sugar|jaggery|honey)\b/ },
  { id: 'rice', name: 'Rice', reason: 'Pulao, biryani and curries are served with rice.', category: 'Grains & Pulses', when: has(/\b(pulao|biryani|khichdi|fried rice)\b/), unless: /\brice\b/ },
  { id: 'whole-spices', name: 'Whole spices (cardamom, cloves, cinnamon)', reason: 'Pulao and biryani use whole spices for aroma.', category: 'Spices & Masalas', when: has(/\b(pulao|biryani)\b/), unless: /\b(cardamom|clove|cinnamon|garam masala)\b/ },
  { id: 'atta', name: 'Whole wheat flour (atta)', reason: 'Rotis and parathas need atta.', category: 'Grains & Pulses', when: has(/\b(roti|chapati|paratha|phulka|puri)\b/), unless: /\b(atta|flour)\b/ },
  { id: 'lime', name: 'Lemon or lime', reason: 'Tacos, salads and chaats are finished with citrus.', category: 'Produce', when: has(/\b(taco|salad|chaat|tortilla|wrap|guacamole)\b/), unless: /\b(lemon|lime)\b/ },
  { id: 'pepper', name: 'Black pepper', reason: 'Soups, eggs and pasta are seasoned with pepper.', category: 'Spices & Masalas', when: has(/\b(soup|omelette|egg|pasta|carbonara|salad)\b/), unless: /\bpepper\b/ },
  { id: 'kasuri-methi', name: 'Kasuri methi', reason: 'A pinch finishes paneer gravies.', category: 'Spices & Masalas', when: has(/\b(paneer|butter masala|palak paneer)\b/), unless: /\b(kasuri|fenugreek|methi)\b/ },
];
