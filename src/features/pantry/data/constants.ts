/**
 * Pantry feature constants. CLIENT-SAFE: no runtime imports from `@/lib/food` (type-only imports only), so the
 * food catalogue never ships to the browser through this file.
 */
import type { FoodCategory } from '@/lib/food';

/** India Standard Time offset. All "calendar day" maths in this feature use it (no DST, so it is a constant). */
export const IST_OFFSET_MIN = 330;
export const DAY_MS = 86_400_000;

export const PANTRY_LOCATIONS = ['pantry', 'fridge', 'freezer'] as const;
export type Loc = (typeof PANTRY_LOCATIONS)[number];

/** The only units that can be stored on a PantryItem (see the unit contract in `types.ts`). */
export const PANTRY_UNITS = ['g', 'ml', 'piece', 'bunch', 'pack'] as const;
export type PantryUnit = (typeof PANTRY_UNITS)[number];

export const PANTRY_STATUSES = ['active', 'consumed', 'wasted', 'donated'] as const;
export type PantryStatusId = (typeof PANTRY_STATUSES)[number];

export const PANTRY_SOURCES = ['manual', 'quick_add', 'ai_parse', 'shopping_list', 'seed', 'cook'] as const;
export type PantrySource = (typeof PANTRY_SOURCES)[number];

export const MAX_ACTIVE_ITEMS = 500;
export const MAX_BATCH = 40;
export const MAX_PARSE_CHARS = 600;
/** An item counts as "rescued" when it is eaten with this many days (or fewer) left. */
export const RESCUE_WINDOW_DAYS = 3;
/** Items further from expiry than this are not part of the "at-risk basket". */
export const AT_RISK_DAYS = 7;

export const WASTE_REASONS = [
  { id: 'expired', label: 'Went past its date' },
  { id: 'spoiled', label: 'Spoiled early' },
  { id: 'forgot', label: 'Forgot about it' },
  { id: 'overbought', label: 'Bought too much' },
  { id: 'cooked_too_much', label: 'Cooked too much' },
  { id: 'taste', label: 'Did not like it' },
  { id: 'other', label: 'Other' },
] as const;
export type WasteReason = (typeof WASTE_REASONS)[number]['id'];
export const WASTE_REASON_IDS = WASTE_REASONS.map((r) => r.id) as [WasteReason, ...WasteReason[]];

export type CategoryKey = FoodCategory | 'other';

export const CATEGORY_LABELS: Record<CategoryKey, string> = {
  vegetable: 'Vegetables',
  fruit: 'Fruit',
  dairy: 'Dairy',
  meat: 'Meat',
  poultry: 'Poultry',
  seafood: 'Seafood',
  egg: 'Eggs',
  grain: 'Grains',
  legume: 'Pulses',
  nut_seed: 'Nuts & seeds',
  spice_herb: 'Spices & herbs',
  oil_fat: 'Oils & fats',
  sweetener: 'Sweeteners',
  condiment: 'Sauces & condiments',
  beverage: 'Beverages',
  bakery: 'Bakery',
  other: 'Other',
};

/** Fallback shelf life (days) by category and storage location when the food (or that location) is unknown. */
export const CATEGORY_SHELF_LIFE: Record<CategoryKey, Partial<Record<Loc, number>>> = {
  vegetable: { pantry: 3, fridge: 7, freezer: 240 },
  fruit: { pantry: 5, fridge: 10, freezer: 240 },
  dairy: { fridge: 7, freezer: 60 },
  meat: { fridge: 3, freezer: 180 },
  poultry: { fridge: 2, freezer: 180 },
  seafood: { fridge: 2, freezer: 120 },
  egg: { pantry: 7, fridge: 28 },
  grain: { pantry: 180, fridge: 240, freezer: 365 },
  legume: { pantry: 365, fridge: 365 },
  nut_seed: { pantry: 120, fridge: 240, freezer: 365 },
  spice_herb: { pantry: 365, fridge: 365 },
  oil_fat: { pantry: 365, fridge: 365 },
  sweetener: { pantry: 730 },
  condiment: { pantry: 180, fridge: 180 },
  beverage: { pantry: 180, fridge: 30 },
  bakery: { pantry: 4, fridge: 7, freezer: 90 },
  other: {},
};

/** Last-resort shelf life per location. */
export const GENERIC_SHELF_LIFE: Record<Loc, number> = { pantry: 30, fridge: 7, freezer: 90 };

/** Cooked leftovers: unsafe quickly at room temperature, 3 days in the fridge. */
export const COOKED_SHELF_LIFE: Record<Loc, number> = { pantry: 1, fridge: 3, freezer: 90 };

