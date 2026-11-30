/**
 * Extra diet knowledge that the food library's keyword rules do not cover. Pure data.
 * Tags are consumed by `src/lib/food/diets.ts` through the same phrase trie as the allergen dictionary.
 */
export type DietTag =
  | 'meat' // breaks vegetarian / eggetarian / pescatarian / vegan / jain
  | 'animal' // animal-derived but not meat or dairy (carmine, shellac): breaks vegan / vegetarian / jain
  | 'honey' // breaks vegan / jain
  | 'rennet' // warning only: traditionally made with animal rennet
  | 'root' // root vegetable / allium (jain)
  | 'fungus' // mushrooms / yeast / alcohol (jain)
  | 'safe'; // explicit exception (consumes the phrase)

export interface DietGroup {
  tag: DietTag;
  why: string;
  terms: string[];
}

const split = (s: string) => s.split(',').map((t) => t.trim()).filter(Boolean);
const d = (tag: DietTag, why: string, terms: string): DietGroup => ({ tag, why, terms: split(terms) });

export const DIET_LEXICON: DietGroup[] = [
  d(
    'meat',
    'is meat or a meat product',
    'chicken, mutton, lamb, beef, pork, bacon, ham, sausage, salami, chorizo, nduja, pepperoni, turkey, duck, goat, keema, mince, minced meat, steak, prosciutto, pancetta, veal, venison, liver, meatball, brisket, kebab, lard, tallow, suet, dripping, gelatin, gelatine, bone broth, bone marrow, meat stock, meat extract, chicken stock, beef stock, chicken broth, beef broth, beef bouillon, chicken bouillon, pork rind, gosht, murgh'
  ),
  d('animal', 'is animal-derived', 'carmine, cochineal, shellac, isinglass, bone char, royal jelly, propolis, lanolin, collagen, cod liver oil'),
  d('honey', 'is honey (a bee product)', 'honey, shahad, madhu, beeswax, royal jelly, propolis'),
  d('rennet', 'is traditionally made with animal rennet', 'parmesan, parmigiano, parmigiano reggiano, pecorino, grana padano, gruyere, emmental, rennet'),
  d(
    'root',
    'is a root vegetable or allium (not eaten in Jain diets)',
    'onion, red onion, white onion, spring onion, green onion, scallion, shallot, leek, garlic, garlic paste, garlic powder, onion powder, ginger garlic paste, ginger, ginger paste, fresh ginger, potato, sweet potato, yam, colocasia, arbi, taro, carrot, radish, mooli, beetroot, beet, turnip, aloo, pyaz, lehsun, adrak, gajar, shakarkand, jimikand'
  ),
  d('safe', 'is an allowed dry spice form', 'ginger powder, dry ginger, dried ginger, ground ginger, sonth, saunth'),
  d('fungus', 'is a fungus or fermented alcohol (avoided in Jain diets)', 'mushroom, yeast, wine, white wine, red wine, beer, rum, vodka, whisky, brandy, cooking wine'),
];
