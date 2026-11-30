/**
 * Hidden-allergen dictionary (layer 2 of the allergen engine). Pure data: only `import type` from the food library.
 *
 * A group maps a set of phrases to the allergens they imply:
 *   direct    the allergenic food itself ("milk", "peanut")                  confidence .97
 *   hidden    derivative / synonym / regional name ("ghee", "casein", "maida") .90
 *   implicit  composite products that TYPICALLY contain it ("caesar dressing") .6 - .85
 *   negative  false friends: an EMPTY allergen list. The trie consumes the phrase, so "butter bean" or "cream of tartar"
 *             never reach the generic "butter" / "cream" entries.
 * Phrases are normalised and stemmed at index-build time, so write them naturally (singular or plural).
 */
import type { AllergenId } from '@/lib/food/types';

export type LexKind = 'direct' | 'hidden' | 'implicit' | 'negative';

export interface LexGroup {
  kind: LexKind;
  /** allergens implied by every term of the group (empty for `negative`) */
  a: { id: AllergenId; c: number }[];
  /** human explanation: `"<term>" <why>` */
  why: string;
  terms: string[];
}

const D = 0.97;
const H = 0.9;
const split = (s: string) => s.split(',').map((t) => t.trim()).filter(Boolean);
const g = (kind: LexKind, id: AllergenId | null, c: number, why: string, terms: string): LexGroup => ({
  kind,
  a: id ? [{ id, c }] : [],
  why,
  terms: split(terms),
});
const multi = (kind: LexKind, a: { id: AllergenId; c: number }[], why: string, terms: string): LexGroup => ({ kind, a, why, terms: split(terms) });

