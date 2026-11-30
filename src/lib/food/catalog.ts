/**
 * Food catalogue - ~220 common Indian + global ingredients with per-100 g nutrition, INR prices, shelf life,
 * storage tips, aisles, CO2e and allergen / diet flags.
 *
 * ## Data sources & conventions
 *  - Nutrition: USDA FoodData Central (SR Legacy) and IFCT 2017 (Indian Food Composition Tables) for
 *    Indian staples (atta, dals, millets, paneer ...). Values are per 100 g of the food as it is normally
 *    measured in a recipe: RAW / dry unless the name says "cooked" (rice, quinoa, pasta, chickpeas, kidney
 *    beans, lentils have `*_cooked` siblings that parse.ts swaps in for "1 cup cooked ..." / "1 can drained").
 *  - Prices: approximate Indian retail prices in INR per 100 g (or per 100 ml for liquids), 2025-26 metro
 *    averages. They are estimates for budgeting, not live quotes.
 *  - CO2e: kg CO2-equivalent per kg of food, from Poore & Nemecek (2018) / Our World in Data farm-to-retail
 *    averages, rounded.
 *  - Shelf life: [pantry, fridge, freezer] days for the UNOPENED/whole food stored that way (0 = not
 *    recommended / not applicable). Conservative food-safety numbers, not "best before" guarantees.
 *  - Allergens follow the EU-14 list. Flags (isMeat, isDairy ...) are derived from the category and may be
 *    extended with the `f` option ("seafood", "egg", "animal", "root", ...).
 *
 * ## Compact constructor
 * Every item is one call to `f(id, name, aliasesCsv, category, nutrients, price, shelf, co2, options?)`:
 *   nutrients = [kcal, protein, carbs, fat, fiber, sugar, sodiumMg, satFat, cholesterolMg]
 *   shelf     = [pantryDays, fridgeDays, freezerDays]
 *   options   = { al: 'milk,soy', f: 'root,animal', g: { piece, cup, tbsp, tsp, clove, slice, pinch, bunch },
 *                 d: densityGPerMl, tip: '...', aisle: '...' }
 *
 * ## Aliases
 * Aliases are matched after normalisation (lower-case, accents stripped, punctuation removed, words
 * singularised) so plurals and hyphenation need not be listed. They carry Hindi/regional names
 * (paneer, atta, maida, besan, dahi, jeera, haldi ...) and US/UK variants (cilantro/coriander,
 * eggplant/aubergine/brinjal, capsicum/bell pepper ...). The catalog integrity test guarantees that no two
 * items share a normalised alias.
 */
import type { AllergenId, FoodCategory, FoodItem } from './types';

type N9 = [number, number, number, number, number, number, number, number, number];
type Shelf3 = [number, number, number];
interface Opt {
  al?: string;
  f?: string;
  g?: NonNullable<FoodItem['gramsPerUnit']>;
  d?: number;
  tip?: string;
  aisle?: string;
}

const CAT: Record<FoodCategory, { aisle: string; tip: string }> = {
  vegetable: { aisle: 'Produce', tip: 'Keep unwashed in the fridge crisper; wash just before use and finish within a week.' },
  fruit: { aisle: 'Produce', tip: 'Ripen on the counter, then refrigerate; wash just before eating.' },
  dairy: { aisle: 'Dairy & Eggs', tip: 'Keep refrigerated at or below 4 C and check the date.' },
  meat: { aisle: 'Meat & Seafood', tip: 'Refrigerate on the lowest shelf and cook within 1-2 days, or freeze in portions.' },
  poultry: { aisle: 'Meat & Seafood', tip: 'Refrigerate on the lowest shelf and cook within 1-2 days, or freeze in portions.' },
  seafood: { aisle: 'Meat & Seafood', tip: 'Keep on ice in the coldest part of the fridge; cook the same or next day, or freeze.' },
  egg: { aisle: 'Dairy & Eggs', tip: 'Store in the fridge in the carton, pointed end down.' },
  grain: { aisle: 'Grains & Pulses', tip: 'Airtight container in a cool, dry place; freeze flours in humid weather to keep pests out.' },
  legume: { aisle: 'Grains & Pulses', tip: 'Airtight container in a cool, dry place away from moisture.' },
  nut_seed: { aisle: 'Snacks & Beverages', tip: 'Airtight container in a cool place; refrigerate in summer as the oils go rancid.' },
  spice_herb: { aisle: 'Spices & Masalas', tip: 'Airtight jar away from heat and light; ground spices lose punch after about a year.' },
  oil_fat: { aisle: 'Oils & Condiments', tip: 'Keep sealed, away from heat and light.' },
  sweetener: { aisle: 'Oils & Condiments', tip: 'Airtight container in a dry place.' },
  condiment: { aisle: 'Oils & Condiments', tip: 'Refrigerate after opening unless the label says otherwise.' },
  beverage: { aisle: 'Snacks & Beverages', tip: 'Store unopened in the pantry; refrigerate after opening.' },
  bakery: { aisle: 'Bakery', tip: 'Keep wrapped at room temperature for 2-3 days; freeze to keep longer.' },
  other: { aisle: 'Other', tip: 'Store as per the pack instructions.' },
};

const ANIMAL_CATS: FoodCategory[] = ['meat', 'poultry', 'seafood', 'egg', 'dairy'];

function f(
  id: string,
  name: string,
  aliases: string,
  category: FoodCategory,
  n: N9,
  price: number,
  shelf: Shelf3,
  co2: number,
  o: Opt = {}
): FoodItem {
  const flags = new Set((o.f ?? '').split(',').map((s) => s.trim()).filter(Boolean));
  const allergens = (o.al ?? '').split(',').map((s) => s.trim()).filter(Boolean) as AllergenId[];
  const isMeat = category === 'meat' || category === 'poultry' || flags.has('meat');
  const isSeafood = category === 'seafood' || flags.has('seafood');
  const isEgg = category === 'egg' || flags.has('egg');
  const isDairy = category === 'dairy' || flags.has('dairy');
  const shelfLifeDays: FoodItem['shelfLifeDays'] = {};
  if (shelf[0] > 0) shelfLifeDays.pantry = shelf[0];
  if (shelf[1] > 0) shelfLifeDays.fridge = shelf[1];
  if (shelf[2] > 0) shelfLifeDays.freezer = shelf[2];
  return {
    id,
    name,
    aliases: aliases ? aliases.split(',').map((s) => s.trim()).filter(Boolean) : [],
    category,
    per100g: {
      calories: n[0],
      protein: n[1],
      carbs: n[2],
      fat: n[3],
      fiber: n[4],
      sugar: n[5],
      sodium: n[6],
      saturatedFat: n[7],
      cholesterol: n[8],
    },
    allergens,
    isAnimal: ANIMAL_CATS.includes(category) || isMeat || isSeafood || isEgg || isDairy || flags.has('animal'),
    isMeat,
    isSeafood,
    isEgg,
    isDairy,
    isRootVegetable: flags.has('root'),
    containsGluten: allergens.includes('gluten'),
    pricePer100g: price,
    ...(o.g ? { gramsPerUnit: o.g } : {}),
    ...(o.d ? { densityGPerMl: o.d } : {}),
    shelfLifeDays,
    storageTip: o.tip ?? CAT[category].tip,
    aisle: o.aisle ?? CAT[category].aisle,
    co2KgPerKg: co2,
  };
}

