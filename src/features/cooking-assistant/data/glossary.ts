/**
 * Cooking technique glossary (42 terms). Used for (1) auto-highlighting step text with tooltips (Aho-Corasick matcher),
 * (2) the offline "Smart rules" answers and (3) guest technique lookup.
 *
 * `aliases`: extra spellings that match as-is (inflections -s/-ed/-ing are generated automatically).
 * `patterns`: when present, ONLY these match (use for words that are also everyday English).
 * `guard`: optional regex tested against the matched text plus the next ~24 characters (lower-cased, accent-folded);
 *          the match is dropped when it fails ("reduce the heat" is not the sauce technique).
 */
export type GlossaryCategory = 'heat' | 'sauce' | 'prep' | 'indian';

export interface GlossaryEntry {
  id: string;
  term: string;
  category: GlossaryCategory;
  definition: string;
  aliases?: string[];
  patterns?: string[];
  guard?: RegExp;
}

export const GLOSSARY: GlossaryEntry[] = [
  // ---- heat ----
  { id: 'saute', term: 'Sauté', category: 'heat', aliases: ['saute'], definition: 'Cook quickly in a little hot fat over medium-high heat, stirring or tossing so food browns without steaming.' },
  { id: 'sear', term: 'Sear', category: 'heat', definition: 'Brown the surface of food over very high heat to build flavour and crust. Do not move it until it releases from the pan.' },
  { id: 'simmer', term: 'Simmer', category: 'heat', definition: 'Cook in liquid just below boiling (about 85-95 C): small bubbles break the surface lazily, not a rolling boil.' },
  { id: 'boil', term: 'Boil', category: 'heat', definition: 'Cook in liquid at 100 C where large bubbles rise constantly. Salt the water for pasta and vegetables.' },
  { id: 'parboil', term: 'Parboil', category: 'heat', definition: 'Partly cook in boiling water (about half the normal time) before finishing another way, e.g. potatoes before roasting.' },
  { id: 'blanch', term: 'Blanch', category: 'heat', definition: 'Plunge food into boiling water for 30-90 seconds, then straight into ice water. Sets colour and loosens skins.' },
  { id: 'braise', term: 'Braise', category: 'heat', definition: 'Brown food, then cook slowly, partly covered by liquid, in a closed pot until very tender.' },
  { id: 'roast', term: 'Roast', category: 'heat', aliases: ['dry-roast', 'dry roast'], definition: 'Cook with dry, hot oven air (or in a dry pan for spices) so the outside browns and flavours concentrate.' },
  { id: 'broil', term: 'Broil', category: 'heat', aliases: ['grill'], definition: 'Cook under intense direct heat from above (the oven grill). Keep a close eye: it browns fast.' },
  { id: 'stir-fry', term: 'Stir-fry', category: 'heat', aliases: ['stir fry'], definition: 'Cook small, even pieces in a very hot wok or pan with constant stirring. Prep everything first: it takes minutes.' },
  { id: 'steam', term: 'Steam', category: 'heat', definition: 'Cook gently over, not in, boiling water in a covered pot or steamer. Keeps shape, colour and nutrients.' },
  { id: 'poach', term: 'Poach', category: 'heat', definition: 'Cook gently in liquid held at 70-80 C, with barely a tremble. Ideal for eggs, fish and fruit.' },
  { id: 'caramelize', term: 'Caramelize', category: 'heat', aliases: ['caramelise'], definition: 'Cook sugar (or the natural sugars in onions) slowly until it turns golden brown and sweet. Do not rush with high heat.' },
  // ---- sauces and pan work ----
  { id: 'deglaze', term: 'Deglaze', category: 'sauce', definition: 'Pour liquid (wine, stock, water) into a hot pan after browning and scrape up the stuck brown bits: they are pure flavour.' },
  { id: 'reduce', term: 'Reduce', category: 'sauce', guard: /^reduc(e|ed|es|ing)\s+(the\s+)?(sauce|liquid|wine|stock|broth|gravy|mixture|juices?|by|until|to)\b/, definition: 'Boil or simmer a liquid, uncovered, until some water evaporates and it thickens and concentrates.' },
  { id: 'render', term: 'Render', category: 'sauce', guard: /^render(ed|s|ing)?\s+(the\s+)?(fat|bacon|pancetta|lard|duck|chicken|skin)/, definition: 'Slowly melt the fat out of meat (bacon, pancetta) so it can be used to cook with and the meat turns crisp.' },
  { id: 'toast', term: 'Toast', category: 'sauce', guard: /^toast(ed|s|ing)?\b(?!\s+(the\s+)?(sourdough|bread|bun|buns|slices?|bagels?|tortillas?|pita|naan|rotis?|sandwich))/, definition: 'Heat dry or in a little fat until fragrant and lightly browned. It deepens the flavour of spices, nuts and rice.' },
  { id: 'char', term: 'Char', category: 'sauce', definition: 'Blacken the surface over open flame or very high heat for smoky flavour (peppers, aubergine for baingan bharta).' },
  { id: 'roux', term: 'Roux', category: 'sauce', definition: 'Equal parts fat and flour cooked together, used to thicken sauces. Cook 1-2 minutes to lose the raw flour taste.' },
  { id: 'slurry', term: 'Slurry', category: 'sauce', definition: 'Cornflour (or other starch) stirred into cold water, then added to a hot liquid to thicken it without lumps.' },
  // ---- prep ----
  { id: 'mince', term: 'Mince', category: 'prep', definition: 'Chop into very tiny pieces (smaller than a dice), typically for garlic, ginger and herbs.' },
  { id: 'dice', term: 'Dice', category: 'prep', definition: 'Cut into small, even cubes (about 5-10 mm) so everything cooks at the same speed.' },
  { id: 'julienne', term: 'Julienne', category: 'prep', definition: 'Cut into thin matchstick strips about 3 mm thick and 5 cm long.' },
  { id: 'chiffonade', term: 'Chiffonade', category: 'prep', definition: 'Stack leafy herbs or greens, roll them tightly, then slice across into thin ribbons.' },
  { id: 'zest', term: 'Zest', category: 'prep', guard: /^zest(ed|s|ing)?\b(?!\s+of the)/, definition: 'The coloured outer skin of citrus, grated off without the bitter white pith. Packed with aroma.' },
  { id: 'mise-en-place', term: 'Mise en place', category: 'prep', aliases: ['mise-en-place'], definition: 'French for "everything in its place": measure, chop and organise all ingredients before you turn on the heat.' },
  { id: 'marinate', term: 'Marinate', category: 'prep', definition: 'Soak food in a seasoned liquid or paste (acid, oil, spices) to add flavour and tenderise. Always refrigerate.' },
  { id: 'brine', term: 'Brine', category: 'prep', guard: /^brin(e|ed|es|ing)\s+(the\s+)?(chicken|pork|turkey|meat|it|for|in|overnight)/, definition: 'Soak in salted water so lean meat stays juicy, or use a salt-water solution for pickling.' },
  { id: 'score', term: 'Score', category: 'prep', guard: /^scor(e|ed|es|ing)\s+(the\s+|each\s+|a\s+|it\b)/, definition: 'Make shallow cuts in the surface (skin, fish, fat) so heat and marinade penetrate and it does not curl.' },
  { id: 'fold', term: 'Fold', category: 'prep', guard: /^fold(ed|s|ing)?\s+(in|into|gently|the|through)\b/, definition: 'Gently combine a light mixture (whipped egg whites, cream) into a heavier one with a scooping, cutting motion to keep the air.' },
  { id: 'whisk', term: 'Whisk', category: 'prep', definition: 'Beat vigorously with a whisk to blend ingredients smooth or to add air (eggs, cream, batter).' },
  { id: 'cream', term: 'Cream', category: 'prep', guard: /^cream(ed|s|ing)?\s+(together|the|butter|until)\b/, definition: 'Beat butter (and sugar) until pale and fluffy. Traps air so cakes and cookies rise and stay tender.' },
  { id: 'knead', term: 'Knead', category: 'prep', definition: 'Work dough by pressing, folding and turning to develop gluten. Done when it is smooth and springs back.' },
  { id: 'proof', term: 'Proof', category: 'prep', aliases: ['prove'], guard: /^(proof|prove|proving|proofing|proofed|proved)\b(?!\s+(that|to))/, definition: 'Let yeast dough rest somewhere warm until it has roughly doubled in size.' },
  { id: 'rest', term: 'Rest', category: 'prep', guard: /^rest(ed|ing)?\b(?!\s+of\b)/, definition: 'Leave cooked meat or dough undisturbed. Meat reabsorbs its juices (5-10 minutes) and slices cleanly; dough relaxes.' },
  { id: 'sift', term: 'Sift', category: 'prep', definition: 'Pass flour or dry ingredients through a sieve to remove lumps and add air.' },
  { id: 'season', term: 'Season', category: 'prep', guard: /^season(ed|s|ing)?\s+(with|to|the|it|generously|well|lightly)\b/, definition: 'Add salt, pepper and other flavourings. Taste as you go and adjust at the end.' },
  { id: 'al-dente', term: 'Al dente', category: 'prep', aliases: ['al-dente'], definition: 'Italian for "to the tooth": pasta or rice cooked until tender but still slightly firm in the centre.' },
  { id: 'emulsify', term: 'Emulsify', category: 'prep', definition: 'Blend two liquids that normally separate (oil and water) into a smooth, stable mixture, e.g. vinaigrette or mayonnaise.' },
  { id: 'bloom', term: 'Bloom', category: 'prep', guard: /^bloom(ed|s|ing)?\s+(the\s+)?(spices?|gelatin|yeast|cumin|seeds?|saffron|in)\b/, definition: 'Release flavour or activate an ingredient in warm liquid or hot oil: spices in oil, saffron in milk, gelatin in water.' },
  // ---- Indian ----
  { id: 'tadka', term: 'Tadka (tempering)', category: 'indian', aliases: ['tempering', 'tarka', 'chaunk', 'baghar', 'chhonk'], definition: 'Whole spices (cumin, mustard seeds, dried chilli, curry leaves) sizzled in hot ghee or oil, then poured over dal or curry for a burst of aroma.' },
  { id: 'bhuna', term: 'Bhuna', category: 'indian', aliases: ['bhunao', 'bhunna'], definition: 'Fry onion-tomato masala on medium-high heat, stirring, until it darkens and the oil separates at the edges.' },
  { id: 'dum', term: 'Dum', category: 'indian', aliases: ['dum cooking'], definition: 'Slow-cook in a sealed pot (lid sealed with dough) on very low heat so the food steams in its own juices, as in biryani.' },
];