export const LEXICON: LexGroup[] = [
  // ------------------------------------------------------------------------------------------------ milk
  g('direct', 'milk', D, 'is a dairy product',
    'milk, whole milk, skim milk, skimmed milk, toned milk, full cream milk, milk powder, powdered milk, dry milk, milk solids, condensed milk, evaporated milk, cow milk, buffalo milk, goat milk, cream, single cream, double cream, heavy cream, whipping cream, sour cream, cream cheese, cheese, cheddar, mozzarella, parmesan, parmigiano, pecorino, feta, ricotta, mascarpone, brie, gouda, halloumi, gorgonzola, provolone, swiss cheese, paneer, cottage cheese, chhena, chenna, curd, dahi, yogurt, yoghurt, greek yogurt, lassi, chaas, chhach, buttermilk, butter, salted butter, unsalted butter, ice cream, kulfi, rabdi, rabri, kheer, payasam, custard, milk chocolate, white chocolate, kefir, milkshake, latte, cappuccino'),
  g('hidden', 'milk', H, 'is derived from milk (hidden dairy)',
    'ghee, desi ghee, clarified butter, butterfat, milk fat, milk protein, casein, caseinate, sodium caseinate, calcium caseinate, whey, whey powder, whey protein, lactose, lactalbumin, lactoglobulin, khoya, khova, mawa, malai, makhan, milk sugar, curds, rennet casein, dulce de leche, raita, shrikhand, basundi, rasmalai, rasgulla, gulab jamun, kalakand, peda, barfi, burfi'),
  g('implicit', 'milk', 0.8, 'typically contains dairy', 'bechamel, white sauce, alfredo, makhani, butter chicken, korma, tikka masala, kadhi'),
  g('implicit', 'milk', 0.6, 'often contains dairy', 'fudge, butterscotch, caramel, toffee'),
  g('negative', null, 0, 'is not dairy',
    'butter bean, butter lettuce, butter fruit, butter squash, butternut, butternut squash, cocoa butter, shea butter, apple butter, cream of tartar, cream of coconut, coconut milk, coconut cream, coconut butter, coconut yogurt, coconut oil, rice milk, hemp milk, plant based milk, milk thistle, lactose free, vegan butter, vegan cheese, vegan cream, dairy free butter, dairy free milk, dairy free cheese, dairy free yogurt, milkfish, nutmeg, coconut'),
  // ------------------------------------------------------------------------------------------------ eggs
  g('direct', 'eggs', D, 'is egg',
    'egg, whole egg, egg yolk, egg white, egg powder, dried egg, duck egg, quail egg, anda, ande, mayonnaise, mayo, aioli, meringue, albumin, albumen, ovalbumin, ovomucoid, lysozyme, egg wash, eggnog, omelette, omelet, frittata, quiche'),
  g('hidden', 'eggs', H, 'is made with egg', 'hollandaise, souffle, challah, brioche, vitellin, livetin, globulin'),
  multi('hidden', [{ id: 'eggs', c: H }, { id: 'gluten', c: 0.92 }], 'is wheat pasta made with egg', 'egg noodle'),
  g('implicit', 'eggs', 0.6, 'often contains egg', 'mousse, marshmallow, pavlova, custard tart, custard'),
  g('negative', null, 0, 'is not egg', 'eggplant, egg plant, eggless, egg free, vegan mayo, vegan mayonnaise, eggless mayonnaise'),
  // ------------------------------------------------------------------------------------------------ gluten
  g('direct', 'gluten', 0.95, 'is a gluten-containing grain or flour',
    'wheat, whole wheat, wheat flour, whole wheat flour, atta, maida, refined flour, all purpose flour, plain flour, bread flour, self raising flour, cake flour, flour, sooji, suji, semolina, rava, rawa, durum, spelt, farro, kamut, khorasan, einkorn, emmer, triticale, rye, barley, jau, malt, malt extract, malt vinegar, malted barley, barley malt, seitan, vital wheat gluten, wheat gluten, gluten, wheat starch, wheat germ, wheat bran, bulgur, couscous, dalia, daliya, broken wheat, cracked wheat'),
  g('direct', 'gluten', 0.92, 'is a wheat-based bread, pasta or pastry',
    'bread, white bread, brown bread, breadcrumb, panko, crouton, bun, pav, pao, pita, naan, roti, chapati, chapatti, phulka, paratha, puri, poori, bhatura, kulcha, thepla, khakhra, pizza base, pizza dough, pizza, dough, ciabatta, baguette, sourdough, focaccia, croissant, bagel, biscuit, cracker, cookie, cake, pastry, pie crust, puff pastry, filo, phyllo, rusk, pasta, spaghetti, linguine, penne, macaroni, fusilli, lasagne, lasagna, fettuccine, tagliatelle, rigatoni, orzo, noodle, ramen, udon, vermicelli, seviyan, sewai, upma, beer, ale, lager, stout'),
  g('hidden', 'gluten', 0.8, 'is usually made with wheat', 'gnocchi, tortilla, soba'),
  multi('direct', [{ id: 'soy', c: D }, { id: 'gluten', c: 0.85 }], 'is brewed from soy and wheat',
    'soy sauce, soya sauce, shoyu, teriyaki, teriyaki sauce'),
  multi('implicit', [{ id: 'soy', c: 0.85 }, { id: 'gluten', c: 0.7 }], 'typically contains soy and wheat', 'hoisin, hoisin sauce'),
  g('implicit', 'gluten', 0.5, 'oats are usually cross-contaminated with wheat', 'oat, rolled oat, oatmeal, porridge, muesli, granola, oat milk'),
  g('implicit', 'gluten', 0.5, 'hing (asafoetida) is commonly compounded with wheat flour', 'hing, asafoetida, asafetida'),
  g('implicit', 'gluten', 0.4, 'seasoning blends often use wheat starch as an anti-caking agent', 'taco seasoning, fajita seasoning, gravy mix, stock cube, bouillon, bouillon cube, corn flake, cornflake, modified starch, modified food starch'),
  g('negative', null, 0, 'is gluten-free',
    'gluten free, rice flour, chickpea flour, gram flour, besan, corn flour, cornflour, corn starch, cornstarch, maize flour, makki flour, coconut flour, tapioca flour, tapioca, potato flour, potato starch, buckwheat, buckwheat flour, kuttu, singhara, singhare ka atta, millet flour, jowar, bajra, ragi, nachni, sorghum, amaranth, rajgira, quinoa flour, lentil flour, arrowroot, rice noodle, glass noodle, mung bean noodle, rice vermicelli, rice paper, corn tortilla, taco shell, taco shells, water chestnut flour'),
  g('direct', 'tree_nuts', D, 'is a tree nut', 'almond flour'),
  g('direct', 'soy', D, 'is soy', 'soy flour, soya flour'),
  // ------------------------------------------------------------------------------------------------ soy
  g('direct', 'soy', D, 'is soy',
    'soy, soya, soybean, soyabean, soy bean, soya bean, soy protein, soya chunk, soy chunk, meal maker, nutrela, tvp, textured vegetable protein, textured soy protein, tofu, bean curd, tempeh, edamame, miso, natto, tamari, soy milk, soya milk, soy yogurt, soy lecithin, soya lecithin, yuba, kinako'),
  g('hidden', 'soy', 0.6, 'is refined or derived from soy (often exempt from labelling)', 'soy oil, soya oil, soybean oil, soyabean oil, lecithin'),
  g('implicit', 'soy', 0.45, 'chocolate usually contains soy lecithin', 'chocolate, dark chocolate, chocolate chip, chocolate chips, chocolate spread'),
  g('negative', null, 0, 'is not soy', 'sunflower lecithin, soy free'),
  // ------------------------------------------------------------------------------------------------ peanuts
  g('direct', 'peanuts', D, 'is peanut',
    'peanut, groundnut, ground nut, moongphali, mungfali, mungphali, shengdana, monkey nut, arachis, arachis oil, peanut butter, peanut oil, peanut flour, peanut sauce, groundnut oil, beer nut'),
  g('implicit', 'peanuts', 0.75, 'typically contains peanuts', 'satay, chikki, peanut chutney, pad thai'),
  // ------------------------------------------------------------------------------------------------ tree nuts
  g('direct', 'tree_nuts', D, 'is a tree nut',
    'almond, badam, cashew, kaju, walnut, akhrot, pistachio, pista, hazelnut, filbert, pecan, macadamia, brazil nut, chestnut, mixed nut, tree nut, almond milk, cashew milk, hazelnut milk, almond butter, cashew butter, almond extract, almond paste, almond oil, walnut oil, hazelnut oil, nut oil'),
  g('direct', 'tree_nuts', 0.85, 'pine nuts are treated as tree nuts by allergy bodies', 'pine nut, chilgoza'),
  g('hidden', 'tree_nuts', H, 'is made from nuts', 'marzipan, praline, nougat, gianduja, frangipane, amaretto, nutella, hazelnut spread, baklava, kaju katli, badam milk, thandai, cashew paste, almond meal'),
  g('implicit', 'tree_nuts', 0.7, 'typically contains nuts', 'pesto, nut butter, nut, korma, dry fruit mix'),
  g('implicit', 'tree_nuts', 0.5, '"dry fruits" in Indian recipes usually include nuts', 'dry fruit, dry fruits, dried fruit and nut'),
  g('negative', null, 0, 'is not a tree nut', 'water chestnut, horse chestnut, nut free, doughnut, nutmeg, butternut'),
  // ------------------------------------------------------------------------------------------------ sesame
  g('direct', 'sesame', D, 'is sesame',
    'sesame, sesame seed, sesame oil, sesame paste, til, til seed, til oil, safed til, kala til, til ladoo, gingelly, gingelly oil, benne, gomasio, tahini, tahina, hummus, houmous'),
  g('hidden', 'sesame', 0.85, 'is made with sesame', 'halva, baba ganoush, furikake, dukkah, za atar, zaatar, everything bagel'),
  // ------------------------------------------------------------------------------------------------ mustard
  g('direct', 'mustard', D, 'is mustard',
    'mustard, mustard seed, mustard oil, mustard powder, mustard paste, mustard green, sarson, sarso, rai, rai dana, kasundi, dijon, english mustard, wholegrain mustard, yellow mustard'),
  g('implicit', 'mustard', 0.55, 'spice blends and pickles often contain mustard', 'curry powder, sambar powder, panch phoron, pickle, achar, achaar'),
  // ------------------------------------------------------------------------------------------------ fish
  g('direct', 'fish', D, 'is fish',
    'fish, salmon, tuna, cod, haddock, hake, trout, mackerel, sardine, anchovy, herring, tilapia, basa, pangasius, rohu, katla, hilsa, ilish, pomfret, surmai, bombil, bombay duck, bangda, mahi mahi, halibut, sea bass, bass, snapper, carp, catfish, eel, swordfish, kingfish, seer fish, sole, plaice, whitebait, roe, caviar, fish roe, fish paste, fish stock, fish oil, cod liver oil, fish finger, fish cake, surimi, kamaboko, bonito, katsuobushi'),
  g('hidden', 'fish', H, 'is made with fish (hidden fish)',
    'fish sauce, nam pla, colatura, worcestershire, worcestershire sauce, anchovy paste, dashi, gentleman relish'),
  g('hidden', 'fish', 0.6, 'isinglass (fish bladder) is used to clarify some drinks', 'isinglass'),
  multi('implicit', [{ id: 'eggs', c: 0.75 }, { id: 'fish', c: 0.75 }, { id: 'milk', c: 0.75 }], 'is traditionally made with egg, anchovy and parmesan',
    'caesar dressing, caesar salad dressing'),
  // ------------------------------------------------------------------------------------------------ shellfish
  g('direct', 'crustaceans', D, 'is a crustacean',
    'shrimp, prawn, crab, crabmeat, lobster, crayfish, crawfish, langoustine, krill, jhinga, kekda, scampi, shrimp paste, belacan, blachan, terasi, kapi, prawn cracker, lobster bisque'),
  g('implicit', 'crustaceans', 0.6, 'curry pastes commonly contain shrimp paste', 'curry paste, green curry paste, red curry paste, yellow curry paste, thai curry paste, tom yum paste'),
  multi('hidden', [{ id: 'crustaceans', c: 0.8 }, { id: 'molluscs', c: 0.8 }], 'is shellfish', 'shellfish'),
  multi('implicit', [{ id: 'fish', c: 0.6 }, { id: 'crustaceans', c: 0.6 }, { id: 'molluscs', c: 0.6 }], 'is a seafood mix', 'seafood, seafood mix, mixed seafood'),
  g('direct', 'molluscs', D, 'is a mollusc',
    'squid, calamari, octopus, mussel, clam, oyster, scallop, cuttlefish, escargot, snail, abalone, whelk, cockle, conch, oyster sauce'),
  // ------------------------------------------------------------------------------------------------ celery
  g('direct', 'celery', D, 'is celery', 'celery, celeriac, celery salt, celery seed, celery stalk, celery leaf, mirepoix, soffritto'),
  g('implicit', 'celery', 0.55, 'stocks and bouillons commonly contain celery', 'vegetable stock, vegetable broth, veg stock, veg broth, stock, broth, stock cube, bouillon, bouillon cube, soup mix, soup powder'),
  // ------------------------------------------------------------------------------------------------ sulphites
  g('direct', 'sulphites', 0.95, 'is a declared sulphite / sulphur dioxide', 'sulphite, sulfite, sulphur dioxide, sulfur dioxide, metabisulphite, metabisulfite, bisulphite, sulphiting agent, sulfiting agent'),
  g('hidden', 'sulphites', H, 'wine and wine products contain sulphites',
    'wine, white wine, red wine, rose wine, cooking wine, wine vinegar, red wine vinegar, white wine vinegar, sherry, marsala, port wine, vermouth'),
  g('hidden', 'sulphites', 0.75, 'balsamic vinegar is preserved with sulphites', 'balsamic, balsamic vinegar, balsamic glaze'),
  g('hidden', 'sulphites', 0.8, 'dried apricots are usually sulphited', 'dried apricot'),
  g('implicit', 'sulphites', 0.5, 'dried fruit is often preserved with sulphites', 'raisin, sultana, dried mango, dried fig'),
  g('direct', 'lupin', D, 'is lupin', 'lupin, lupine, lupini, lupin flour, lupin seed, lupin bean'),
];