export const FOOD_CATALOG: FoodItem[] = [
  // ---------------------------------------------------------------- VEGETABLES
  f('onion', 'Onion', 'onions,pyaz,pyaaz,red onion,white onion,yellow onion,brown onion,big onion,sliced onion,chopped onion', 'vegetable', [40, 1.1, 9.3, 0.1, 1.7, 4.2, 4, 0.04, 0], 3.5, [30, 60, 0], 0.5, { f: 'root', g: { piece: 110, cup: 160, tbsp: 10 }, tip: 'Keep whole onions in a cool, dark, ventilated spot (not next to potatoes); cut onion goes in the fridge for a week.' }),
  f('tomato', 'Tomato', 'tomatoes,tamatar,tamaatar,cherry tomato,plum tomato,roma tomato,ripe tomato,fresh tomato,vine tomato', 'vegetable', [18, 0.9, 3.9, 0.2, 1.2, 2.6, 5, 0.03, 0], 4, [5, 10, 180], 1.4, { g: { piece: 120, cup: 180, slice: 20 }, tip: 'Ripen stem-side down on the counter; refrigerating dulls the flavour.' }),
  f('potato', 'Potato', 'potatoes,aloo,aalu,baby potato,new potato,russet potato,boiled potato,yukon gold', 'vegetable', [77, 2, 17.5, 0.1, 2.2, 0.8, 6, 0.03, 0], 3, [21, 0, 0], 0.5, { f: 'root', g: { piece: 170, cup: 150 }, tip: 'Cool, dark and dry (not the fridge); discard any green or sprouting potatoes.' }),
  f('garlic', 'Garlic', 'garlic clove,garlic cloves,lehsun,lahsun,lasun,garlic bulb,garlic paste,minced garlic,crushed garlic,fresh garlic', 'vegetable', [149, 6.4, 33.1, 0.5, 2.1, 1, 17, 0.09, 0], 30, [60, 90, 180], 0.5, { f: 'root', g: { clove: 3, piece: 40, tbsp: 9, tsp: 3 }, tip: 'Keep whole bulbs in a dry, ventilated spot; peeled cloves last about a week in the fridge.' }),
  f('ginger', 'Ginger', 'ginger root,fresh ginger,adrak,ginger paste,grated ginger,minced ginger,ginger piece', 'vegetable', [80, 1.8, 17.8, 0.8, 2, 1.7, 13, 0.2, 0], 12, [10, 21, 180], 0.5, { f: 'root', g: { piece: 10, tbsp: 6, tsp: 2 }, tip: 'Wrap in paper in the fridge or freeze whole and grate straight from frozen.' }),
  f('carrot', 'Carrot', 'carrots,gajar,baby carrot,baby carrots,red carrot,orange carrot', 'vegetable', [41, 0.9, 9.6, 0.2, 2.8, 4.7, 69, 0.04, 0], 3.5, [5, 28, 270], 0.4, { f: 'root', g: { piece: 72, cup: 128 } }),
  f('spinach', 'Spinach', 'palak,baby spinach,spinach leaves,palak leaves,fresh spinach', 'vegetable', [23, 2.9, 3.6, 0.4, 2.2, 0.4, 79, 0.06, 0], 8, [0, 5, 300], 0.4, { g: { cup: 30, bunch: 250 }, tip: 'Wrap in a dry cloth in the fridge; blanch and freeze for longer storage.' }),
  f('cauliflower', 'Cauliflower', 'cauliflower florets,gobi,gobhi,phool gobi,phulkopi,cauliflower head', 'vegetable', [25, 1.9, 5, 0.3, 2, 1.9, 30, 0.1, 0], 6, [0, 7, 240], 0.5, { g: { piece: 500, cup: 107 } }),
  f('broccoli', 'Broccoli', 'broccoli florets,broccoli head,hari gobi', 'vegetable', [34, 2.8, 6.6, 0.4, 2.6, 1.7, 33, 0.04, 0], 8, [0, 7, 300], 0.5, { g: { cup: 91, piece: 300 } }),
  f('bell_pepper', 'Bell Pepper (Capsicum)', 'capsicum,bell peppers,sweet pepper,green capsicum,red capsicum,yellow capsicum,green bell pepper,red bell pepper,yellow bell pepper,shimla mirch,red pepper,green pepper,yellow pepper,orange pepper,capsicums', 'vegetable', [26, 1, 6, 0.3, 2.1, 4.2, 4, 0.06, 0], 8, [0, 10, 240], 0.5, { g: { piece: 120, cup: 150 } }),
  f('green_chili', 'Green Chili', 'chili,chilli,chillies,chilies,green chilli,green chillies,hari mirch,fresh chili,thai chili,serrano,jalapeno,jalapeno pepper,green chili pepper,mirchi,hari mirchi,green chilies', 'vegetable', [40, 2, 9.5, 0.2, 1.5, 5.1, 7, 0.04, 0], 8, [0, 10, 240], 0.5, { g: { piece: 5 } }),
  f('cucumber', 'Cucumber', 'cucumbers,kheera,kakdi,english cucumber,cucumber slices', 'vegetable', [15, 0.7, 3.6, 0.1, 0.5, 1.7, 2, 0.04, 0], 3, [0, 7, 0], 0.6, { g: { piece: 200, cup: 104, slice: 7 } }),
  f('cabbage', 'Cabbage', 'cabbages,patta gobi,patta gobhi,band gobi,green cabbage,red cabbage,purple cabbage,shredded cabbage', 'vegetable', [25, 1.3, 5.8, 0.1, 2.5, 3.2, 18, 0.03, 0], 3, [0, 14, 0], 0.5, { g: { cup: 89, piece: 800 } }),
  f('green_peas', 'Green Peas', 'peas,matar,mutter,garden peas,sweet peas,frozen peas,fresh peas,hara matar,green pea', 'vegetable', [81, 5.4, 14.5, 0.4, 5.1, 5.7, 5, 0.07, 0], 10, [0, 5, 240], 1, { g: { cup: 145, tbsp: 9 } }),
  f('sweet_corn', 'Sweet Corn', 'corn,corn kernels,sweetcorn,sweet corn kernels,makai,bhutta,corn on the cob,corn cob', 'vegetable', [86, 3.3, 19, 1.4, 2, 6.3, 15, 0.2, 0], 8, [0, 5, 270], 1.7, { g: { cup: 154, piece: 90 } }),
  f('eggplant', 'Eggplant (Brinjal)', 'aubergine,brinjal,baingan,baigan,egg plant,aubergines,brinjals,big brinjal,round brinjal,bharta brinjal', 'vegetable', [25, 1, 5.9, 0.2, 3, 3.5, 2, 0.04, 0], 4, [0, 7, 240], 0.5, { g: { piece: 250, cup: 82 } }),
  f('okra', 'Okra (Bhindi)', 'bhindi,lady finger,ladyfinger,ladys finger,ladies finger,ladies fingers,okras', 'vegetable', [33, 1.9, 7.5, 0.2, 3.2, 1.5, 7, 0.03, 0], 6, [0, 4, 300], 0.5, { g: { piece: 12, cup: 100 }, tip: 'Keep dry in a paper bag in the fridge; moisture makes it slimy.' }),
  f('zucchini', 'Zucchini', 'courgette,courgettes,zucchinis,summer squash', 'vegetable', [17, 1.2, 3.1, 0.3, 1, 2.5, 8, 0.08, 0], 8, [0, 7, 300], 0.5, { g: { piece: 196, cup: 124 } }),
  f('mushroom', 'Mushroom', 'mushrooms,button mushroom,button mushrooms,mixed mushrooms,cremini,crimini,portobello,shiitake,oyster mushroom,champignon,white mushroom,khumb,mushroom slices', 'vegetable', [22, 3.1, 3.3, 0.3, 1, 2, 5, 0.05, 0], 20, [0, 7, 240], 1.5, { g: { cup: 70, piece: 18 }, tip: 'Store in a paper bag in the fridge (never sealed plastic); wipe rather than soak.' }),
  f('beetroot', 'Beetroot', 'beet,beets,beetroots,chukandar,red beet', 'vegetable', [43, 1.6, 9.6, 0.2, 2.8, 6.8, 78, 0.03, 0], 4, [5, 21, 270], 0.4, { f: 'root', g: { piece: 80, cup: 136 } }),
  f('radish', 'Radish (Mooli)', 'radishes,mooli,muli,white radish,daikon,red radish', 'vegetable', [16, 0.7, 3.4, 0.1, 1.6, 1.9, 39, 0.04, 0], 3, [0, 14, 0], 0.4, { f: 'root', g: { piece: 150, cup: 116 } }),
  f('pumpkin', 'Pumpkin', 'kaddu,pumpkins,butternut squash,butternut,winter squash,red pumpkin,sitaphal,pumpkin cubes', 'vegetable', [26, 1, 6.5, 0.1, 0.5, 2.8, 1, 0.05, 0], 2.5, [30, 7, 240], 0.5, { g: { cup: 116 } }),
  f('bottle_gourd', 'Bottle Gourd (Lauki)', 'lauki,doodhi,dudhi,ghia,calabash,bottle gourds,opo squash', 'vegetable', [14, 0.6, 3.4, 0.02, 0.5, 2.5, 2, 0, 0], 2.5, [3, 7, 0], 0.4, { g: { piece: 500, cup: 116 } }),
  f('bitter_gourd', 'Bitter Gourd (Karela)', 'karela,bitter melon,bitter gourds,karele', 'vegetable', [17, 1, 3.7, 0.2, 2.8, 1, 5, 0.02, 0], 5, [0, 5, 0], 0.5, { g: { piece: 100 } }),
  f('green_beans', 'Green Beans', 'french beans,string beans,beans,fansi,snap beans,green bean,haricot verts', 'vegetable', [31, 1.8, 7, 0.2, 2.7, 3.3, 6, 0.04, 0], 8, [0, 7, 300], 0.5, { g: { cup: 110 } }),
  f('sweet_potato', 'Sweet Potato', 'sweet potatoes,shakarkandi,shakarkand,yam,sweet potato cubes', 'vegetable', [86, 1.6, 20.1, 0.1, 3, 4.2, 55, 0.02, 0], 6, [14, 21, 240], 0.5, { f: 'root', g: { piece: 130, cup: 133 } }),
  f('celery', 'Celery', 'celery stalk,celery stalks,celery sticks,celery ribs,celery stick', 'vegetable', [16, 0.7, 3, 0.2, 1.6, 1.3, 80, 0.04, 0], 12, [0, 14, 0], 0.5, { al: 'celery', g: { piece: 40, cup: 101 } }),
  f('lettuce', 'Lettuce', 'romaine lettuce,romaine,iceberg lettuce,iceberg,salad leaves,lettuce leaves,cos lettuce,salad greens,mixed greens,lettuce head,green lettuce,shredded lettuce', 'vegetable', [15, 1.4, 2.9, 0.2, 1.3, 0.8, 28, 0.03, 0], 12, [0, 7, 0], 0.5, { g: { cup: 36, piece: 300 } }),
  f('kale', 'Kale', 'kale leaves,curly kale,lacinato kale,tuscan kale', 'vegetable', [49, 4.3, 8.8, 0.9, 3.6, 2.3, 38, 0.1, 0], 15, [0, 7, 300], 0.5, { g: { cup: 21 } }),
  f('spring_onion', 'Spring Onion', 'green onion,scallion,scallions,spring onions,green onions,hara pyaz,spring onion greens,onion greens', 'vegetable', [32, 1.8, 7.3, 0.2, 2.6, 2.3, 16, 0.03, 0], 8, [0, 7, 180], 0.5, { f: 'root', g: { piece: 15, cup: 100 } }),
  f('shallot', 'Shallot', 'shallots,sambar onion,pearl onion,pearl onions', 'vegetable', [72, 2.5, 16.8, 0.1, 3.2, 7.9, 12, 0.02, 0], 8, [30, 60, 0], 0.5, { f: 'root', g: { piece: 30, tbsp: 10 } }),
  f('asparagus', 'Asparagus', 'asparagus spears', 'vegetable', [20, 2.2, 3.9, 0.1, 2.1, 1.9, 2, 0.04, 0], 30, [0, 4, 300], 0.9, { g: { piece: 16, cup: 134 }, tip: 'Stand upright in a glass of water in the fridge, covered loosely.' }),
  f('bamboo_shoot', 'Bamboo Shoots', 'bamboo shoot,canned bamboo shoots,bamboo', 'vegetable', [27, 2.6, 5.2, 0.3, 2.2, 3, 4, 0.08, 0], 15, [365, 5, 0], 0.7, { g: { cup: 131 }, aisle: 'Other', tip: 'Canned: keep sealed in the pantry; once opened store covered in water in the fridge and use in 5 days.' }),
  f('fenugreek_leaves', 'Fenugreek Leaves (Methi)', 'methi,methi leaves,fresh fenugreek,fresh methi,fenugreek leaf', 'vegetable', [49, 4.4, 6, 0.9, 1.1, 0, 76, 0.1, 0], 8, [0, 5, 240], 0.4, { g: { bunch: 100, cup: 30 } }),
  f('mixed_vegetables', 'Frozen Mixed Vegetables', 'mixed vegetables,mixed veggies,mixed vegetable,frozen vegetables,veg mix,peas and carrots,mixed veg,vegetable mix,frozen peas and carrots', 'vegetable', [65, 3.3, 13, 0.5, 4, 3.5, 50, 0.1, 0], 10, [0, 0, 300], 0.8, { g: { cup: 140 }, aisle: 'Frozen', tip: 'Keep frozen at -18 C; cook straight from the freezer and do not refreeze once thawed.' }),

  // ---------------------------------------------------------------- HERBS (fresh, sold with produce)
  f('curry_leaves', 'Curry Leaves', 'curry leaf,kadi patta,kadipatta,curry patta,meetha neem', 'spice_herb', [108, 6.1, 18.7, 1, 6.4, 0, 0, 0.3, 0], 15, [0, 7, 180], 0.4, { g: { bunch: 20, piece: 0.2, cup: 25 }, aisle: 'Produce', tip: 'Refrigerate in a paper-lined box or freeze the sprigs; they dry out fast at room temperature.' }),
  f('coriander_leaves', 'Coriander Leaves (Cilantro)', 'cilantro,dhania,dhaniya,dhania leaves,hara dhania,coriander,fresh coriander,coriander leaf,cilantro leaves,green coriander,chinese parsley', 'spice_herb', [23, 2.1, 3.7, 0.5, 2.8, 0.9, 46, 0, 0], 6, [0, 7, 180], 0.4, { g: { bunch: 40, cup: 16, tbsp: 1, tsp: 0.3 }, aisle: 'Produce', tip: 'Stand stems in a jar of water in the fridge with a loose bag over the leaves.' }),
  f('mint', 'Mint (Pudina)', 'pudina,mint leaves,fresh mint,peppermint,pudina leaves,spearmint', 'spice_herb', [70, 3.8, 14.9, 0.9, 8, 0, 31, 0.2, 0], 8, [0, 7, 180], 0.4, { g: { bunch: 30, cup: 14, tbsp: 1 }, aisle: 'Produce' }),
  f('basil', 'Basil', 'fresh basil,thai basil,sweet basil,basil leaves,tulsi,holy basil,genovese basil', 'spice_herb', [23, 3.2, 2.7, 0.6, 1.6, 0.3, 4, 0, 0], 15, [0, 5, 180], 0.4, { g: { bunch: 30, cup: 24, tbsp: 1.5 }, aisle: 'Produce', tip: 'Keep at room temperature in a glass of water; the fridge blackens the leaves.' }),
  f('parsley', 'Parsley', 'fresh parsley,flat leaf parsley,italian parsley,curly parsley,parsley leaves,chopped parsley', 'spice_herb', [36, 3, 6.3, 0.8, 3.3, 0.9, 56, 0.1, 0], 10, [0, 7, 180], 0.4, { g: { bunch: 60, cup: 60, tbsp: 3.8 }, aisle: 'Produce' }),

  // ---------------------------------------------------------------- FRUIT
  f('apple', 'Apple', 'apples,seb,green apple,red apple,apple slices', 'fruit', [52, 0.3, 13.8, 0.2, 2.4, 10.4, 1, 0.03, 0], 15, [7, 30, 0], 0.4, { g: { piece: 180, cup: 125 } }),
  f('banana', 'Banana', 'bananas,kela,ripe banana,ripe bananas,frozen banana', 'fruit', [89, 1.1, 22.8, 0.3, 2.6, 12.2, 1, 0.1, 0], 6, [5, 7, 90], 0.9, { g: { piece: 118, cup: 150 }, tip: 'Ripen at room temperature; freeze peeled overripe bananas for smoothies and baking.' }),
  f('orange', 'Orange', 'oranges,santra,narangi,mandarin,tangerine,kinnow,mosambi,sweet lime', 'fruit', [47, 0.9, 11.8, 0.1, 2.4, 9.4, 0, 0.02, 0], 7, [7, 21, 0], 0.4, { g: { piece: 130, cup: 180 } }),
  f('lemon', 'Lemon', 'lemons,nimbu,lemon wedge,lemon wedges,lemon slice,lemon slices', 'fruit', [29, 1.1, 9.3, 0.3, 2.8, 2.5, 2, 0, 0], 8, [7, 28, 0], 0.4, { g: { piece: 60 } }),
  f('lemon_juice', 'Lemon Juice', 'juice of lemon,fresh lemon juice,nimbu ka ras,nimbu juice,squeezed lemon,bottled lemon juice', 'condiment', [22, 0.4, 6.9, 0.2, 0.3, 2.5, 1, 0, 0], 12, [0, 14, 180], 0.4, { d: 1.03, g: { tbsp: 15, tsp: 5, cup: 244 }, aisle: 'Produce', tip: 'Fresh juice keeps 3 days in the fridge; freeze in ice-cube trays.' }),
  f('lime', 'Lime', 'limes,lime wedge,lime wedges,lime slices,key lime', 'fruit', [30, 0.7, 10.5, 0.2, 2.8, 1.7, 2, 0, 0], 8, [7, 28, 0], 0.4, { g: { piece: 45 } }),
  f('lime_juice', 'Lime Juice', 'fresh lime juice,juice of lime,squeezed lime,bottled lime juice', 'condiment', [25, 0.4, 8.4, 0.1, 0.4, 1.7, 2, 0, 0], 12, [0, 14, 180], 0.4, { d: 1.03, g: { tbsp: 15, tsp: 5 }, aisle: 'Produce' }),
  f('mango', 'Mango', 'mangoes,mangos,aam,ripe mango,raw mango,kachha aam,mango cubes,mango pulp,alphonso,kesar mango,mango chunks', 'fruit', [60, 0.8, 15, 0.4, 1.6, 13.7, 1, 0.09, 0], 8, [4, 7, 240], 0.8, { g: { piece: 200, cup: 165 } }),
  f('grapes', 'Grapes', 'grape,angoor,green grapes,black grapes,red grapes,seedless grapes', 'fruit', [69, 0.7, 18.1, 0.2, 0.9, 15.5, 2, 0.05, 0], 12, [0, 7, 240], 0.9, { g: { cup: 151, piece: 5 } }),
  f('strawberry', 'Strawberry', 'strawberries,fresh strawberries,strawberry slices', 'fruit', [32, 0.7, 7.7, 0.3, 2, 4.9, 1, 0, 0], 36, [0, 5, 270], 1.1, { g: { cup: 152, piece: 12 } }),
  f('mixed_berries', 'Mixed Berries', 'berries,frozen mixed berries,fresh berries,berry mix,mixed berry,blueberry,blueberries,raspberry,raspberries,blackberry,blackberries,cranberries', 'fruit', [50, 0.8, 12, 0.4, 3, 8, 1, 0, 0], 45, [0, 5, 300], 1.5, { g: { cup: 140 } }),
  f('pineapple', 'Pineapple', 'pineapples,ananas,pineapple chunks,pineapple slices,pineapple pieces', 'fruit', [50, 0.5, 13.1, 0.1, 1.4, 9.9, 1, 0.01, 0], 7, [3, 5, 240], 0.9, { g: { cup: 165, slice: 80 } }),
  f('watermelon', 'Watermelon', 'tarbooz,tarbuj,watermelons,watermelon cubes', 'fruit', [30, 0.6, 7.6, 0.2, 0.4, 6.2, 1, 0, 0], 2.5, [5, 7, 0], 0.4, { g: { cup: 152 } }),
  f('papaya', 'Papaya', 'papita,pawpaw,papayas,raw papaya,ripe papaya', 'fruit', [43, 0.5, 10.8, 0.3, 1.7, 7.8, 8, 0.08, 0], 4, [4, 5, 0], 0.7, { g: { cup: 145 } }),
  f('pomegranate', 'Pomegranate', 'anar,pomegranate seeds,pomegranate arils,pomegranates', 'fruit', [83, 1.7, 18.7, 1.2, 4, 13.7, 3, 0.1, 0], 20, [7, 28, 180], 1, { g: { cup: 174, piece: 280 } }),
  f('guava', 'Guava', 'amrud,guavas,peru', 'fruit', [68, 2.6, 14.3, 1, 5.4, 8.9, 2, 0.3, 0], 8, [4, 7, 0], 0.7, { g: { piece: 100, cup: 165 } }),
  f('pear', 'Pear', 'pears,nashpati,nashpaati', 'fruit', [57, 0.4, 15.2, 0.1, 3.1, 9.8, 1, 0, 0], 20, [5, 28, 0], 0.5, { g: { piece: 178, cup: 140 } }),
  f('kiwi', 'Kiwi', 'kiwis,kiwifruit,kiwi fruit', 'fruit', [61, 1.1, 14.7, 0.5, 3, 9, 3, 0, 0], 40, [5, 28, 0], 0.7, { g: { piece: 70 } }),
  f('coconut', 'Coconut (Fresh)', 'fresh coconut,grated coconut,coconut,nariyal,coconut meat,coconut pieces,shredded coconut,coconut shavings,nariyal grated', 'fruit', [354, 3.3, 15.2, 33.5, 9, 6.2, 20, 29.7, 0], 15, [30, 5, 180], 0.9, { g: { cup: 80, tbsp: 5 }, tip: 'Cut coconut keeps 4-5 days in the fridge; freeze grated coconut in portions.' }),
  f('avocado', 'Avocado', 'avocados,ripe avocado,hass avocado,avocado pulp,butter fruit', 'fruit', [160, 2, 8.5, 14.7, 6.7, 0.7, 7, 2.1, 0], 60, [5, 5, 180], 2.5, { g: { piece: 150, cup: 150 }, tip: 'Ripen on the counter; once soft, refrigerate. A squeeze of lemon slows browning.' }),
  // Everyday khajoor (~8 g each) vs the big Medjool (~24 g each): kept apart so "3 medjool dates" is ~72 g, not 24 g.
  f('dates', 'Dates', 'khajoor,khajur,date,dry dates,seedless dates,fresh dates', 'fruit', [277, 1.8, 75, 0.2, 6.7, 66.5, 1, 0, 0], 40, [180, 180, 360], 1, { g: { piece: 8, cup: 147 }, aisle: 'Snacks & Beverages' }),
  f('medjool_dates', 'Medjool Dates', 'medjool date,medjool,medjool khajoor,jumbo dates,jumbo medjool dates', 'fruit', [277, 1.8, 75, 0.2, 6.7, 66.5, 1, 0, 0], 100, [180, 180, 360], 1, { g: { piece: 24, cup: 147 }, aisle: 'Snacks & Beverages', tip: 'Keep in an airtight box in a cool place; refrigerate in summer to stop them going sticky.' }),
  f('raisins', 'Raisins', 'kishmish,sultana,sultanas,currants,dried grapes,raisin', 'fruit', [299, 3.1, 79.2, 0.5, 3.7, 59.2, 11, 0.1, 0], 40, [180, 180, 360], 1.2, { g: { cup: 165, tbsp: 10 }, aisle: 'Snacks & Beverages' }),
  f('olive', 'Olives', 'olives,kalamata olives,black olives,green olives,green olive,black olive,kalamata,sliced olives,pitted olives', 'condiment', [115, 0.8, 6.3, 10.7, 3.2, 0, 735, 1.4, 0], 45, [365, 30, 0], 1.5, { g: { piece: 4, cup: 134 }, tip: 'Keep sealed in brine; once opened, refrigerate submerged and use within a month.' }),
  f('tamarind', 'Tamarind (Imli)', 'imli,tamarind pulp,tamarind paste,tamarind concentrate', 'condiment', [239, 2.8, 62.5, 0.6, 5.1, 57.4, 28, 0.3, 0], 20, [365, 180, 0], 1, { g: { tbsp: 16, tsp: 5 }, aisle: 'Spices & Masalas' }),
  f('coconut_milk', 'Coconut Milk', 'coconut cream,canned coconut milk,thick coconut milk,nariyal ka doodh,light coconut milk,coconut milk canned', 'condiment', [197, 2, 2.8, 21.3, 0, 2.8, 13, 18.9, 0], 35, [545, 5, 90], 1.5, { d: 0.97, g: { cup: 226, tbsp: 14 }, tip: 'Shake the can before opening; transfer leftovers to a jar and use within 4 days.' }),
  f('desiccated_coconut', 'Desiccated Coconut', 'dried coconut,coconut flakes,coconut powder,dry coconut,copra,coconut desiccated,shredded dried coconut,unsweetened coconut flakes', 'nut_seed', [660, 6.9, 23.7, 64.5, 16.3, 7.4, 37, 57.2, 0], 22, [180, 180, 360], 1, { g: { cup: 93, tbsp: 6 }, aisle: 'Spices & Masalas' }),

  // ---------------------------------------------------------------- DAIRY & EGGS
  f('milk', 'Milk', 'whole milk,full fat milk,full cream milk,doodh,cow milk,cows milk,toned milk,fresh milk,warm milk,cold milk,buffalo milk,dudh,amul milk,amul taaza,amul gold,mother dairy milk,a2 milk', 'dairy', [61, 3.2, 4.8, 3.3, 0, 4.8, 43, 1.9, 10], 6, [0, 5, 90], 3.2, { al: 'milk', d: 1.03, g: { cup: 245, tbsp: 15.4 }, tip: 'Refrigerate; boil packet milk and use within 2-3 days of opening.' }),
  f('skimmed_milk', 'Skimmed Milk', 'skim milk,low fat milk,double toned milk,fat free milk,nonfat milk,2% milk,lowfat milk', 'dairy', [34, 3.4, 5, 0.1, 0, 5, 42, 0.1, 2], 6, [0, 5, 90], 2.8, { al: 'milk', d: 1.03, g: { cup: 245 } }),
  f('yogurt', 'Yogurt (Curd)', 'curd,dahi,plain yogurt,plain yoghurt,yoghurt,natural yogurt,curds,set curd,whole milk yogurt,low fat yogurt,thick curd,yogurt plain', 'dairy', [61, 3.5, 4.7, 3.3, 0, 4.7, 46, 2.1, 13], 10, [0, 7, 60], 2.2, { al: 'milk', d: 1.03, g: { cup: 245, tbsp: 15 }, tip: 'Keep covered in the fridge; use within a week and stir in any watery whey.' }),
  f('greek_yogurt', 'Greek Yogurt', 'greek yoghurt,hung curd,hung yogurt,strained yogurt,greek style yogurt,thick yogurt', 'dairy', [97, 9, 3.9, 5, 0, 3.6, 35, 3.2, 17], 25, [0, 10, 60], 2.5, { al: 'milk', d: 1.05, g: { cup: 245, tbsp: 15 } }),
  f('paneer', 'Paneer', 'cottage cheese,indian cottage cheese,paneer cubes,fresh paneer,panir,malai paneer,paneer block,grated paneer', 'dairy', [285, 18.5, 3.5, 21.5, 0, 2.5, 20, 14, 78], 40, [0, 7, 90], 8, { al: 'milk', g: { piece: 25, cup: 225 }, tip: 'Submerge in water in the fridge and change the water daily; use within 5 days.' }),
  f('cheese', 'Cheese (Cheddar)', 'cheddar,cheddar cheese,processed cheese,cheese slice,cheese slices,amul cheese,shredded cheese,grated cheese,cheese cube,cheese cubes,cheese block,monterey jack,swiss cheese,gouda', 'dairy', [403, 24.9, 1.3, 33.1, 0, 0.5, 621, 21.1, 105], 65, [0, 30, 180], 13.5, { al: 'milk', g: { cup: 113, slice: 20, tbsp: 7 }, tip: 'Wrap tightly in wax paper in the fridge; freeze grated cheese for cooking.' }),
  f('mozzarella', 'Mozzarella', 'mozzarella cheese,fresh mozzarella,buffalo mozzarella,pizza cheese,mozarella,bocconcini', 'dairy', [280, 22.2, 2.2, 22.4, 0, 1, 627, 13.2, 79], 85, [0, 21, 180], 10, { al: 'milk', g: { cup: 112, slice: 28 } }),
  f('parmesan', 'Parmesan', 'parmesan cheese,parmigiano reggiano,parmigiano,grana padano,pecorino,grated parmesan,romano,pecorino romano', 'dairy', [431, 38.5, 4.1, 28.6, 0, 0.9, 1529, 18.5, 88], 140, [0, 60, 180], 13, { al: 'milk', g: { cup: 100, tbsp: 5 } }),
  f('feta', 'Feta', 'feta cheese,crumbled feta,greek feta,goat cheese,chevre', 'dairy', [264, 14.2, 4.1, 21.3, 0, 4.1, 917, 14.9, 89], 100, [0, 28, 90], 12, { al: 'milk', g: { cup: 150 } }),
  f('cream_cheese', 'Cream Cheese', 'philadelphia,cream cheese spread,cheese spread', 'dairy', [342, 5.9, 4.1, 34.2, 0, 3.2, 321, 19.3, 110], 70, [0, 28, 0], 10, { al: 'milk', g: { tbsp: 14.5, cup: 232 } }),
  f('butter', 'Butter', 'salted butter,unsalted butter,makhan,makkhan,amul butter,white butter,melted butter,softened butter,butter stick,table butter', 'dairy', [717, 0.9, 0.1, 81.1, 0, 0.1, 576, 51.4, 215], 52, [0, 60, 270], 12, { al: 'milk', d: 0.91, g: { tbsp: 14.2, tsp: 4.7, cup: 227 } }),
  f('ghee', 'Ghee', 'clarified butter,desi ghee,pure ghee,cow ghee,butter ghee,homemade ghee', 'dairy', [900, 0, 0, 99.5, 0, 0, 2, 61.9, 256], 65, [90, 365, 0], 11, { al: 'milk', d: 0.91, g: { tbsp: 13.5, tsp: 4.5, cup: 216 }, tip: 'Keep in a clean, dry jar; use a dry spoon. Lasts months at room temperature.' }),
  f('heavy_cream', 'Heavy Cream', 'cream,fresh cream,whipping cream,double cream,malai,heavy whipping cream,single cream,whipped cream,amul cream,cooking cream', 'dairy', [340, 2.8, 2.8, 36, 0, 2.8, 27, 23, 137], 30, [0, 7, 90], 5, { al: 'milk', d: 1.01, g: { cup: 238, tbsp: 15 } }),
  f('sour_cream', 'Sour Cream', 'soured cream,creme fraiche', 'dairy', [198, 2.4, 4.6, 19.4, 0, 3.4, 80, 12.5, 52], 40, [0, 14, 0], 5, { al: 'milk', g: { cup: 230, tbsp: 12 } }),
  f('condensed_milk', 'Condensed Milk', 'sweetened condensed milk,milkmaid,milkmaid condensed milk', 'dairy', [321, 7.9, 54.4, 8.7, 0, 54.4, 127, 5.5, 34], 35, [365, 10, 0], 3.5, { al: 'milk', g: { tbsp: 19, cup: 306 }, aisle: 'Oils & Condiments' }),
  f('milk_powder', 'Milk Powder', 'powdered milk,dry milk,full cream milk powder,skimmed milk powder', 'dairy', [496, 26.3, 38.4, 26.7, 0, 38.4, 371, 16.7, 85], 45, [270, 0, 0], 8, { al: 'milk', g: { tbsp: 7, cup: 120 } }),
  f('buttermilk', 'Buttermilk (Chaas)', 'chaas,chaach,chhach,mattha,low fat buttermilk,plain buttermilk,spiced buttermilk,chach', 'dairy', [40, 3.3, 4.8, 0.9, 0, 4.8, 105, 0.5, 4], 3, [0, 7, 0], 1.5, { al: 'milk', d: 1.03, g: { cup: 245 } }),
  f('egg', 'Egg', 'eggs,anda,ande,large egg,large eggs,chicken egg,whole egg,egg yolk,egg whites,egg white,hen egg,boiled egg,boiled eggs,beaten eggs,beaten egg', 'egg', [143, 12.6, 0.7, 9.5, 0, 0.4, 142, 3.1, 372], 14, [10, 35, 365], 4.7, { al: 'eggs', g: { piece: 44, tbsp: 15 }, tip: 'Keep in the fridge in the carton; freeze beaten eggs (not in shell) for up to a year.' }),
  f('whey_protein', 'Whey Protein', 'protein powder,whey,whey protein powder,whey isolate,casein protein', 'dairy', [380, 78, 8, 5, 0, 5, 300, 3, 80], 300, [545, 0, 0], 6, { al: 'milk', g: { piece: 30, tbsp: 7 }, aisle: 'Snacks & Beverages' }),

  // ---------------------------------------------------------------- MEAT, POULTRY, SEAFOOD
  f('chicken_breast', 'Chicken Breast', 'chicken breasts,boneless chicken breast,skinless chicken breast,boneless skinless chicken breast,chicken breast fillet,chicken fillet,chicken breast boneless,chicken boneless,boneless chicken', 'poultry', [120, 22.5, 0, 2.6, 0, 0, 45, 0.6, 73], 28, [0, 2, 270], 6.9, { g: { piece: 170, cup: 140 } }),
  f('chicken_thigh', 'Chicken Thigh', 'chicken thighs,boneless chicken thigh,boneless chicken thighs,skinless chicken thigh,chicken leg,chicken legs,chicken drumstick,chicken drumsticks,chicken thigh fillet,chicken leg pieces', 'poultry', [121, 19.7, 0, 4.1, 0, 0, 95, 1.1, 133], 24, [0, 2, 270], 6.9, { g: { piece: 110 } }),
  f('chicken', 'Chicken', 'chicken pieces,whole chicken,curry cut chicken,chicken with bone,chicken wings,chicken wing,country chicken,desi chicken,broiler chicken,chicken meat,cooked chicken,shredded chicken,cubed chicken,chicken cubes,ground chicken,chicken mince,minced chicken,chicken keema,murgh', 'poultry', [190, 18, 0, 13, 0, 0, 75, 3.5, 80], 22, [0, 2, 270], 6.9, { g: { piece: 150 } }),
  f('ground_beef', 'Ground Beef', 'minced beef,beef mince,beef keema,mince,minced meat,ground meat,hamburger meat,lean ground beef,lean mince', 'meat', [250, 17, 0, 20, 0, 0, 66, 7.7, 71], 35, [0, 2, 120], 60, { g: { cup: 225 } }),
  f('beef', 'Beef', 'beef steak,steak,beef cubes,beef chunks,beef curry cut,boneless beef,sirloin,beef sirloin,beef chuck,stewing beef,roast beef,beef roast,beef brisket,beef ribs,buff,buffalo meat,carabeef', 'meat', [187, 19.4, 0, 12, 0, 0, 59, 4.9, 62], 35, [0, 3, 270], 60, { g: { piece: 200 } }),
  f('mutton', 'Mutton (Goat)', 'goat meat,goat,mutton curry cut,mutton pieces,bakra,bakre ka gosht,gosht,mutton keema,mutton mince,mutton boneless', 'meat', [109, 20.6, 0, 2.3, 0, 0, 82, 0.7, 57], 75, [0, 3, 270], 39.7, { g: { piece: 80 } }),
  f('lamb', 'Lamb', 'lamb chops,lamb chop,lamb leg,leg of lamb,lamb shoulder,lamb rack,rack of lamb,lamb mince,ground lamb,minced lamb,lamb pieces,lamb cutlets', 'meat', [282, 16.6, 0, 23.4, 0, 0, 59, 10.2, 73], 65, [0, 3, 270], 39.7, { g: { piece: 100 } }),
  f('pork', 'Pork', 'pork tenderloin,pork loin,pork chop,pork chops,pork meat,pork mince,ground pork,minced pork,pork cubes,pork shoulder,pork fillet,suar,pig', 'meat', [120, 20.5, 0, 3.5, 0, 0, 48, 1.2, 66], 32, [0, 3, 180], 12.3, { g: { piece: 150 } }),
  f('bacon', 'Bacon', 'pancetta,streaky bacon,back bacon,bacon strips,bacon rashers,bacon slices,bacon bits,smoked bacon,turkey bacon,guanciale,pancetta or bacon', 'meat', [417, 12.6, 1.3, 40, 0, 0, 1717, 13.5, 68], 72, [0, 7, 180], 12.3, { g: { slice: 25, piece: 25 } }),
  f('turkey', 'Turkey', 'turkey breast,turkey meat,ground turkey,turkey mince,minced turkey,turkey cutlet,turkey slices', 'poultry', [114, 23.7, 0, 1.5, 0, 0, 55, 0.4, 55], 30, [0, 2, 270], 9.9, { g: { piece: 170 } }),
  f('salmon', 'Salmon', 'salmon fillet,salmon fillets,atlantic salmon,fresh salmon,raw salmon,salmon steak,smoked salmon,indian salmon', 'seafood', [208, 20.4, 0, 13.4, 0, 0, 59, 3.1, 55], 80, [0, 2, 180], 12, { al: 'fish', g: { piece: 150 } }),
  f('shrimp', 'Shrimp (Prawns)', 'prawns,prawn,shrimps,large shrimp,jumbo shrimp,king prawns,tiger prawns,jhinga,peeled shrimp,tiger shrimp,king prawn,raw shrimp,cooked shrimp,large prawns,small prawns', 'seafood', [85, 20.1, 0.2, 0.5, 0, 0, 119, 0.1, 161], 60, [0, 2, 180], 12, { al: 'crustaceans', g: { piece: 15 } }),
  f('tuna', 'Tuna', 'tuna fish,tuna steak,tuna fillet,fresh tuna,canned tuna,tinned tuna,tuna chunks,yellowfin tuna,tuna in water', 'seafood', [109, 24.4, 0, 0.5, 0, 0, 39, 0.1, 45], 75, [0, 2, 180], 6, { al: 'fish', g: { piece: 150, cup: 154 } }),
  f('cod', 'Cod (White Fish)', 'cod fish,cod fillet,white fish,white fish fillet,fish fillet,fish fillets,basa,basa fish,tilapia,haddock,pollock,sole,fish,fresh fish,sea bass,bhetki,seer fish,surmai,pomfret,kingfish', 'seafood', [82, 17.8, 0, 0.7, 0, 0, 54, 0.1, 43], 50, [0, 2, 180], 5, { al: 'fish', g: { piece: 150 } }),
  f('rohu', 'Rohu (Freshwater Fish)', 'rohu fish,katla,catla,freshwater fish,river fish,carp,labeo rohita,fish curry cut,hilsa,ilish,mrigal', 'seafood', [97, 16.6, 0.7, 1.4, 0, 0, 60, 0.4, 60], 28, [0, 2, 180], 3, { al: 'fish', g: { piece: 120 } }),
  f('mackerel', 'Mackerel & Sardine', 'bangda,sardine,sardines,mackerel fish,indian mackerel,anchovy,anchovies,sprats,oil sardines,mathi', 'seafood', [205, 18.6, 0, 13.9, 0, 0, 90, 3.3, 70], 25, [0, 2, 180], 3, { al: 'fish', g: { piece: 100 } }),
  f('crab', 'Crab', 'crab meat,crabmeat,crabs,lump crab,blue crab,mud crab,kekda,kekra,crab claws', 'seafood', [87, 18.1, 0, 1.1, 0, 0, 293, 0.2, 78], 90, [0, 2, 180], 12, { al: 'crustaceans', g: { piece: 200 } }),
  f('squid', 'Squid & Shellfish', 'calamari,squid rings,squid tubes,cuttlefish,octopus,mussels,mussel,clams,clam,oyster,oysters,scallops,scallop,shellfish', 'seafood', [92, 15.6, 3.1, 1.4, 0, 0, 44, 0.4, 233], 40, [0, 2, 180], 8, { al: 'molluscs', g: { piece: 80 } }),
  f('fish_sauce', 'Fish Sauce', 'nam pla,thai fish sauce,patis', 'condiment', [35, 5.1, 3.6, 0, 0, 3.6, 7851, 0, 0], 25, [730, 365, 0], 2, { al: 'fish', f: 'seafood', d: 1.2, g: { tbsp: 18, tsp: 6 } }),

  // ---------------------------------------------------------------- GRAINS, FLOURS, BREAD
  f('rice', 'Basmati Rice', 'basmati rice,basmati,rice,white rice,long grain rice,jasmine rice,raw rice,uncooked rice,chawal,sona masoori,sona masuri,rice grains,ponni rice,idli rice,parboiled rice', 'grain', [350, 8, 77.5, 0.6, 1.3, 0.1, 2, 0.2, 0], 12, [365, 0, 0], 4.5, { g: { cup: 185, tbsp: 12 } }),
  f('brown_rice', 'Brown Rice', 'red rice,unpolished rice,whole grain rice', 'grain', [370, 7.9, 77.2, 2.9, 3.5, 0.9, 7, 0.6, 0], 15, [180, 0, 0], 4.5, { g: { cup: 190 } }),
  f('arborio_rice', 'Arborio Rice', 'risotto rice,carnaroli,carnaroli rice,short grain rice,sushi rice,sticky rice,glutinous rice,round grain rice', 'grain', [358, 6.5, 80, 0.6, 1.4, 0.1, 5, 0.2, 0], 25, [365, 0, 0], 4.5, { g: { cup: 200 } }),
  f('rice_cooked', 'Cooked Rice', 'cooked rice,steamed rice,boiled rice,cooked basmati rice,leftover rice,plain rice,cooked white rice,bhaat,bhat,cooked jasmine rice', 'grain', [130, 2.7, 28.2, 0.3, 0.4, 0, 1, 0.1, 0], 5, [0, 5, 180], 1.6, { g: { cup: 158, tbsp: 10 }, tip: 'Cool within an hour and refrigerate; reheat until piping hot and use within 24 hours.' }),
  f('quinoa', 'Quinoa', 'quinoa seeds,white quinoa,red quinoa,tricolor quinoa', 'grain', [368, 14.1, 64.2, 6.1, 7, 0, 5, 0.7, 0], 35, [365, 0, 0], 1.2, { g: { cup: 170, tbsp: 10 } }),
  f('quinoa_cooked', 'Cooked Quinoa', 'cooked quinoa', 'grain', [120, 4.4, 21.3, 1.9, 2.8, 0.9, 7, 0.2, 0], 15, [0, 5, 180], 0.6, { g: { cup: 185 } }),
  f('atta', 'Whole Wheat Flour (Atta)', 'atta,wheat flour,whole wheat flour,chapati flour,roti flour,whole wheat atta,gehu ka atta,wholemeal flour,whole meal flour,durum wheat flour,chakki atta,aata', 'grain', [340, 12.1, 69.4, 1.7, 11.4, 0.4, 2, 0.3, 0], 5, [180, 0, 0], 1.6, { al: 'gluten', g: { cup: 120, tbsp: 8, tsp: 2.7 } }),
  f('maida', 'All-Purpose Flour (Maida)', 'maida,all purpose flour,plain flour,refined flour,flour,white flour,ap flour,bread flour,cake flour,self raising flour,plain maida', 'grain', [364, 10.3, 76.3, 1, 2.7, 0.3, 2, 0.2, 0], 5, [180, 0, 0], 1.6, { al: 'gluten', g: { cup: 125, tbsp: 8, tsp: 2.6 } }),
  f('semolina', 'Semolina (Sooji / Rava)', 'sooji,suji,rava,rawa,semolina flour,cream of wheat,fine semolina,bombay rava,upma rava,sooji rava,coarse semolina,durum semolina', 'grain', [360, 12.7, 72.8, 1.1, 3.9, 0.3, 1, 0.2, 0], 6, [180, 0, 0], 1.6, { al: 'gluten', g: { cup: 167, tbsp: 10 } }),
  f('besan', 'Gram Flour (Besan)', 'gram flour,chickpea flour,chana flour,besan flour,garbanzo flour,bengal gram flour', 'grain', [387, 22.4, 57.8, 6.7, 10.8, 10.9, 64, 0.7, 0], 9, [180, 0, 0], 1.8, { g: { cup: 92, tbsp: 6 } }),
  f('rice_flour', 'Rice Flour', 'chawal ka atta,chawal atta,rice powder,ground rice', 'grain', [366, 6, 80, 1.4, 2.4, 0.1, 0, 0.4, 0], 7, [180, 0, 0], 3, { g: { cup: 158, tbsp: 10 } }),
  f('cornstarch', 'Cornstarch (Corn Flour)', 'cornflour,corn flour,corn starch,arrowroot,arrowroot powder,tapioca starch,tapioca flour', 'grain', [381, 0.3, 91.3, 0.1, 0.9, 0, 9, 0, 0], 8, [365, 0, 0], 1.7, { g: { tbsp: 8, cup: 128, tsp: 2.7 } }),
  f('oats', 'Oats', 'rolled oats,oatmeal,oat,quick oats,instant oats,steel cut oats,old fashioned oats,porridge oats,oat flakes,jau,oat flour', 'grain', [389, 16.9, 66.3, 6.9, 10.6, 0, 2, 1.2, 0], 12, [270, 0, 0], 2.5, { al: 'gluten', g: { cup: 80, tbsp: 5 } }),
  f('pasta', 'Pasta', 'spaghetti,linguine,penne,macaroni,fusilli,fettuccine,fettuccini,rigatoni,farfalle,tagliatelle,pasta shells,elbow macaroni,spirelli,vermicelli,seviyan,semiya,lasagna sheets,lasagne,orzo,dry pasta,uncooked pasta,bowtie pasta,cannelloni', 'grain', [371, 13, 74.7, 1.5, 3.2, 2.7, 6, 0.3, 0], 16, [540, 0, 0], 1.6, { al: 'gluten', g: { cup: 100 } }),
  f('pasta_cooked', 'Cooked Pasta', 'cooked pasta,boiled pasta,cooked spaghetti,cooked macaroni,cooked penne,pasta cooked', 'grain', [158, 5.8, 30.9, 0.9, 1.8, 0.6, 1, 0.2, 0], 8, [0, 5, 60], 0.8, { al: 'gluten', g: { cup: 140 } }),
  f('noodles', 'Noodles', 'hakka noodles,wheat noodles,chow mein noodles,chowmein,ramen noodles,instant noodles,maggi,maggi noodles,udon,soba noodles,dried noodles', 'grain', [360, 11, 72, 2, 3, 2, 20, 0.4, 0], 15, [270, 0, 0], 1.6, { al: 'gluten', g: { cup: 100, piece: 75 } }),
  f('rice_noodles', 'Rice Noodles', 'rice vermicelli,rice stick noodles,pad thai noodles,glass noodles,bihon,flat rice noodles', 'grain', [360, 6, 80, 0.6, 1.6, 0, 10, 0.2, 0], 18, [270, 0, 0], 2.5, { g: { cup: 100 } }),
  f('poha', 'Flattened Rice (Poha)', 'flattened rice,beaten rice,aval,avalakki,thick poha,thin poha,rice flakes,poha flakes', 'grain', [346, 6.6, 77.3, 1.2, 2, 0, 5, 0.3, 0], 8, [180, 0, 0], 3, { g: { cup: 100 } }),
  f('bread', 'Bread', 'white bread,brown bread,sandwich bread,bread slice,bread slices,toast,sourdough bread,sourdough,ciabatta bread,ciabatta,whole wheat bread,multigrain bread,loaf bread,pav,bun,buns,burger bun,hot dog bun,baguette,garlic bread,focaccia,bread loaf,slices of bread', 'bakery', [265, 9, 49, 3.2, 2.7, 5, 491, 0.7, 0], 11, [3, 7, 90], 1.3, { al: 'gluten', g: { slice: 28, piece: 30, cup: 45 } }),
  f('roti', 'Roti (Chapati)', 'chapati,chapatti,phulka,rotis,chapatis,tandoori roti,whole wheat roti,flatbread', 'bakery', [297, 9.9, 46, 7.5, 10, 0.5, 120, 1.5, 0], 12, [1, 3, 60], 1.2, { al: 'gluten', g: { piece: 40 } }),
  f('tortilla', 'Tortilla Wrap', 'flour tortilla,tortilla wrap,wrap,wraps,tortillas,burrito wrap,wheat tortilla,tortilla wraps,naan,pita,pita bread,lavash', 'bakery', [304, 8.2, 49, 7.7, 3.5, 2, 650, 2.4, 0], 25, [5, 14, 180], 1.3, { al: 'gluten', g: { piece: 45 } }),
  f('taco_shells', 'Taco Shells', 'taco shell,hard taco shells,corn taco shells,tostada,tostadas,tortilla chips,nachos,corn chips', 'bakery', [467, 7, 62, 21, 7, 1.2, 340, 3.5, 0], 25, [180, 0, 0], 1.5, { g: { piece: 12, cup: 30 }, tip: 'Keep sealed; re-crisp in a warm oven for 3 minutes before filling.' }),
  f('croutons', 'Croutons', 'crouton,garlic croutons,toasted bread cubes,bread cubes,seasoned croutons', 'bakery', [407, 11.9, 73.5, 5.9, 4.9, 6.1, 698, 1.2, 0], 25, [90, 0, 0], 1.4, { al: 'gluten', g: { cup: 30 } }),
  f('breadcrumbs', 'Breadcrumbs', 'bread crumbs,panko,panko breadcrumbs,dry breadcrumbs,breadcrumb,bread crumb', 'bakery', [395, 13.4, 72, 5.3, 4.5, 6.2, 732, 1.2, 0], 15, [180, 0, 0], 1.3, { al: 'gluten', g: { cup: 108, tbsp: 7 } }),
  f('ragi', 'Finger Millet (Ragi)', 'finger millet,ragi flour,nachni,ragi atta,finger millet flour,mandua,nachni flour', 'grain', [336, 7.3, 72, 1.3, 11.5, 0, 11, 0.2, 0], 7, [180, 0, 0], 1.2, { g: { cup: 120 } }),
  f('jowar', 'Sorghum (Jowar)', 'sorghum,jowar flour,jwari,jowar atta,sorghum flour,white millet,milo', 'grain', [349, 10.4, 72.6, 1.9, 9.7, 2.5, 2, 0.3, 0], 6, [180, 0, 0], 1.2, { g: { cup: 140 } }),
  f('bajra', 'Pearl Millet (Bajra)', 'pearl millet,bajra flour,bajri,bajra atta,pearl millet flour', 'grain', [361, 11.6, 67.5, 5, 11.5, 1, 5, 0.9, 0], 6, [180, 0, 0], 1.2, { g: { cup: 140 } }),
  f('granola', 'Granola', 'muesli,granola cereal,oat granola,breakfast cereal,cereal', 'grain', [471, 10, 64, 20, 5.3, 25, 26, 3.7, 0], 40, [180, 0, 0], 2.5, { al: 'gluten,tree_nuts', g: { cup: 120, tbsp: 7.5 }, tip: 'Brands vary - most contain oats (gluten) and nuts; check the label.' }),
  f('sabudana', 'Sago (Sabudana)', 'tapioca pearls,sago,sabudana pearls,sago pearls,saggubiyyam,javvarisi,tapioca', 'grain', [358, 0.2, 88.7, 0.02, 0.9, 0, 1, 0, 0], 8, [365, 0, 0], 1.3, { g: { cup: 152 } }),
  f('makhana', 'Fox Nuts (Makhana)', 'fox nuts,fox nut,lotus seeds,phool makhana,lotus seed,euryale seeds,puffed lotus seeds,makhane', 'nut_seed', [347, 9.7, 76.9, 0.1, 14.5, 0, 1, 0, 0], 70, [180, 0, 0], 1, { g: { cup: 30 } }),
  // Fried besan / lentil snacks (Haldiram-style bhujia, sev, chivda). Tagged conservatively: mixes often carry peanuts and wheat flour.
  f('namkeen', 'Namkeen (Bhujia / Sev)', 'bhujia,aloo bhujia,bikaneri bhujia,moong dal bhujia,bhujia sev,ratlami sev,sev,farsan,chivda,chivdo,indian snack mix,savoury snack', 'other', [570, 13, 44, 38, 7, 2, 950, 9, 0], 30, [120, 0, 0], 2, { al: 'peanuts,gluten', g: { cup: 60, tbsp: 4 }, aisle: 'Snacks & Beverages', tip: 'Keep the pack tightly sealed in a cool, dry place; fried snacks go stale and rancid once opened. Many mixes contain peanuts and wheat, so check the label.' }),

  // ---------------------------------------------------------------- PULSES, SOY, PEANUTS
  f('toor_dal', 'Toor Dal (Pigeon Pea)', 'arhar dal,tur dal,pigeon peas,split pigeon peas,toor,arhar,tuvar dal,tuar dal,pigeon pea,toovar dal,red gram,red gram dal', 'legume', [335, 22.3, 62.7, 1.7, 15, 2.5, 17, 0.4, 0], 16, [365, 0, 0], 1.8, { g: { cup: 200, tbsp: 12 } }),
  f('moong_dal', 'Moong Dal (Mung Bean)', 'yellow moong dal,mung dal,moong,green gram,split green gram,mung beans,moong beans,whole moong,sabut moong,green moong,split moong dal,mung bean,dhuli moong dal,chilka moong dal', 'legume', [347, 24, 62.6, 1.2, 16.3, 6.6, 15, 0.3, 0], 12, [365, 0, 0], 1.8, { g: { cup: 200, tbsp: 12 } }),
  f('chana_dal', 'Chana Dal (Split Bengal Gram)', 'bengal gram dal,split chickpeas,split bengal gram,channa dal,chana dal split,kala chana dal,gram dal', 'legume', [372, 20.8, 59.8, 5.6, 10.8, 10.7, 60, 0.6, 0], 10, [365, 0, 0], 1.8, { g: { cup: 200, tbsp: 12 } }),
  f('lentils', 'Red Lentils (Masoor Dal)', 'red lentils,masoor,masur dal,lentil,red lentil,split red lentils,orange lentils,dal,lal masoor,whole masoor,brown lentils,green lentils,puy lentils,yellow lentils,masoor dal', 'legume', [352, 24.6, 63.4, 1.1, 10.7, 2, 6, 0.15, 0], 10, [365, 0, 0], 1.8, { g: { cup: 192, tbsp: 12 } }),
  f('urad_dal', 'Urad Dal (Black Gram)', 'black gram,black gram dal,split black gram,urad,urd dal,white urad dal,whole urad,black lentils,maa ki dal,kali dal,matpe beans,black matpe', 'legume', [341, 25.2, 59, 1.6, 18.3, 0, 38, 0.3, 0], 13, [365, 0, 0], 1.8, { g: { cup: 200, tbsp: 12 } }),
  f('kidney_beans', 'Kidney Beans (Rajma)', 'rajma,kidney beans,red kidney beans,rajmah,rajma beans,dried kidney beans,red beans,dark red kidney beans,pinto beans,black beans,black bean,navy beans,white beans,cannellini beans,cannellini,haricot beans,lima beans,butter beans', 'legume', [333, 23.6, 60, 0.8, 24.9, 2.2, 24, 0.1, 0], 14, [365, 0, 0], 1.8, { g: { cup: 184, tbsp: 11.5 }, tip: 'Soak 8 hours and boil hard for 10 minutes before simmering - raw kidney beans are toxic.' }),
  f('kidney_beans_cooked', 'Cooked Kidney Beans', 'cooked kidney beans,canned kidney beans,boiled rajma,cooked rajma,canned beans,tinned beans,boiled kidney beans,cooked beans,canned black beans', 'legume', [127, 8.7, 22.8, 0.5, 6.4, 0.3, 1, 0.07, 0], 8, [0, 5, 180], 1, { g: { cup: 177 } }),
  f('chickpeas', 'Chickpeas (Kabuli Chana)', 'chana,kabuli chana,chole,chhole,garbanzo beans,garbanzo,white chickpeas,kala chana,black chickpeas,bengal gram,whole chana,safed chana,dried chickpeas,desi chana,black chana,chickpea', 'legume', [364, 19.3, 60.7, 6, 17.4, 10.7, 24, 0.6, 0], 11, [365, 0, 0], 1.8, { g: { cup: 200, tbsp: 12.5 } }),
  f('chickpeas_cooked', 'Cooked Chickpeas', 'cooked chickpeas,canned chickpeas,boiled chickpeas,boiled chana,cooked chana,tinned chickpeas,cooked garbanzo beans,canned garbanzo beans,chickpeas canned,cooked chole,boiled chole', 'legume', [164, 8.9, 27.4, 2.6, 7.6, 4.8, 7, 0.3, 0], 8, [0, 5, 180], 1, { g: { cup: 164 } }),
  f('lentils_cooked', 'Cooked Lentils', 'cooked lentils,cooked dal,boiled lentils,boiled dal,cooked masoor,dal cooked,cooked toor dal,cooked moong dal,cooked red lentils,canned lentils', 'legume', [116, 9, 20.1, 0.4, 7.9, 1.8, 2, 0.1, 0], 6, [0, 5, 180], 1, { g: { cup: 198 } }),
  f('soya_chunks', 'Soya Chunks', 'soy chunks,soya nuggets,soy nuggets,nutrela,meal maker,mealmaker,textured vegetable protein,tvp,textured soy protein,soya granules,soy granules,soya bari,soya wadi,soya chunk', 'legume', [345, 52, 33, 0.5, 13, 0, 20, 0.1, 0], 17, [365, 0, 0], 1.2, { al: 'soy', g: { cup: 60 } }),
  f('tofu', 'Tofu', 'bean curd,firm tofu,silken tofu,soy paneer,tofu cubes,extra firm tofu,soya paneer,pressed tofu,tofu block,fried tofu', 'legume', [76, 8.1, 1.9, 4.8, 0.3, 0.6, 7, 0.7, 0], 25, [0, 7, 150], 3.2, { al: 'soy', g: { piece: 85, cup: 252 }, aisle: 'Dairy & Eggs', tip: 'Keep submerged in fresh water in the fridge, changing it daily; use within 4 days of opening.' }),
  f('peanuts', 'Peanuts', 'groundnuts,groundnut,moongphali,mungfali,peanut,roasted peanuts,raw peanuts,monkey nuts,shelled peanuts,singdana,verkadalai', 'nut_seed', [567, 25.8, 16.1, 49.2, 8.5, 4.7, 18, 6.8, 0], 12, [180, 0, 0], 1.2, { al: 'peanuts', g: { cup: 146, tbsp: 9 } }),
  f('peanut_butter', 'Peanut Butter', 'peanut butter spread,creamy peanut butter,crunchy peanut butter,natural peanut butter,pb,groundnut butter', 'nut_seed', [588, 25, 20, 50, 6, 9, 426, 10, 0], 40, [180, 90, 0], 2.5, { al: 'peanuts', g: { tbsp: 16, cup: 258, tsp: 5.3 }, aisle: 'Oils & Condiments' }),

  // ---------------------------------------------------------------- NUTS, SEEDS, PLANT MILKS
  f('almond', 'Almonds', 'almonds,badam,almond nuts,sliced almonds,blanched almonds,raw almonds,soaked almonds,almond flakes,almond slivers,ground almonds,almond flour,almond meal', 'nut_seed', [579, 21.2, 21.6, 49.9, 12.5, 4.4, 1, 3.8, 0], 85, [180, 365, 0], 0.4, { al: 'tree_nuts', g: { cup: 143, tbsp: 9, piece: 1.2 } }),
  f('cashew', 'Cashews', 'cashews,kaju,cashew nuts,cashew nut,raw cashews,roasted cashews,cashew pieces,kaju pieces,cashew paste', 'nut_seed', [553, 18.2, 30.2, 43.9, 3.3, 5.9, 12, 7.8, 0], 85, [180, 365, 0], 0.4, { al: 'tree_nuts', g: { cup: 137, tbsp: 9, piece: 1.5 } }),
  f('walnut', 'Walnuts', 'walnuts,akhrot,walnut halves,walnut kernels,chopped walnuts,walnut pieces,english walnuts', 'nut_seed', [654, 15.2, 13.7, 65.2, 6.7, 2.6, 2, 6.1, 0], 100, [180, 365, 0], 0.4, { al: 'tree_nuts', g: { cup: 117, tbsp: 7.5 } }),
  f('pistachio', 'Pistachios', 'pistachios,pista,pistachio nuts,shelled pistachios,pistachio kernels,unsalted pistachios', 'nut_seed', [560, 20.2, 27.2, 45.3, 10.6, 7.7, 1, 5.9, 0], 110, [180, 365, 0], 0.4, { al: 'tree_nuts', g: { cup: 123, tbsp: 8 } }),
  f('sesame_seeds', 'Sesame Seeds (Til)', 'sesame,til,white sesame,black sesame,sesame seed,toasted sesame seeds,roasted sesame seeds,safed til,kala til,gingelly seeds,gingelly,benne seeds', 'nut_seed', [573, 17.7, 23.5, 49.7, 11.8, 0.3, 11, 7, 0], 20, [365, 0, 0], 1, { al: 'sesame', g: { tbsp: 9, tsp: 3, cup: 144 } }),
  f('chia_seeds', 'Chia Seeds', 'chia,chia seed', 'nut_seed', [486, 16.5, 42.1, 30.7, 34.4, 0, 16, 3.3, 0], 30, [540, 0, 0], 1, { g: { tbsp: 12, tsp: 4, cup: 170 } }),
  f('flax_seeds', 'Flax Seeds (Alsi)', 'flaxseed,flaxseeds,alsi,linseed,linseeds,flax seed,ground flaxseed,flax meal,alsi seeds,flax', 'nut_seed', [534, 18.3, 28.9, 42.2, 27.3, 1.6, 30, 3.7, 0], 12, [365, 0, 0], 0.9, { g: { tbsp: 10, cup: 168 }, tip: 'Grind just before use and refrigerate ground flax - it oxidises quickly.' }),
  f('sunflower_seeds', 'Sunflower Seeds', 'sunflower seed,surajmukhi seeds,sunflower kernels,sunflower seeds hulled,sunflower', 'nut_seed', [584, 20.8, 20, 51.5, 8.6, 2.6, 9, 4.5, 0], 20, [180, 0, 0], 0.9, { g: { tbsp: 9, cup: 140 } }),
  f('pumpkin_seeds', 'Pumpkin Seeds', 'pepitas,pumpkin seed,kaddu seeds,magaz,melon seeds,char magaz,charmagaz,watermelon seeds,pumpkin kernels', 'nut_seed', [559, 30.2, 10.7, 49, 6, 1.4, 7, 8.7, 0], 50, [180, 0, 0], 0.9, { g: { tbsp: 9, cup: 129 } }),
  f('tahini', 'Tahini', 'sesame paste,tahina,sesame butter,tahini paste,til paste', 'nut_seed', [595, 17, 21.2, 53.8, 9.3, 0.5, 115, 7.5, 0], 50, [180, 180, 0], 1, { al: 'sesame', g: { tbsp: 15, tsp: 5, cup: 240 }, aisle: 'Oils & Condiments' }),
  f('almond_milk', 'Almond Milk', 'unsweetened almond milk,almond drink,almond beverage,vanilla almond milk,almondmilk', 'beverage', [17, 0.6, 0.6, 1.1, 0.2, 0, 60, 0.1, 0], 15, [180, 7, 0], 0.7, { al: 'tree_nuts', d: 1, g: { cup: 240 } }),
  f('soy_milk', 'Soy Milk', 'soya milk,soymilk,unsweetened soy milk,soy drink,soya drink,soy beverage', 'beverage', [33, 2.9, 1.7, 1.6, 0.4, 0.4, 51, 0.2, 0], 8, [180, 7, 0], 1, { al: 'soy', d: 1.03, g: { cup: 245 } }),
  f('oat_milk', 'Oat Milk', 'oat drink,oat beverage,oatmilk,oat milk unsweetened', 'beverage', [45, 1, 6.7, 1.5, 0.8, 3.5, 40, 0.2, 0], 12, [180, 7, 0], 0.9, { al: 'gluten', d: 1.03, g: { cup: 245 } }),

  // ---------------------------------------------------------------- SPICES, BAKING, FLAVOURINGS
  f('cumin', 'Cumin (Jeera)', 'cumin seeds,jeera,zeera,cumin powder,ground cumin,jeera powder,cumin seed,roasted cumin,roasted jeera powder,whole cumin', 'spice_herb', [375, 17.8, 44.2, 22.3, 10.5, 2.3, 168, 1.5, 0], 55, [730, 0, 0], 2, { g: { tsp: 2.1, tbsp: 6.3, pinch: 0.3 } }),
  f('turmeric', 'Turmeric (Haldi)', 'turmeric powder,haldi,haldi powder,ground turmeric,turmeric,tumeric,haldee', 'spice_herb', [354, 7.8, 64.9, 9.9, 21, 3.2, 38, 3.1, 0], 30, [730, 0, 0], 2, { g: { tsp: 3, tbsp: 9, pinch: 0.3 } }),
  f('coriander_powder', 'Coriander Powder (Dhania)', 'dhania powder,dhaniya powder,coriander seeds,ground coriander,whole coriander,coriander seed,coriander seed powder,dry coriander', 'spice_herb', [298, 12.4, 55, 17.8, 41.9, 0, 35, 1, 0], 22, [730, 0, 0], 2, { g: { tsp: 1.8, tbsp: 5.4 } }),
  f('chili_powder', 'Red Chili Powder', 'chili powder,chilli powder,red chilli powder,lal mirch,red chili,red chilli,cayenne,cayenne pepper,kashmiri chilli,kashmiri chili,kashmiri red chilli powder,kashmiri mirch,deggi mirch,red pepper flakes,chili flakes,chilli flakes,crushed red pepper,red chili flakes,dried red chilli,dried red chili,sukhi lal mirch,byadgi chilli,mirchi powder,pepper flakes', 'spice_herb', [282, 12, 56.6, 14.3, 34.8, 10.3, 30, 2.5, 0], 40, [730, 0, 0], 2, { g: { tsp: 2.6, tbsp: 7.8, pinch: 0.3 } }),
  f('garam_masala', 'Garam Masala', 'masala,biryani masala,chana masala,chole masala,sabzi masala,pav bhaji masala,kitchen king masala,meat masala,chicken masala,curry masala,sambar powder,sambar masala,rasam powder,tandoori masala,tikka masala,tikka masala powder,mixed spice,five spice,chinese five spice,panch phoron,spice mix,spice blend,all spice,allspice,mixed spices,rajma masala,paneer masala,egg curry masala,fish masala,punjabi garam masala,chaat masala', 'spice_herb', [330, 12, 56, 12, 30, 2, 50, 2, 0], 70, [730, 0, 0], 2, { g: { tsp: 2, tbsp: 6, pinch: 0.3 } }),
  f('black_pepper', 'Black Pepper', 'pepper,black peppercorns,peppercorn,peppercorns,ground black pepper,freshly ground black pepper,kali mirch,kalimirch,white pepper,pepper powder,crushed black pepper,cracked pepper,black pepper powder,whole pepper', 'spice_herb', [251, 10.4, 64, 3.3, 25.3, 0.6, 20, 1.4, 0], 80, [730, 0, 0], 2, { g: { tsp: 2.3, tbsp: 6.9, pinch: 0.3 } }),
  f('cinnamon', 'Cinnamon (Dalchini)', 'dalchini,cinnamon stick,cinnamon sticks,cinnamon powder,ground cinnamon,cassia,cassia bark,dalchini powder,cinnamon bark', 'spice_herb', [247, 4, 80.6, 1.2, 53.1, 2.2, 10, 0.3, 0], 80, [730, 0, 0], 2, { g: { tsp: 2.6, tbsp: 7.8, piece: 3 } }),
  f('cardamom', 'Cardamom (Elaichi)', 'elaichi,cardamom powder,green cardamom,cardamom pods,ground cardamom,elachi,choti elaichi,cardamon,cardamom seeds,black cardamom,badi elaichi,elaichi powder,cardamom pod', 'spice_herb', [311, 10.8, 68.5, 6.7, 28, 0, 18, 0.7, 0], 220, [730, 0, 0], 2, { g: { tsp: 2, tbsp: 6, piece: 0.2 } }),
  f('cloves', 'Cloves (Laung)', 'clove,laung,lavang,whole cloves,ground cloves,clove powder,cloves whole', 'spice_herb', [274, 6, 65.5, 13, 33.9, 2.4, 277, 3.9, 0], 100, [730, 0, 0], 2, { g: { tsp: 2.1, piece: 0.15 } }),
  f('bay_leaf', 'Bay Leaf (Tej Patta)', 'bay leaves,tej patta,tejpatta,tej pata,laurel leaf,laurel,dried bay leaf,indian bay leaf,tejpat', 'spice_herb', [313, 7.6, 75, 8.4, 26.3, 0, 23, 2.3, 0], 30, [730, 0, 0], 2, { g: { piece: 0.3, tsp: 0.6 } }),
  f('mustard_seeds', 'Mustard Seeds (Rai)', 'rai,sarson,mustard,mustard seed,black mustard seeds,yellow mustard seeds,brown mustard seeds,rai dana,sarso,sarson seeds,whole mustard seeds,mustard powder,ground mustard', 'spice_herb', [508, 26.1, 28.1, 36.2, 12.2, 6.8, 13, 2, 0], 15, [730, 0, 0], 2, { al: 'mustard', g: { tsp: 3.3, tbsp: 10 } }),
  f('fenugreek_seeds', 'Fenugreek Seeds (Methi Dana)', 'methi seeds,methi dana,fenugreek,fenugreek seed,methi daana,menthulu', 'spice_herb', [323, 23, 58.4, 6.4, 24.6, 0, 67, 1.5, 0], 20, [730, 0, 0], 2, { g: { tsp: 3.7, tbsp: 11 } }),
  // DRIED fenugreek leaves: a finishing spice (1 tbsp ~ 1.5 g), not the fresh vegetable (fenugreek_leaves, sold by the bunch).
  f('kasuri_methi', 'Kasuri Methi (Dried Fenugreek Leaves)', 'kasuri methi,kasoori methi,kasuri methi leaves,dried fenugreek leaves,dried fenugreek leaf,dried fenugreek,dry methi,dried methi,dry fenugreek leaves', 'spice_herb', [285, 25, 48, 5, 24, 2, 150, 1, 0], 120, [540, 0, 0], 1.5, { g: { tbsp: 1.5, tsp: 0.5, pinch: 0.3, cup: 20 }, tip: 'Airtight jar away from heat and light. Crush between your palms before adding at the end of cooking; it loses aroma after about a year.' }),
  f('hing', 'Asafoetida (Hing)', 'asafoetida,asafetida,heeng,hing powder,compounded asafoetida', 'spice_herb', [297, 4, 67.8, 1.1, 4, 0, 100, 0.5, 0], 80, [730, 0, 0], 2, { g: { pinch: 0.3, tsp: 3 }, tip: 'Many brands are compounded with wheat flour - check the label if you avoid gluten. Keep in an airtight jar; the aroma is strong.' }),
  f('salt', 'Salt', 'table salt,sea salt,rock salt,sendha namak,kala namak,black salt,iodised salt,iodized salt,namak,himalayan salt,pink salt,kosher salt,salt to taste,pinch of salt,nimak,saindha salt', 'spice_herb', [0, 0, 0, 0, 0, 0, 38758, 0, 0], 2.5, [1825, 0, 0], 0.1, { g: { tsp: 6, tbsp: 18, pinch: 0.4 }, tip: 'Keep dry - it never spoils.' }),
  f('sugar', 'Sugar', 'white sugar,granulated sugar,caster sugar,castor sugar,cheeni,chini,sugar granules,refined sugar,cane sugar,table sugar,superfine sugar', 'sweetener', [387, 0, 100, 0, 0, 99.8, 1, 0, 0], 4.5, [1825, 0, 0], 3.2, { g: { tsp: 4.2, tbsp: 12.5, cup: 200 } }),
  f('paprika', 'Paprika', 'paprika powder,smoked paprika,sweet paprika,hungarian paprika,red paprika', 'spice_herb', [282, 14.1, 54, 12.9, 34.9, 10.3, 68, 2.1, 0], 60, [730, 0, 0], 2, { g: { tsp: 2.3, tbsp: 6.9 } }),
  f('oregano', 'Oregano & Mixed Herbs', 'dried oregano,oregano leaves,italian seasoning,mixed herbs,dried herbs,herbs de provence,pizza seasoning,oregano flakes,dried mixed herbs,pizza oregano,italian herbs,mixed italian herbs', 'spice_herb', [265, 9, 68.9, 4.3, 42.5, 4.1, 25, 1.6, 0], 60, [730, 0, 0], 2, { g: { tsp: 1, tbsp: 3 } }),
  f('thyme', 'Thyme', 'dried thyme,thyme leaves,fresh thyme,thyme sprigs,thyme sprig', 'spice_herb', [276, 9.1, 63.9, 7.4, 37, 1.7, 55, 2.7, 0], 70, [730, 0, 0], 2, { g: { tsp: 1, tbsp: 3 } }),
  f('rosemary', 'Rosemary', 'dried rosemary,rosemary leaves,fresh rosemary,rosemary sprigs,rosemary sprig', 'spice_herb', [331, 4.9, 64.1, 15.2, 42.6, 0, 50, 7.4, 0], 70, [730, 0, 0], 2, { g: { tsp: 1.2, tbsp: 3.6 } }),
  f('ginger_powder', 'Dry Ginger Powder (Sonth)', 'sonth,saunth,dry ginger,dried ginger,ground ginger,dry ginger powder,sonth powder,adrak powder', 'spice_herb', [335, 9, 71.6, 4.2, 14.1, 3.4, 27, 2.6, 0], 30, [730, 0, 0], 2, { f: 'root', g: { tsp: 1.8, tbsp: 5.4 } }),
  f('garlic_powder', 'Garlic Powder', 'lehsun powder,dried garlic,garlic granules,dehydrated garlic,garlic flakes,granulated garlic,lahsun powder', 'spice_herb', [331, 16.6, 72.7, 0.7, 9, 2.4, 60, 0.2, 0], 35, [730, 0, 0], 2, { f: 'root', g: { tsp: 3.1, tbsp: 9.3 } }),
  f('onion_powder', 'Onion Powder', 'dried onion,onion granules,dehydrated onion,onion flakes,pyaz powder,dried onion flakes', 'spice_herb', [341, 10.4, 79.1, 1, 15.2, 6.6, 73, 0.2, 0], 30, [730, 0, 0], 2, { f: 'root', g: { tsp: 2.4, tbsp: 7.2 } }),
  f('nutmeg', 'Nutmeg (Jaiphal)', 'jaiphal,nutmeg powder,ground nutmeg,grated nutmeg,jayphal,mace,javitri,jaiphal powder', 'spice_herb', [525, 5.8, 49.3, 36.3, 20.8, 28.5, 16, 25.9, 0], 150, [730, 0, 0], 2, { g: { tsp: 2.2, piece: 7, pinch: 0.2 } }),
  f('saffron', 'Saffron (Kesar)', 'kesar,zafran,saffron threads,saffron strands,kesar strands,kashmiri saffron,pinch of saffron', 'spice_herb', [310, 11.4, 65.4, 5.9, 3.9, 0, 148, 1.6, 0], 25000, [730, 0, 0], 2, { g: { pinch: 0.1, tsp: 0.7 }, tip: 'Keep in a dark airtight tin; soak threads in warm milk 10 minutes before use.' }),
  f('curry_powder', 'Curry Powder', 'madras curry powder,curry masala powder,yellow curry powder,mild curry powder,hot curry powder,curry spice', 'spice_herb', [325, 14.3, 55.8, 14, 53.2, 2.8, 52, 2.2, 0], 40, [730, 0, 0], 2, { g: { tsp: 2, tbsp: 6 } }),
  f('taco_seasoning', 'Taco Seasoning', 'taco spice,taco spice mix,fajita seasoning,taco mix,taco seasoning mix,burrito seasoning,mexican seasoning,chili seasoning', 'spice_herb', [290, 8, 55, 8, 20, 6, 4900, 1.5, 0], 80, [730, 0, 0], 2, { g: { tbsp: 8, tsp: 2.7 } }),
  f('green_curry_paste', 'Green Curry Paste', 'thai green curry paste,green curry,thai curry paste,red curry paste,thai red curry paste,yellow curry paste,panang curry paste', 'condiment', [90, 2, 12, 4, 2.5, 5, 2400, 2.5, 0], 50, [365, 30, 0], 2, { al: 'crustaceans', f: 'seafood', g: { tbsp: 16, tsp: 5.3 }, tip: 'Authentic Thai paste contains shrimp paste - look for a vegan label if needed. Refrigerate after opening.' }),
  f('vanilla_extract', 'Vanilla Extract', 'vanilla,vanilla essence,vanilla essence extract,pure vanilla extract,vanilla flavoring,vanilla flavouring,vanilla bean paste,vanilla paste,vanila essence', 'spice_herb', [288, 0.1, 12.7, 0.1, 0, 12.7, 9, 0, 0], 120, [1095, 0, 0], 4, { d: 0.88, g: { tsp: 4.2, tbsp: 12.6 } }),
  f('baking_powder', 'Baking Powder', 'baking pwd,raising agent,double acting baking powder', 'other', [53, 0, 27.7, 0, 0.2, 0, 10600, 0, 0], 25, [540, 0, 0], 1, { g: { tsp: 4.6, tbsp: 13.8 }, aisle: 'Oils & Condiments', tip: 'Keep dry; test freshness by dropping a pinch in hot water - it should fizz.' }),
  f('baking_soda', 'Baking Soda', 'bicarbonate of soda,sodium bicarbonate,cooking soda,bicarb,bicarb soda,khane ka soda,meetha soda,soda bicarbonate', 'other', [0, 0, 0, 0, 0, 0, 27360, 0, 0], 8, [1095, 0, 0], 1, { g: { tsp: 4.6 }, aisle: 'Oils & Condiments' }),
  f('yeast', 'Yeast', 'active dry yeast,instant yeast,dry yeast,baking yeast,bakers yeast,fresh yeast,nutritional yeast,yeast flakes', 'other', [325, 40.4, 41.2, 7.6, 26.9, 0, 51, 1.2, 0], 80, [365, 120, 365], 1, { g: { tsp: 3, tbsp: 9, piece: 7 }, aisle: 'Oils & Condiments', tip: 'Keep sachets cool; once opened store in the fridge or freezer.' }),
  f('cocoa_powder', 'Cocoa Powder', 'cocoa,unsweetened cocoa,unsweetened cocoa powder,cacao powder,cacao,baking cocoa,dutch cocoa', 'sweetener', [228, 19.6, 57.9, 13.7, 33.2, 1.8, 21, 8.1, 0], 80, [730, 0, 0], 46.7, { g: { tbsp: 5.4, tsp: 1.8, cup: 86 }, aisle: 'Oils & Condiments' }),
  f('dark_chocolate', 'Dark Chocolate', 'chocolate,chocolate chips,chocolate chip,semi sweet chocolate,semisweet chocolate,bittersweet chocolate,cooking chocolate,dark chocolate chips,dark chocolate chunks,70 dark chocolate,bitter chocolate,chocolate bar,milk chocolate,compound chocolate', 'sweetener', [598, 7.8, 45.9, 42.6, 10.9, 24, 20, 24.5, 3], 100, [365, 0, 0], 46.7, { al: 'milk,soy', g: { cup: 170, tbsp: 11, piece: 10 }, aisle: 'Snacks & Beverages', tip: 'Cool, dry place away from strong smells; many dark chocolates are dairy-free but check the label.' }),
  f('ginger_garlic_paste', 'Ginger-Garlic Paste', 'adrak lehsun paste,ginger and garlic paste,garlic ginger paste,gg paste,ginger garlic', 'condiment', [100, 3.5, 22, 0.6, 2, 2, 1500, 0.1, 0], 15, [180, 30, 180], 0.5, { f: 'root', g: { tsp: 5, tbsp: 15 }, tip: 'Refrigerate after opening with a thin film of oil on top; freeze in ice-cube trays for longer.' }),

  // ---------------------------------------------------------------- OILS & FATS
  f('olive_oil', 'Olive Oil', 'extra virgin olive oil,evoo,virgin olive oil,light olive oil,pure olive oil,olive oil extra virgin,cooking olive oil', 'oil_fat', [884, 0, 0, 100, 0, 0, 2, 13.8, 0], 49, [730, 0, 0], 5.4, { d: 0.91, g: { tbsp: 13.5, tsp: 4.5, cup: 216 } }),
  f('vegetable_oil', 'Vegetable Oil', 'oil,cooking oil,refined oil,sunflower oil,canola oil,rapeseed oil,rice bran oil,corn oil,soybean oil,soya oil,refined sunflower oil,safflower oil,palm oil,salad oil,neutral oil,oil for frying,oil for cooking,tel', 'oil_fat', [884, 0, 0, 100, 0, 0, 0, 10.3, 0], 16, [365, 0, 0], 3.6, { d: 0.92, g: { tbsp: 13.6, tsp: 4.5, cup: 218 } }),
  f('mustard_oil', 'Mustard Oil', 'sarson ka tel,sarson oil,kachi ghani mustard oil,kachi ghani oil,cold pressed mustard oil,sarson tel', 'oil_fat', [884, 0, 0, 100, 0, 0, 0, 11.6, 0], 18, [365, 0, 0], 3.8, { al: 'mustard', d: 0.91, g: { tbsp: 13.6, tsp: 4.5 } }),
  f('coconut_oil', 'Coconut Oil', 'virgin coconut oil,nariyal tel,nariyal ka tel,cold pressed coconut oil,refined coconut oil,copra oil', 'oil_fat', [892, 0, 0, 99.1, 0, 0, 0, 82.5, 0], 35, [730, 0, 0], 4, { d: 0.92, g: { tbsp: 13.6, tsp: 4.5 } }),
  f('sesame_oil', 'Sesame Oil', 'toasted sesame oil,gingelly oil,til oil,til ka tel,nuvvula nune,nallennai,dark sesame oil', 'oil_fat', [884, 0, 0, 100, 0, 0, 0, 14.2, 0], 40, [365, 0, 0], 3.6, { al: 'sesame', d: 0.92, g: { tbsp: 13.6, tsp: 4.5 } }),
  f('groundnut_oil', 'Groundnut Oil', 'peanut oil,moongphali tel,singdana tel,arachis oil,peanut cooking oil,groundnut cooking oil', 'oil_fat', [884, 0, 0, 100, 0, 0, 0, 16.9, 0], 22, [365, 0, 0], 3.2, { al: 'peanuts', d: 0.92, g: { tbsp: 13.6, tsp: 4.5 } }),

  // ---------------------------------------------------------------- SWEETENERS
  f('brown_sugar', 'Brown Sugar', 'light brown sugar,dark brown sugar,demerara sugar,muscovado,muscovado sugar,raw sugar,turbinado,turbinado sugar,golden sugar', 'sweetener', [380, 0.1, 98.1, 0, 0, 97, 28, 0, 0], 8, [1825, 0, 0], 3.2, { g: { tbsp: 13.8, tsp: 4.6, cup: 213 } }),
  f('jaggery', 'Jaggery (Gur)', 'gur,gud,jaggery powder,desi gur,palm jaggery,gur powder,jaggery block,grated jaggery,date jaggery,nolen gur,vellam,bella', 'sweetener', [383, 0.4, 98, 0.1, 0, 85, 30, 0, 0], 8, [180, 0, 0], 2, { g: { tbsp: 15, tsp: 5, cup: 200, piece: 20 } }),
  f('honey', 'Honey', 'shahad,shehad,madhu,raw honey,pure honey,organic honey,manuka honey', 'sweetener', [304, 0.3, 82.4, 0, 0.2, 82.1, 4, 0, 0], 50, [1095, 0, 0], 1.5, { f: 'animal', d: 1.42, g: { tbsp: 21, tsp: 7, cup: 340 }, tip: 'Never refrigerate; crystallised honey can be warmed gently. Not suitable for babies under 1 year.' }),
  f('maple_syrup', 'Maple Syrup', 'pure maple syrup,maple,golden syrup,agave syrup,agave,agave nectar,date syrup,corn syrup,syrup,pancake syrup,sugar syrup', 'sweetener', [260, 0, 67, 0.1, 0, 60.5, 12, 0, 0], 150, [730, 180, 0], 2, { d: 1.33, g: { tbsp: 20, tsp: 6.7, cup: 315 } }),
  f('icing_sugar', 'Icing Sugar', 'powdered sugar,confectioners sugar,confectionery sugar,10x sugar,pisi hui cheeni,boora,bura,boora sugar,sugar powder', 'sweetener', [389, 0, 99.8, 0, 0, 97.8, 2, 0, 0], 7, [1825, 0, 0], 3.2, { g: { cup: 120, tbsp: 7.5, tsp: 2.5 } }),

  // ---------------------------------------------------------------- SAUCES, CONDIMENTS, STOCKS
  f('soy_sauce', 'Soy Sauce', 'soya sauce,dark soy sauce,light soy sauce,tamari,shoyu,low sodium soy sauce,kikkoman,chinese soy sauce,dark soya sauce', 'condiment', [53, 8.1, 4.9, 0.6, 0.8, 0.4, 5493, 0.1, 0], 32, [730, 365, 0], 1, { al: 'soy,gluten', d: 1.2, g: { tbsp: 18, tsp: 6, cup: 288 } }),
  f('vinegar', 'Vinegar', 'white vinegar,apple cider vinegar,cider vinegar,rice vinegar,rice wine vinegar,sirka,synthetic vinegar,distilled vinegar,white wine vinegar,red wine vinegar,malt vinegar,coconut vinegar,acv,apple vinegar', 'condiment', [18, 0, 0.04, 0, 0, 0.04, 2, 0, 0], 6, [1095, 0, 0], 1, { d: 1.01, g: { tbsp: 15, tsp: 5 } }),
  f('balsamic', 'Balsamic Vinegar / Glaze', 'balsamic glaze,balsamic,balsamic reduction,aged balsamic,balsamic vinegar of modena,balsamic dressing,balsamic vinegar', 'condiment', [120, 0.5, 28, 0, 0, 24, 25, 0, 0], 60, [1095, 0, 0], 1, { al: 'sulphites', d: 1.2, g: { tbsp: 20, tsp: 6.7 } }),
  f('ketchup', 'Tomato Ketchup', 'tomato ketchup,catsup,tomato catsup,kissan ketchup,ketch up', 'condiment', [101, 1, 25.8, 0.1, 0.3, 21.3, 907, 0, 0], 12, [365, 90, 0], 1.5, { d: 1.1, g: { tbsp: 17, tsp: 5.7, cup: 240 } }),
  f('mayonnaise', 'Mayonnaise', 'mayo,mayonaise,garlic mayo,aioli', 'condiment', [680, 1, 0.6, 75, 0, 0.6, 635, 12, 42], 25, [180, 60, 0], 3, { al: 'eggs', f: 'egg', d: 0.91, g: { tbsp: 14, tsp: 4.6, cup: 220 }, tip: 'Refrigerate after opening and use within 2 months. Eggless versions exist - check the label.' }),
  f('prepared_mustard', 'Prepared Mustard', 'dijon mustard,yellow mustard,mustard sauce,kasundi,english mustard,wholegrain mustard,mustard paste,american mustard,honey mustard,prepared mustard', 'condiment', [66, 4.4, 5.8, 4, 3.3, 0.9, 1135, 0.3, 0], 20, [365, 90, 0], 1.5, { al: 'mustard', g: { tsp: 5, tbsp: 15 } }),
  f('caesar_dressing', 'Caesar Dressing', 'caesar salad dressing,creamy caesar dressing,ranch dressing,ranch,salad dressing,creamy dressing,thousand island,thousand island dressing', 'condiment', [300, 2.5, 8, 30, 0.2, 3, 1000, 5, 15], 40, [180, 60, 0], 3, { al: 'eggs,fish,milk', f: 'egg,seafood', d: 0.98, g: { tbsp: 15, cup: 240 }, tip: 'Traditional Caesar contains anchovy, egg and parmesan. Refrigerate after opening.' }),
  f('chili_sauce', 'Chili / Hot Sauce', 'sriracha,hot sauce,red chilli sauce,red chili sauce,schezwan sauce,szechuan sauce,tabasco,sweet chilli sauce,sweet chili sauce,chilli garlic sauce,chili garlic sauce,peri peri sauce,green chilli sauce,hot chilli sauce,sambal,sambal oelek,harissa,gochujang,chilli paste,chili paste', 'condiment', [93, 1.9, 19, 0.9, 2.5, 15, 2000, 0.2, 0], 20, [365, 180, 0], 1.5, { d: 1.1, g: { tbsp: 17, tsp: 5.7 } }),
  f('pasta_sauce', 'Tomato / Pasta Sauce', 'pasta sauce,marinara,marinara sauce,tomato sauce,spaghetti sauce,pizza sauce,arrabbiata,arrabiata,arrabbiata sauce,tomato basil sauce,red sauce,napolitana,napoli sauce,bolognese sauce', 'condiment', [50, 1.6, 9, 1, 1.8, 6, 500, 0.1, 0], 15, [365, 7, 0], 1.5, { d: 1.05, g: { cup: 250, tbsp: 16 } }),
  f('tomato_puree', 'Tomato Puree', 'tomato puree,passata,crushed tomatoes,canned tomatoes,tinned tomatoes,chopped tomatoes,diced tomatoes,canned diced tomatoes,tomato pulp,tomato gravy base,pureed tomatoes,pureed tomato', 'condiment', [38, 1.7, 8.6, 0.2, 1.5, 5.3, 28, 0, 0], 12, [365, 5, 180], 1.4, { d: 1.05, g: { cup: 250, tbsp: 16 } }),
  f('tomato_paste', 'Tomato Paste', 'double concentrated tomato paste,tomato concentrate', 'condiment', [82, 4.3, 18.9, 0.5, 4.1, 12.2, 59, 0.1, 0], 20, [365, 5, 180], 1.4, { g: { tbsp: 16, tsp: 5.3, cup: 262 } }),
  f('vegetable_broth', 'Vegetable Broth', 'vegetable stock,veg stock,veggie stock,vegetable stock cube,vegetable bouillon,vegetable bouillon cube,veg broth,veggie broth,vegetable stock cubes', 'condiment', [5, 0.2, 0.9, 0.1, 0, 0.5, 350, 0, 0], 4, [545, 5, 90], 0.3, { d: 1, g: { cup: 240, tbsp: 15 } }),
  f('chicken_broth', 'Chicken Broth', 'chicken stock,chicken bouillon,chicken bouillon cube,chicken stock cube,bone broth,beef broth,beef stock,meat broth,chicken soup stock', 'condiment', [5, 0.5, 0.4, 0.2, 0, 0, 343, 0.1, 0], 5, [545, 5, 90], 3, { f: 'meat', d: 1, g: { cup: 240 } }),
  f('water', 'Water', 'ice,ice cubes,cold water,warm water,hot water,boiling water,lukewarm water,tap water,filtered water,drinking water,ice water,crushed ice,cool water,iced water,chilled water,soda water,sparkling water,club soda,plain water,room temperature water', 'beverage', [0, 0, 0, 0, 0, 0, 0, 0, 0], 0, [365, 0, 0], 0.001, { d: 1, g: { cup: 240, tbsp: 15 }, tip: 'Use filtered or boiled-and-cooled water for drinking and baby food.' }),
  f('wine', 'Wine (Cooking)', 'white wine,red wine,dry white wine,dry red wine,cooking wine,rice wine,mirin,sake,sherry,marsala,marsala wine,sparkling wine,cooking sherry,shaoxing wine,shaoxing', 'beverage', [82, 0.1, 2.6, 0, 0, 1, 5, 0, 0], 100, [1095, 5, 0], 1.8, { al: 'sulphites', d: 0.99, g: { cup: 236, tbsp: 15 }, aisle: 'Oils & Condiments' }),
];

// ----------------------------------------------------------------------------------------------------------
// Direct id lookup (O(1)). Built once at import time - the catalogue is static.
// ----------------------------------------------------------------------------------------------------------
const BY_ID: Map<string, FoodItem> = new Map(FOOD_CATALOG.map((item) => [item.id, item]));

/** O(1) lookup by catalogue id (e.g. 'paneer', 'chickpeas_cooked'). Returns null for unknown ids. */
export function getFoodById(id: string): FoodItem | null {
  return BY_ID.get(id) ?? null;
}
