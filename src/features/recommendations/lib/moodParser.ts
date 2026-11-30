/**
 * Rule-based "mood" parser: free text -> structured MoodFilters. This is the deterministic fallback of the AI
 * parser AND the safety net that merges with it (negations like "no nuts" are always taken from the rules).
 * CLIENT-SAFE (pure, no imports from @/lib/food): the UI uses `chipsOf` to render removable filter chips.
 */
import type { FlavorTrait, MoodFilters, Vibe } from '../types';

export const emptyFilters = (): MoodFilters => ({
  maxMinutes: null,
  categories: [],
  cuisines: [],
  diet: 'none',
  flavors: [],
  temperature: 'any',
  difficulty: null,
  include: [],
  exclude: [],
  vibe: [],
  summary: '',
});

const has = (text: string, re: RegExp) => re.test(text);

const CATEGORY_RULES: [string, RegExp][] = [
  ['Breakfast', /\b(breakfast|brunch|morning|pancakes?)\b/],
  ['Lunch', /\b(lunch|midday|office|tiffin|lunchbox)\b/],
  ['Dinner', /\b(dinner|supper|night meal|weeknight)\b/],
  ['Snack', /\b(snacks?|tea ?time|munch(?:ies)?|nibbles?|appetizers?|starters?|finger food)\b/],
  ['Dessert', /\b(desserts?|sweet treat|pudding|cake|something sweet|sweet tooth|treat)\b/],
  ['Beverage', /\b(drinks?|beverages?|smoothies?|shakes?|lassi|juice|coolers?|chai|coffee)\b/],
];

const DIET_RULES: [MoodFilters['diet'], RegExp][] = [
  ['vegan', /\b(vegan|plant[- ]based)\b/],
  ['jain', /\bjain\b/],
  ['eggetarian', /\beggetarian\b/],
  ['pescatarian', /\bpesc[ae]tarian\b/],
  ['vegetarian', /\b(vegetarian|veggie|veg only|pure veg)\b/],
  ['keto', /\bketo\b/],
  ['paleo', /\bpaleo\b/],
  ['gluten_free', /\bgluten[- ]free\b/],
  ['dairy_free', /\b(dairy|lactose)[- ]free\b/],
  ['low_carb', /\blow[- ]carb\b/],
];

const CUISINE_RULES: [string, RegExp][] = [
  ['Indian', /\b(indian|desi|punjabi|south indian|north indian|gujarati|bengali)\b/],
  ['Italian', /\bitalian\b/],
  ['Thai', /\bthai\b/],
  ['Mexican', /\b(mexican|tex[- ]mex)\b/],
  ['Mediterranean', /\b(mediterranean|greek|lebanese|middle eastern)\b/],
  ['Asian', /\b(asian|chinese|japanese|korean|vietnamese|indo[- ]chinese)\b/],
  ['American', /\b(american|diner|southern)\b/],
  ['French', /\bfrench\b/],
];

const FLAVOR_RULES: [FlavorTrait, RegExp][] = [
  ['spicy', /\b(spicy|fiery|hot sauce|chilli|chili|piquant|peppery|masaledar|zesty heat|with a kick)\b/],
  ['sweet', /\b(sweet|sugary|candy|dessert-y)\b/],
  ['tangy', /\b(tangy|sour|zesty|citrusy|lemony|tart)\b/],
  ['creamy', /\b(creamy|buttery|cheesy|velvety|rich and creamy)\b/],
  ['savory', /\b(savou?ry|umami|salty)\b/],
  ['smoky', /\b(smoky|smoked|grilled|bbq|charred|tandoori)\b/],
  ['fresh', /\b(fresh|refreshing|crisp|zingy|cooling|light and fresh)\b/],
  ['hearty', /\b(hearty|filling|stew|wholesome|stick to your ribs|substantial)\b/],
  ['crispy', /\b(crispy|crunchy|fried|crisp)\b/],
];