// Beer is both a gluten grain product (above) and usually contains some sulphites: the engine fuses the evidence.
LEXICON.push(multi('hidden', [{ id: 'sulphites', c: 0.6 }], 'beer and ale usually contain some sulphites', 'beer, ale, lager, stout'));

/**
 * Real culinary words that sit one or two typos away from a dictionary word. The fuzzy layer never "corrects" these
 * (bitter -> butter, batter -> butter, cheesy -> cheese, ...). Catalogue names and aliases are added automatically.
 */
export const COMMON_WORDS = split(
  'batter, bitter, better, buttery, creamy, cheesy, creme, cream, steamed, boiled, fried, grilled, roasted, baked, chopped, minced, sliced, diced, grated, shredded, crushed, ground, powder, powdered, fresh, frozen, canned, dried, whole, halved, peeled, seeded, boneless, skinless, optional, garnish, taste, needed, extra, virgin, organic, instant, sweet, sour, spicy, mild, salted, unsalted, thick, thin, light, dark, ripe, raw, cooked, plain, mixed, assorted, topping, filling, stuffing, marinade, seasoning, spice, masala, garam, tadka, tempering, paste, puree, sauce, ketchup, juice, zest, peel, stalk, sprig, leaves, leaf, florets, floret, cubes, strips, pieces, chunks, fillet, fillets, breast, thigh, thighs, mince, ribs, stock, water, ounce, pound, pinch, bread, brown, green, white, black, golden, yellow, orange, purple, pepper, peppers, potato, tomato, onion, onions, garlic, ginger, carrot, carrots, spinach, cabbage, cauliflower, broccoli, cucumber, lettuce, mango, banana, apple, apples, lemon, lemons, lime, limes, berry, berries, grape, grapes, melon, papaya, guava, pomegranate, coriander, cilantro, parsley, basil, oregano, thyme, rosemary, mint, turmeric, cumin, cardamom, cinnamon, cloves, saffron, vanilla, honey, sugar, jaggery, salt, vinegar, olive, olives, avocado, kalamata, arborio, risotto, quinoa, lentil, lentils, chickpea, chickpeas, kidney, beans, peas, sweet, vegan, vegetable, vegetables, protein, flavour, flavouring, flavor, flavoring, natural, artificial, identical, raising, agent, agents, emulsifier, emulsifiers, acidity, regulator, thickener, stabiliser, stabilizer, preservative, colour, color, colours, antioxidant, sweetener, enhancer, glazing, caking, anti, added, vitamin, vitamins, mineral, minerals, iron, calcium, invert, syrup, extract, palm, oil, sunflower, rapeseed, spices, spice, herbs, seasoning, permitted, edible, starch, modified, hydrolysed, hydrolyzed'
);
