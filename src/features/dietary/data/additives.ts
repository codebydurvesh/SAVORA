/**
 * E-number / INS additive table (layer 4 of the allergen engine and an input of the diet engine). Pure data.
 * `allergens` are probabilistic (lecithin may be soy OR sunflower); `animal` marks animal-derived additives
 * ('always' breaks vegan and vegetarian, 'maybe' only raises a warning); `meat` additionally breaks pescatarian.
 */
import type { AllergenId } from '@/lib/food/types';

export interface Additive {
  code: string;
  name: string;
  note: string;
  allergens?: { id: AllergenId; c: number }[];
  animal?: 'always' | 'maybe';
  meat?: boolean;
  /** intolerance ids this additive triggers (see INTOLERANCES) */
  intolerances?: string[];
}

const sulphite = (code: string, name: string): Additive => ({
  code,
  name,
  note: 'Sulphite preservative: must be declared as an allergen above 10 mg/kg.',
  allergens: [{ id: 'sulphites', c: 0.95 }],
});
const msg = (code: string, name: string): Additive => ({
  code,
  name,
  note: 'Glutamate flavour enhancer (MSG family).',
  intolerances: ['msg'],
});
const starch = (code: string, name: string): Additive => ({
  code,
  name,
  note: 'Modified starch: the source may be wheat.',
  allergens: [{ id: 'gluten', c: 0.4 }],
});

export const ADDITIVES: Additive[] = [
  sulphite('E220', 'Sulphur dioxide'),
  sulphite('E221', 'Sodium sulphite'),
  sulphite('E222', 'Sodium bisulphite'),
  sulphite('E223', 'Sodium metabisulphite'),
  sulphite('E224', 'Potassium metabisulphite'),
  sulphite('E225', 'Potassium sulphite'),
  sulphite('E226', 'Calcium sulphite'),
  sulphite('E227', 'Calcium bisulphite'),
  sulphite('E228', 'Potassium bisulphite'),
  { code: 'E322', name: 'Lecithin', note: 'Usually soy lecithin (sunflower lecithin also exists).', allergens: [{ id: 'soy', c: 0.7 }] },
  { code: 'E476', name: 'Polyglycerol polyricinoleate (PGPR)', note: 'Chocolate emulsifier, often made with soy oil.', allergens: [{ id: 'soy', c: 0.4 }] },
  { code: 'E1105', name: 'Lysozyme', note: 'Enzyme extracted from hen egg white.', allergens: [{ id: 'eggs', c: 0.9 }] },
  { code: 'E966', name: 'Lactitol', note: 'Sweetener made from lactose.', allergens: [{ id: 'milk', c: 0.5 }] },
  starch('E1404', 'Oxidised starch'),
  starch('E1410', 'Monostarch phosphate'),
  starch('E1412', 'Distarch phosphate'),
  starch('E1414', 'Acetylated distarch phosphate'),
  starch('E1422', 'Acetylated distarch adipate'),
  starch('E1442', 'Hydroxypropyl distarch phosphate'),
  { code: 'E120', name: 'Carmine (cochineal)', note: 'Red dye made from insects.', animal: 'always' },
  { code: 'E441', name: 'Gelatine', note: 'Made from animal bones and skin.', animal: 'always', meat: true },
  { code: 'E542', name: 'Edible bone phosphate', note: 'Made from animal bones.', animal: 'always', meat: true },
  { code: 'E901', name: 'Beeswax', note: 'Glazing agent from bees.', animal: 'always' },
  { code: 'E904', name: 'Shellac', note: 'Glazing agent from lac insects.', animal: 'always' },
  { code: 'E913', name: 'Lanolin', note: 'Sheep wool grease.', animal: 'always' },
  { code: 'E920', name: 'L-cysteine', note: 'Dough conditioner, may come from hair or feathers.', animal: 'maybe' },
  { code: 'E921', name: 'L-cystine', note: 'May come from hair or feathers.', animal: 'maybe' },
  { code: 'E471', name: 'Mono- and diglycerides of fatty acids', note: 'Emulsifier: plant or animal fat.', animal: 'maybe' },
  { code: 'E472', name: 'Esters of mono- and diglycerides', note: 'Emulsifier: plant or animal fat.', animal: 'maybe' },
  { code: 'E491', name: 'Sorbitan monostearate', note: 'Emulsifier: may use animal fat.', animal: 'maybe' },
  { code: 'E570', name: 'Stearic acid', note: 'Fatty acid: plant or animal fat.', animal: 'maybe' },
  { code: 'E627', name: 'Disodium guanylate', note: 'Flavour enhancer, can be fish or meat derived.', animal: 'maybe', intolerances: ['msg'] },
  { code: 'E631', name: 'Disodium inosinate', note: 'Flavour enhancer, can be meat or fish derived.', animal: 'maybe', intolerances: ['msg'] },
  { code: 'E635', name: 'Disodium 5-ribonucleotides', note: 'Flavour enhancer, can be meat or fish derived.', animal: 'maybe', intolerances: ['msg'] },
  msg('E620', 'Glutamic acid'),
  msg('E621', 'Monosodium glutamate'),
  msg('E622', 'Monopotassium glutamate'),
  msg('E623', 'Calcium diglutamate'),
  msg('E624', 'Monoammonium glutamate'),
  msg('E625', 'Magnesium diglutamate'),
  { code: 'E150', name: 'Caramel colour', note: 'Colour (some classes are made with sulphites).', allergens: [{ id: 'sulphites', c: 0.4 }] },
  { code: 'E160', name: 'Carotenoids / annatto', note: 'Plant colours; no allergen.' },
  { code: 'E202', name: 'Potassium sorbate', note: 'Preservative; no allergen.' },
];

const BY_CODE = new Map<string, Additive>();
for (const a of ADDITIVES) BY_CODE.set(a.code, a);

/** `322`, `E322`, `INS 1422` -> additive entry (falls back to the 3-digit family: E471x, E150x, E160x ...). */
export function lookupAdditive(num: string): Additive | undefined {
  const digits = num.replace(/[^0-9]/g, '');
  return BY_CODE.get(`E${digits}`) ?? BY_CODE.get(`E${digits.slice(0, 3)}`);
}

/** Matches E-numbers and INS numbers in raw label text. Global: use with `matchAll`. */
export const ADDITIVE_RE = /\b(?:e|ins)[\s-]?(\d{3,4})([a-i])?(?:\s*\(([ivx]+)\))?(?![a-z0-9])/gi;