const VIBE_RULES: [Vibe, RegExp][] = [
  ['comfort', /\b(comfort(?:ing)?|cozy|cosy|soul food|nostalgic|homely|home[- ]?style|rainy|monsoon|winter|stormy|chilly)\b/],
  ['healthy', /\b(healthy|nutritious|clean eating|guilt[- ]free|detox|wholesome)\b/],
  ['indulgent', /\b(indulgent|decadent|cheat meal|naughty|rich|loaded)\b/],
  ['light', /\b(light|lite|easy on (?:the )?stomach|low[- ]cal(?:orie)?|weight loss|summer|hot day|heatwave|humid)\b/],
  ['festive', /\b(festive|party|celebrat\w*|diwali|holi|christmas|feast|potluck)\b/],
  ['protein', /\b(high[- ]protein|protein|gym|workout|work-out|muscle|bulking|post[- ]workout)\b/],
  ['budget', /\b(cheap|budget|inexpensive|affordable|economical|pocket[- ]friendly|low cost)\b/],
  ['impressive', /\b(impressive|date night|fancy|guests|show off|romantic|special occasion|dinner party)\b/],
];

const HOT_RE = /\b(warm|warming|steaming|piping hot|hot (?:meal|soup|bowl|dinner|lunch|food)|rainy|rain|monsoon|winter|chilly|stormy|snow\w*|cold weather|soup)\b/;
const COLD_RE_Q = /\b(cold|chilled|iced|cooling|summer|hot day|heatwave|scorching|humid|sunny|smoothie|salad)\b/;

const DISH_WORDS =
  /\b(pasta|curry|salad|soup|rice|sandwich|tacos?|noodles?|paneer|chicken|dal|lentils?|paratha|pizza|burger|biryani|pulao|omelette|toast|bowl|stir fry|risotto|smoothie|lassi|cake|bread|chickpeas?|tofu|potato|mushrooms?|eggs?|fish|shrimp|prawns?|beef|lamb|mutton)\b/g;

const EXCLUDE_EXPAND: Record<string, string[]> = {
  nut: ['peanut', 'almond', 'cashew', 'walnut', 'pistachio', 'hazelnut', 'pecan'],
  nuts: ['peanut', 'almond', 'cashew', 'walnut', 'pistachio', 'hazelnut', 'pecan'],
  dairy: ['milk', 'cheese', 'butter', 'cream', 'paneer', 'yogurt', 'curd', 'ghee'],
  meat: ['chicken', 'beef', 'pork', 'lamb', 'mutton', 'bacon'],
  seafood: ['fish', 'shrimp', 'prawn', 'crab'],
  gluten: ['wheat', 'flour', 'bread', 'pasta'],
};

const FILLER = new Set(['a', 'an', 'the', 'some', 'any', 'my', 'your', 'lots', 'of', 'in', 'on', 'it', 'me', 'something', 'anything', 'to', 'for', 'and', 'or', 'that', 'is', 'are']);

function unique<T>(arr: T[]): T[] {
  return [...new Set(arr)];
}

/** Expands a typed exclusion ("nuts", "dairy") into the concrete ingredient words to look for; other words map to themselves. */
export function expandExclusions(words: string[]): string[] {
  const out: string[] = [];
  for (const w of words) {
    const key = w.toLowerCase().trim();
    out.push(...(EXCLUDE_EXPAND[key] ?? EXCLUDE_EXPAND[key.replace(/s$/, '')] ?? [key]));
  }
  return [...new Set(out)];
}

