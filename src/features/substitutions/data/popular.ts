/**
 * Curated "popular swaps" with static food-science explanations. They work with AI down, and also act as the
 * explanation cache seed (resolution order in /explain: static -> stored -> AI -> rules).
 */
export interface PopularSeed {
  from: string;
  to: string;
  why: string;
}

export const POPULAR_SWAPS: PopularSeed[] = [
  { from: 'egg', to: 'flax-egg', why: 'Ground flax releases mucilage in water that gels like beaten egg white, so it binds batters. It cannot trap air, so expect a denser crumb.' },
  { from: 'buttermilk', to: 'milk-lemon', why: 'Acid curdles the milk proteins lightly, giving the tang and the acidity that activates baking soda for a tender, risen crumb.' },
  { from: 'baking-powder', to: 'baking-soda', why: 'Baking powder is baking soda plus a dry acid. Soda alone needs an acid partner (cream of tartar, yogurt, lemon) or the bake tastes soapy.' },
  { from: 'honey', to: 'maple-syrup', why: 'Both are invert-sugar syrups with similar sweetness and viscosity, so they hydrate and brown the same way. Maple is vegan and has a woodier aroma.' },
  { from: 'cream', to: 'coconut-cream', why: 'The fat in chilled coconut cream is solid enough to trap air when whipped, so it thickens sauces and whips almost like dairy cream.' },
  { from: 'sugar', to: 'jaggery', why: 'Unrefined cane sugar keeps molasses, which adds moisture and a caramel note and browns faster. Grate it so it dissolves evenly.' },
  { from: 'all-purpose-flour', to: 'whole-wheat-flour', why: 'Bran and germ absorb more water and cut gluten strands, so the crumb is denser and nuttier. A spoon of extra water per cup compensates.' },
  { from: 'paneer', to: 'tofu', why: 'Pressed extra-firm tofu has the same mild flavour and squeaky, sliceable curd structure as paneer, and it soaks up masalas.' },
  { from: 'cornstarch', to: 'arrowroot', why: 'Both are pure starches that gelatinise in hot liquid. Arrowroot gives a clearer gel but turns slimy in dairy and when boiled for long.' },
  { from: 'garlic', to: 'asafoetida', why: 'Hing carries sulphur compounds similar to garlic and onion, so a pinch bloomed in hot oil recreates the savoury allium base without any allium.' },
  { from: 'soy-sauce', to: 'tamari', why: 'Tamari is brewed with little or no wheat, so it keeps the same glutamate-rich umami and salt while being gluten-free (check the label).' },
  { from: 'butter', to: 'ghee', why: 'Ghee is butter with the water and milk solids removed, so it is almost pure fat: use about 20% less, and it handles higher heat without burning.' },
  { from: 'peanut-butter', to: 'sunflower-butter', why: 'Ground sunflower seeds give the same spreadable, fatty paste and roast flavour with no peanuts or tree nuts involved.' },
  { from: 'milk', to: 'oat-milk', why: 'Oat beta-glucan makes oat milk creamy and slightly sweet, so it behaves like milk in coffee, batters and porridge.' },
];