/** Share of the remaining life that is left once an UNKNOWN food (no catalogue entry) is opened. */
export const OPEN_FACTOR_DEFAULT: Partial<Record<CategoryKey, number>> = {
  dairy: 0.4,
  beverage: 0.3,
  condiment: 0.6,
  grain: 0.5,
  legume: 0.5,
  vegetable: 1,
  fruit: 1,
  egg: 1,
  meat: 1,
  poultry: 1,
  seafood: 1,
};

/** Concavity of the freshness curve per category: higher = stays "fresh" longer then drops faster. */
export const DECAY_LAMBDA: Record<CategoryKey | 'cooked', number> = {
  seafood: 3,
  meat: 3,
  poultry: 3,
  cooked: 3,
  vegetable: 2.6,
  bakery: 2.6,
  fruit: 2.4,
  dairy: 2.4,
  egg: 1.8,
  beverage: 1.8,
  condiment: 1.5,
  nut_seed: 1.4,
  grain: 1.2,
  legume: 1.2,
  spice_herb: 1.2,
  oil_fat: 1.2,
  sweetener: 1,
  other: 2,
};

/** kg CO2e per kg of food when the catalogue does not know the item (rough category averages). */
export const CATEGORY_CO2: Record<CategoryKey, number> = {
  vegetable: 0.5,
  fruit: 0.7,
  dairy: 3.2,
  meat: 20,
  poultry: 6,
  seafood: 8,
  egg: 4.5,
  grain: 1.4,
  legume: 1,
  nut_seed: 2,
  spice_herb: 2,
  oil_fat: 3.5,
  sweetener: 1.5,
  condiment: 2,
  beverage: 1,
  bakery: 1.4,
  other: 2,
};

/** Recipe ingredients assumed to be in every kitchen (skipped by the matcher when `assumeStaples` is on). */
export const STAPLE_FOOD_IDS = new Set(['salt', 'water', 'black_pepper', 'sugar', 'vegetable_oil', 'groundnut_oil', 'mustard_oil', 'olive_oil']);
export const STAPLE_NAME_RE = /^(salt|water|black pepper|pepper|cooking oil|oil|sugar)(\b|$)/i;

export type Tier = 'expired' | 'critical' | 'soon' | 'watch' | 'fresh';

export interface TierMeta {
  id: Tier;
  label: string;
  /** short phrase for banners */
  hint: string;
  /** solid colour (charts, bars) */
  color: string;
  /** tailwind classes for chips */
  chip: string;
}

/** Colour is never the only signal: every tier also carries a label and an icon (chosen in the UI). */
export const TIERS: Record<Tier, TierMeta> = {
  expired: { id: 'expired', label: 'Expired', hint: 'Check or discard', color: '#7f1d1d', chip: 'bg-red-100 text-red-900 border-red-200' },
  critical: { id: 'critical', label: 'Use now', hint: 'Today or tomorrow', color: '#dc2626', chip: 'bg-red-50 text-red-700 border-red-200' },
  soon: { id: 'soon', label: 'Soon', hint: 'Within 3 days', color: '#d97706', chip: 'bg-amber-50 text-amber-700 border-amber-200' },
  watch: { id: 'watch', label: 'This week', hint: 'Keep an eye on it', color: '#8a8f3c', chip: 'bg-lime-50 text-lime-800 border-lime-200' },
  fresh: { id: 'fresh', label: 'Fresh', hint: 'Plenty of time', color: '#5c7f5c', chip: 'bg-savora-green-50 text-savora-green-700 border-savora-green-200' },
};

export interface BadgeDef {
  id: string;
  label: string;
  description: string;
  metric: 'streak' | 'rescuedCount' | 'co2Avoided' | 'moneyRescued' | 'donatedCount';
  threshold: number;
}

export const BADGES: BadgeDef[] = [
  { id: 'spark', label: 'Spark', description: '3 waste-free days in a row', metric: 'streak', threshold: 3 },
  { id: 'week-warrior', label: 'Week Warrior', description: '7 waste-free days in a row', metric: 'streak', threshold: 7 },
  { id: 'fortnight-keeper', label: 'Fortnight Keeper', description: '14 waste-free days in a row', metric: 'streak', threshold: 14 },
  { id: 'zero-waste-month', label: 'Zero-Waste Month', description: '30 waste-free days in a row', metric: 'streak', threshold: 30 },
  { id: 'rescuer', label: 'Rescuer', description: 'Ate 5 items just before they expired', metric: 'rescuedCount', threshold: 5 },
  { id: 'eco-saver', label: 'Eco Saver', description: 'Kept 5 kg CO2e out of the bin', metric: 'co2Avoided', threshold: 5 },
  { id: 'thrifty', label: 'Thrifty', description: 'Rescued Rs 500 of food', metric: 'moneyRescued', threshold: 500 },
  { id: 'donor', label: 'Donor', description: 'Donated food instead of binning it', metric: 'donatedCount', threshold: 1 },
];