/** Whole-word negations: "no nuts", "without onion", "nut free", "avoid mushrooms" (kept as typed; expanded at ranking time). */
function parseExclusions(text: string): string[] {
  const out: string[] = [];
  const push = (raw: string) => {
    const w = raw.trim();
    if (!w || FILLER.has(w) || w.length < 2) return;
    if (/^(gluten|dairy|lactose)$/.test(w) && /\b(gluten|dairy|lactose)[- ]free\b/.test(text)) return; // handled as a diet
    out.push(w);
  };
  for (const m of text.matchAll(/\b(?:no|without|except|avoid|skip|not too much|hold the)\s+([a-z]{2,20})(?:\s+(?:and|or|,)\s+([a-z]{2,20}))?/g)) {
    push(m[1]);
    if (m[2]) push(m[2]);
  }
  for (const m of text.matchAll(/\b([a-z]{2,15})[- ]free\b/g)) {
    if (!/^(gluten|dairy|lactose|sugar|guilt|fat)$/.test(m[1])) push(m[1]);
  }
  return unique(out).slice(0, 6);
}

function parseIncludes(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\b(?:with|using|containing|have|got|leftover|left over)\s+([a-z][a-z ,&'-]{1,40})/g)) {
    for (const part of m[1].split(/,| and | & /)) {
      const words = part.trim().split(/\s+/).filter((w) => !FILLER.has(w));
      const phrase = words.slice(0, 2).join(' ').slice(0, 30);
      if (phrase.length >= 3 && !/^(no|out|kick|that)$/.test(phrase)) out.push(phrase);
    }
  }
  for (const m of text.matchAll(DISH_WORDS)) out.push(m[0].replace(/s$/, ''));
  return unique(out).slice(0, 6);
}

function parseTime(text: string): number | null {
  const mins =
    text.match(/\b(?:under|within|less than|in|max(?:imum)?|at most|upto|up to|<)\s*(\d{1,3})\s*(?:min(?:ute)?s?|mins?)\b/) ??
    text.match(/\b(\d{1,3})[\s-]*(?:min(?:ute)?s?|mins?)\b/);
  if (mins) return Math.max(5, Math.min(240, parseInt(mins[1], 10)));
  const hrs = text.match(/\b(\d(?:\.\d)?)\s*(?:hours?|hrs?)\b/);
  if (hrs) return Math.max(5, Math.min(240, Math.round(parseFloat(hrs[1]) * 60)));
  if (has(text, /\b(half an hour|half[- ]hour)\b/)) return 30;
  if (has(text, /\b(an hour|one hour)\b/)) return 60;
  if (has(text, /\b(quick|quickly|fast|speedy|in a hurry|no time|express|lazy|busy|effortless|weeknight)\b/)) return 30;
  return null;
}

/** Deterministic parse of a craving into filters. Never throws. */
export function parseMoodRules(query: string): MoodFilters {
  const text = ` ${String(query ?? '').toLowerCase().replace(/[^a-z0-9\s,&'<-]/g, ' ').replace(/\s+/g, ' ')} `.trim();
  const f = emptyFilters();
  f.maxMinutes = parseTime(text);
  f.categories = CATEGORY_RULES.filter(([, re]) => re.test(text)).map(([c]) => c).slice(0, 3);
  f.diet = DIET_RULES.find(([, re]) => re.test(text))?.[0] ?? 'none';
  f.cuisines = CUISINE_RULES.filter(([, re]) => re.test(text)).map(([c]) => c).slice(0, 3);
  f.flavors = FLAVOR_RULES.filter(([, re]) => re.test(text)).map(([t]) => t).slice(0, 4);
  f.vibe = VIBE_RULES.filter(([, re]) => re.test(text)).map(([v]) => v).slice(0, 3);
  f.temperature = has(text, HOT_RE) ? 'hot' : has(text, COLD_RE_Q) ? 'cold' : 'any';
  if (has(text, /\b(easy|simple|beginner|no[- ]fuss|lazy|effortless)\b/)) f.difficulty = 'Easy';
  else if (has(text, /\b(challenging|advanced|elaborate|project)\b/)) f.difficulty = 'Hard';
  f.exclude = parseExclusions(text);
  f.include = parseIncludes(text).filter((w) => !f.exclude.includes(w));
  f.summary = describeFilters(f);
  return f;
}

/** AI values win for scalars, arrays are unioned (capped), exclusions always include the rule-parsed negations. */
export function mergeFilters(ai: MoodFilters | null, rules: MoodFilters): MoodFilters {
  if (!ai) return rules;
  const merged: MoodFilters = {
    maxMinutes: ai.maxMinutes ?? rules.maxMinutes,
    categories: unique([...ai.categories, ...rules.categories]).slice(0, 3),
    cuisines: unique([...ai.cuisines, ...rules.cuisines]).slice(0, 4),
    diet: ai.diet !== 'none' ? ai.diet : rules.diet,
    flavors: unique([...ai.flavors, ...rules.flavors]).slice(0, 4),
    temperature: ai.temperature !== 'any' ? ai.temperature : rules.temperature,
    difficulty: ai.difficulty ?? rules.difficulty,
    include: unique([...ai.include, ...rules.include]).slice(0, 6),
    exclude: unique([...rules.exclude, ...ai.exclude]).slice(0, 6),
    vibe: unique([...ai.vibe, ...rules.vibe]).slice(0, 3),
    summary: ai.summary,
  };
  merged.summary = describeFilters(merged);
  return merged;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export interface FilterChip {
  id: string;
  label: string;
  /** returns the filters with this chip removed */
  remove: (f: MoodFilters) => MoodFilters;
}

/** Removable chips shown under the mood search box ("Understood: ..."). */
export function chipsOf(f: MoodFilters): FilterChip[] {
  const chips: FilterChip[] = [];
  if (f.maxMinutes) chips.push({ id: 'time', label: `Under ${f.maxMinutes} min`, remove: (x) => ({ ...x, maxMinutes: null }) });
  for (const c of f.categories) chips.push({ id: `cat:${c}`, label: c, remove: (x) => ({ ...x, categories: x.categories.filter((v) => v !== c) }) });
  for (const c of f.cuisines) chips.push({ id: `cui:${c}`, label: c, remove: (x) => ({ ...x, cuisines: x.cuisines.filter((v) => v !== c) }) });
  if (f.diet !== 'none') chips.push({ id: 'diet', label: cap(f.diet.replace('_', '-')), remove: (x) => ({ ...x, diet: 'none' }) });
  for (const t of f.flavors) chips.push({ id: `fl:${t}`, label: cap(t), remove: (x) => ({ ...x, flavors: x.flavors.filter((v) => v !== t) }) });
  for (const v of f.vibe) chips.push({ id: `vb:${v}`, label: cap(v), remove: (x) => ({ ...x, vibe: x.vibe.filter((s) => s !== v) }) });
  if (f.temperature !== 'any') chips.push({ id: 'temp', label: f.temperature === 'hot' ? 'Served hot' : 'Served cold', remove: (x) => ({ ...x, temperature: 'any' }) });
  if (f.difficulty) chips.push({ id: 'diff', label: f.difficulty, remove: (x) => ({ ...x, difficulty: null }) });
  for (const w of f.include) chips.push({ id: `inc:${w}`, label: `With ${w}`, remove: (x) => ({ ...x, include: x.include.filter((v) => v !== w) }) });
  for (const w of f.exclude) chips.push({ id: `exc:${w}`, label: `No ${w}`, remove: (x) => ({ ...x, exclude: x.exclude.filter((v) => v !== w) }) });
  return chips;
}

/** "Quick (<= 30 min) - spicy - comfort - served hot" */
export function describeFilters(f: MoodFilters): string {
  return chipsOf(f)
    .map((c) => c.label)
    .join(' · ')
    .slice(0, 120); // the request schema caps `summary` at 120 characters (filters are POSTed back when a chip is removed)
}

export const isEmptyFilters = (f: MoodFilters): boolean => chipsOf(f).length === 0;

export const MOOD_EXAMPLES = ['cozy and warm for a rainy evening', 'light and fresh lunch under 20 minutes', 'high-protein vegetarian dinner', 'a sweet treat with no nuts'];
