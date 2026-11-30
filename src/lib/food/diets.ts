/**
 * Diet compliance + classification.
 *
 * ## Definitions (Indian-market conventions, see ARCHITECTURE.md section 7b)
 *  - vegetarian   lacto-vegetarian: no meat, poultry, fish/seafood or EGG (dairy and honey are fine)
 *  - eggetarian   vegetarian + eggs
 *  - pescatarian  no meat or poultry (fish, eggs, dairy fine)
 *  - vegan        nothing animal-derived at all (meat, fish, egg, dairy, honey, gelatin, carmine ...)
 *  - dairy_free / gluten_free   no milk-derived / no gluten-containing ingredient (allergen engine, confidence >= 0.7)
 *  - jain         vegetarian without root vegetables (onion, garlic, potato, carrot, fresh ginger ...), mushrooms,
 *                 yeast, wine and honey. Dry ginger / ginger powder are allowed.
 *  - paleo        no grains, legumes, dairy, bakery, refined sugar or soy/peanut
 *  - keto / low_carb / high_protein   ENERGY-RATIO diets, computed from the recipe's own nutrition:
 *        keto          net carbs (carbs - fiber) <= 10 % of calories
 *        low_carb      net carbs <= 25 % of calories
 *        high_protein  protein >= 25 % of calories
 *      `servings` / `perServing` only ever TIGHTEN these rules (keto: <= 30 g net carbs per serving; high_protein:
 *      >= 15 g protein per serving). They need weights; if fewer than 60 % of the ingredient lines could be weighed
 *      they fall back to a name-based heuristic.
 *
 * ## Alternatives
 * "Chicken or tofu" violates a diet only when EVERY option does; otherwise the line is a warning ("pick the tofu").
 *
 * ## Classification is upward-closed
 * `classifyDiets` returns every diet the recipe complies with, so a vegan recipe automatically also carries
 * vegetarian, eggetarian, pescatarian and dairy_free.
 *
 * Warnings (not violations): animal rennet in parmesan-style cheeses, "possible"-level allergen evidence (curry paste
 * may hold shrimp paste), maybe-animal additives (E471, E920), borderline macro ratios, incomplete nutrition data.
 */
import { analyzeIngredients, ALLERGEN_LABELS, splitAlternativeParts } from './allergens';
import type { AllergenFinding, IngredientAnalysis } from './allergens';
import { macroCalorieShare } from './nutrients';
import { computeNutrition } from './nutrition';
import { freeFromClaims, keywordFlagsFor, resolveIngredient, ROOT_VEG_RE } from './resolve';
import type { ResolvedIngredient } from './resolve';
import { DIET_IDS } from './types';
import type { AllergenId, DietId, Nutrients, ParsedIngredient } from './types';
import { DIET_LEXICON } from '@/features/dietary/data/diet-lexicon';
import type { DietTag } from '@/features/dietary/data/diet-lexicon';
import { PhraseTrie, phraseStems, tokenize } from '@/features/dietary/lib/matching';

type Violation = { ingredient: string; reason: string };

export interface DietOptions {
  /** Number of servings the ingredient list makes (enables per-serving protein / carb sanity checks). */
  servings?: number;
  /** Known per-serving nutrition (e.g. `recipe.nutrition.perServing`); preferred over recomputing from ingredients. */
  perServing?: Nutrients;
}

export interface DietReport {
  diet: DietId;
  compliant: boolean;
  violations: Violation[];
  warnings: Violation[];
  /** energy-ratio diets: netCarbShare, proteinShare, coverage, netCarbsPerServing, proteinPerServing (when known) */
  metrics?: Record<string, number>;
}

const REFINED_SUGAR_IDS = new Set(['sugar', 'brown_sugar', 'icing_sugar']);
const NON_PALEO_CATEGORIES = new Set(['grain', 'legume', 'dairy', 'bakery']);

// ---------------------------------------------------------------------------------------------------------------------
// Lazy diet-lexicon trie
// ---------------------------------------------------------------------------------------------------------------------

interface TagHit {
  tag: DietTag;
  why: string;
}
let tagTrie: PhraseTrie<TagHit> | null = null;
function getTagTrie(): PhraseTrie<TagHit> {
  if (tagTrie) return tagTrie;
  const t = new PhraseTrie<TagHit>();
  for (const g of DIET_LEXICON) for (const term of g.terms) t.insert(phraseStems(term), { tag: g.tag, why: g.why });
  tagTrie = t;
  return t;
}

/** tag -> first matched phrase (as written in the ingredient) */
function lexiconTags(text: string): Map<DietTag, string> {
  const tokens = tokenize(text);
  const out = new Map<DietTag, string>();
  for (const m of getTagTrie().scan(tokens.map((t) => t.stem))) {
    if (!out.has(m.payload.tag)) out.set(m.payload.tag, tokens.slice(m.start, m.start + m.len).map((t) => t.raw).join(' '));
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Per-option facts
// ---------------------------------------------------------------------------------------------------------------------

interface Flags {
  meat?: string;
  seafood?: string;
  egg?: string;
  dairy?: string;
  honey?: string;
  animal?: string;
  rennet?: string;
  root?: string;
  fungus?: string;
  /** an allowed dry spice form (ginger powder) was seen */
  safe?: boolean;
  maybeAnimal?: string;
}

interface Unit {
  r: ResolvedIngredient;
  analysis: IngredientAnalysis | null;
  flags: Flags;
}

interface Group {
  name: string;
  options: Unit[];
}

/** a finding backed by the dictionary at >= 0.7 on its own (catalogue-only tags such as "dark chocolate -> milk" are precautionary) */
function dictionaryBacked(f: AllergenFinding): boolean {
  return f.level !== 'trace' && f.evidence.some((e) => (e.layer === 'synonym' || e.layer === 'implicit') && e.confidence >= 0.7);
}

function buildFlags(r: ResolvedIngredient, analysis: IngredientAnalysis | null): Flags {
  const f = r.food;
  const kw = keywordFlagsFor(r);
  const claims = freeFromClaims(r.text);
  const out: Flags = {};
  const veganClaim = claims.vegan && !kw.meat && !kw.seafood && !f?.isMeat && !f?.isSeafood;
  if (!veganClaim) {
    const meat = f?.isMeat ? f.name : kw.meat;
    const seafood = f?.isSeafood ? f.name : kw.seafood;
    const egg = claims.eggs ? undefined : f?.isEgg ? f.name : kw.egg;
    const dairy = claims.milk ? undefined : f?.isDairy ? f.name : kw.dairy;
    const honey = f?.id === 'honey' ? 'honey' : kw.honey;
    if (meat) out.meat = meat;
    if (seafood) out.seafood = seafood;
    if (egg) out.egg = egg;
    if (dairy) out.dairy = dairy;
    if (honey) out.honey = honey;
    if (f?.isAnimal && !meat && !seafood && !egg && !dairy && !honey) out.animal = f.name;
  }

  // dictionary-backed allergen evidence (hidden dairy / egg / seafood the catalogue does not tag as animal)
  for (const fi of analysis?.findings ?? []) {
    if (!dictionaryBacked(fi) || fi.confidence < 0.7) continue;
    const word = fi.evidence.find((e) => e.layer === 'synonym' || e.layer === 'implicit')?.matched ?? fi.ingredient;
    if (fi.allergen === 'milk') out.dairy ??= word;
    else if (fi.allergen === 'eggs') out.egg ??= word;
    else if (fi.allergen === 'fish' || fi.allergen === 'crustaceans' || fi.allergen === 'molluscs') out.seafood ??= word;
  }

  // diet lexicon: gelatin, carmine, honey synonyms, rennet cheeses, root vegetables, fungi
  if (!(f?.category === 'spice_herb' && !f.isRootVegetable)) {
    const tags = lexiconTags(r.text);
    if (tags.has('meat') && !veganClaim) out.meat ??= tags.get('meat');
    if (tags.has('animal')) out.animal ??= tags.get('animal');
    if (tags.has('honey')) out.honey ??= tags.get('honey');
    if (tags.has('rennet')) out.rennet = tags.get('rennet');
    if (tags.has('fungus')) out.fungus = tags.get('fungus');
    if (tags.has('safe')) out.safe = true;
    if (tags.has('root') && !out.safe) out.root = tags.get('root');
  } else if (f && f.category === 'spice_herb') {
    const tags = lexiconTags(r.text);
    if (tags.has('honey')) out.honey ??= tags.get('honey');
  }
  if (!out.safe) {
    if (f?.isRootVegetable) out.root ??= f.name;
    else if (!f) {
      const m = r.text.match(ROOT_VEG_RE);
      if (m) out.root ??= m[1].toLowerCase();
    }
  }
  if (f && (f.id === 'mushroom' || f.id === 'yeast' || f.id === 'wine')) out.fungus ??= f.name;

  // additives (E120, E441 ...)
  for (const a of analysis?.additives ?? []) {
    if (a.animal === 'always') {
      if (a.meat) out.meat ??= `${a.code} ${a.name}`;
      else out.animal ??= `${a.code} ${a.name}`;
    } else if (a.animal === 'maybe') out.maybeAnimal ??= `${a.code} ${a.name}`;
  }
  return out;
}

function paleoViolation(r: ResolvedIngredient): string | null {
  const f = r.food;
  if (!f) return null;
  if (NON_PALEO_CATEGORIES.has(f.category)) return `${f.name} is a ${f.category === 'bakery' ? 'bakery/grain product' : f.category} (not paleo)`;
  if (REFINED_SUGAR_IDS.has(f.id)) return 'refined sugar is not paleo';
  if (f.allergens.includes('soy') || f.allergens.includes('peanuts')) return `${f.name} contains soy/peanut (legume, not paleo)`;
  return null;
}

function strongest(u: Unit, allergen: AllergenId): AllergenFinding | undefined {
  return u.analysis?.findings.filter((f) => f.allergen === allergen && f.level !== 'trace').sort((a, b) => b.confidence - a.confidence)[0];
}

function violationFor(u: Unit, diet: DietId): string | null {
  const fl = u.flags;
  switch (diet) {
    case 'vegetarian':
      if (fl.meat) return `contains meat (${fl.meat})`;
      if (fl.seafood) return `contains fish/seafood (${fl.seafood})`;
      if (fl.egg) return `contains egg (${fl.egg})`;
      if (fl.animal) return `contains an animal-derived ingredient (${fl.animal})`;
      return null;
    case 'eggetarian':
      if (fl.meat) return `contains meat (${fl.meat})`;
      if (fl.seafood) return `contains fish/seafood (${fl.seafood})`;
      if (fl.animal) return `contains an animal-derived ingredient (${fl.animal})`;
      return null;
    case 'pescatarian':
      return fl.meat ? `contains meat (${fl.meat})` : null;
    case 'vegan':
      if (fl.meat) return `contains meat (${fl.meat})`;
      if (fl.seafood) return `contains fish/seafood (${fl.seafood})`;
      if (fl.egg) return `contains egg (${fl.egg})`;
      if (fl.dairy) return `contains dairy (${fl.dairy})`;
      if (fl.honey) return 'contains honey';
      if (fl.animal) return `is animal-derived (${fl.animal})`;
      return null;
    case 'jain':
      if (fl.meat) return `contains meat (${fl.meat})`;
      if (fl.seafood) return `contains fish/seafood (${fl.seafood})`;
      if (fl.egg) return `contains egg (${fl.egg})`;
      if (fl.honey) return 'contains honey (avoided in Jain diets)';
      if (fl.animal) return `contains an animal-derived ingredient (${fl.animal})`;
      if (fl.root) return `${fl.root} is a root vegetable / allium (not eaten in Jain diets)`;
      if (fl.fungus) return `${fl.fungus} is a fungus or fermented alcohol (avoided in Jain diets)`;
      return null;
    case 'paleo':
      return paleoViolation(u.r);
    case 'gluten_free': {
      const f = strongest(u, 'gluten');
      return f && f.confidence >= 0.7 ? `contains gluten (${f.evidence[0]?.matched ?? u.r.name})` : null;
    }
    case 'dairy_free': {
      const f = strongest(u, 'milk');
      return f && f.confidence >= 0.7 ? `contains dairy (${f.evidence[0]?.matched ?? u.r.name})` : null;
    }
    default:
      return null;
  }
}

function warningFor(u: Unit, diet: DietId): string | null {
  const fl = u.flags;
  const possible = (...ids: AllergenId[]): string | null => {
    for (const id of ids) {
      const f = strongest(u, id);
      if (f && f.confidence >= 0.4 && f.confidence < 0.7) return `may contain ${ALLERGEN_LABELS[id].toLowerCase()} (${f.evidence[0]?.matched ?? u.r.name}, ${Math.round(f.confidence * 100)}% sure)`;
    }
    return null;
  };
  switch (diet) {
    case 'vegetarian':
    case 'jain':
      return (fl.rennet && `${fl.rennet} is traditionally made with animal rennet`) || possible('fish', 'crustaceans', 'molluscs', 'eggs') || (fl.maybeAnimal && `${fl.maybeAnimal} may be animal-derived`) || null;
    case 'eggetarian':
      return (fl.rennet && `${fl.rennet} is traditionally made with animal rennet`) || possible('fish', 'crustaceans', 'molluscs') || (fl.maybeAnimal && `${fl.maybeAnimal} may be animal-derived`) || null;
    case 'vegan':
      return possible('milk', 'eggs', 'fish', 'crustaceans', 'molluscs') || (fl.maybeAnimal && `${fl.maybeAnimal} may be animal-derived`) || null;
    case 'gluten_free':
      return possible('gluten');
    case 'dairy_free':
      return possible('milk');
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------------------------------------------------

interface Ctx {
  groups: Group[];
  /** first option of every group (what the nutrition maths uses) */
  parsed: ParsedIngredient[];
  nut?: ReturnType<typeof computeNutrition>;
}

function buildContext(ings: Array<string | ParsedIngredient>): Ctx {
  type Pending = { name: string; inputs: (string | ParsedIngredient)[] };
  const pending: Pending[] = [];
  for (const i of Array.isArray(ings) ? ings : []) {
    try {
      const r = resolveIngredient(i);
      if (!r) continue;
      const raw = String(r.parsed.raw || r.name || '');
      const parts = splitAlternativeParts(raw);
      pending.push({ name: r.name, inputs: parts.length > 1 ? parts : [i] });
    } catch {
      /* skip unparseable entries */
    }
  }
  const flat = pending.flatMap((p) => p.inputs);
  const analysis = analyzeIngredients(flat);
  const byIndex = new Map<number, IngredientAnalysis>(analysis.items.map((a) => [a.index, a]));

  const groups: Group[] = [];
  const parsed: ParsedIngredient[] = [];
  let k = 0;
  for (const p of pending) {
    const options: Unit[] = [];
    for (const input of p.inputs) {
      const idx = k++;
      let r: ResolvedIngredient | null = null;
      try {
        r = resolveIngredient(input);
      } catch {
        r = null;
      }
      if (!r) continue;
      const a = byIndex.get(idx) ?? null;
      options.push({ r, analysis: a, flags: buildFlags(r, a) });
    }
    if (options.length === 0) continue;
    groups.push({ name: p.name, options });
    parsed.push(options[0].r.parsed);
  }
  return { groups, parsed };
}

// ---------------------------------------------------------------------------------------------------------------------
// Energy-ratio diets
// ---------------------------------------------------------------------------------------------------------------------

const netCarbs100 = (r: ResolvedIngredient): number => (r.food ? Math.max(0, r.food.per100g.carbs - r.food.per100g.fiber) : 0);
const carbDense = (r: ResolvedIngredient, threshold: number): boolean => !!r.food && r.food.category !== 'spice_herb' && netCarbs100(r) >= threshold;

function energyDiet(ctx: Ctx, diet: 'keto' | 'low_carb' | 'high_protein', opts?: DietOptions): DietReport {
  const report: DietReport = { diet, compliant: true, violations: [], warnings: [] };
  if (ctx.groups.length === 0) return { ...report, compliant: false, violations: [{ ingredient: '(recipe)', reason: 'no ingredients to evaluate' }] };

  const nut = (ctx.nut ??= computeNutrition(ctx.parsed));
  const servings = opts?.servings && opts.servings > 0 ? opts.servings : null;
  const per = opts?.perServing && opts.perServing.calories > 20 ? opts.perServing : null;
  const weighed = per !== null || (nut.coverage >= 0.6 && nut.total.calories > 20);

  if (weighed) {
    // `per` (stored per-serving data) and `total` have the same ratios; per-serving gram checks use whichever exists.
    const basis = per ?? nut.total;
    const perServing = per ?? (servings ? { ...nut.total, protein: nut.total.protein / servings, carbs: nut.total.carbs / servings, fiber: nut.total.fiber / servings } : null);
    const share = macroCalorieShare(basis);
    const net = Math.max(0, basis.carbs - basis.fiber);
    const netShare = (net * 4) / basis.calories;
    const netPerServing = perServing ? Math.max(0, perServing.carbs - perServing.fiber) : null;
    report.metrics = { netCarbShare: Math.round(netShare * 1000) / 1000, proteinShare: Math.round(share.protein * 1000) / 1000, coverage: nut.coverage };
    if (netPerServing !== null) report.metrics.netCarbsPerServing = Math.round(netPerServing * 10) / 10;
    if (perServing) report.metrics.proteinPerServing = Math.round(perServing.protein * 10) / 10;

    if (diet === 'keto') {
      const tooHigh = netShare > 0.1 || (netPerServing !== null && netPerServing > 30);
      if (tooHigh) report.violations.push({ ingredient: '(recipe)', reason: netShare > 0.1 ? `net carbs are ${Math.round(netShare * 100)}% of calories (keto needs <= 10%)` : `${Math.round(netPerServing as number)} g net carbs per serving (keto needs <= 30 g)` });
      else if (netShare > 0.07) report.warnings.push({ ingredient: '(recipe)', reason: `net carbs are ${Math.round(netShare * 100)}% of calories, close to the keto limit of 10%` });
    } else if (diet === 'low_carb') {
      if (netShare > 0.25) report.violations.push({ ingredient: '(recipe)', reason: `net carbs are ${Math.round(netShare * 100)}% of calories (low-carb needs <= 25%)` });
      else if (netShare > 0.2) report.warnings.push({ ingredient: '(recipe)', reason: `net carbs are ${Math.round(netShare * 100)}% of calories, close to the low-carb limit of 25%` });
    } else {
      const pServing = perServing ? perServing.protein : null;
      if (share.protein < 0.25 || (pServing !== null && pServing < 15)) {
        report.violations.push({ ingredient: '(recipe)', reason: share.protein < 0.25 ? `protein is only ${Math.round(share.protein * 100)}% of calories (high-protein needs >= 25%)` : `only ${Math.round(pServing as number)} g protein per serving (high-protein needs >= 15 g)` });
      } else if (share.protein < 0.3) {
        report.warnings.push({ ingredient: '(recipe)', reason: `protein is ${Math.round(share.protein * 100)}% of calories, close to the high-protein limit of 25%` });
      }
    }
    report.compliant = report.violations.length === 0;
    return report;
  }

  // name-based fallback (quantities missing)
  report.warnings.push({ ingredient: '(recipe)', reason: `nutrition data is incomplete (${Math.round(nut.coverage * 100)}% of ingredients weighed): judged from ingredient names` });
  const resolved = ctx.groups.map((g) => g.options[0].r);
  if (diet === 'high_protein') {
    const has = resolved.some((r) => r.food && (r.food.isMeat || r.food.isSeafood || r.food.isEgg || (r.food.per100g.protein >= 15 && r.food.category !== 'spice_herb')));
    if (!has) report.violations.push({ ingredient: '(recipe)', reason: 'no protein-rich ingredient found' });
  } else {
    const threshold = diet === 'keto' ? 30 : 45;
    for (const r of resolved.filter((x) => carbDense(x, threshold))) {
      report.violations.push({ ingredient: r.name, reason: `${r.food!.name} is carb-dense (${Math.round(netCarbs100(r))}g net carbs per 100g)` });
    }
  }
  report.compliant = report.violations.length === 0;
  return report;
}

function evaluate(ctx: Ctx, diet: DietId, opts?: DietOptions): DietReport {
  if (!(DIET_IDS as readonly string[]).includes(diet)) return { diet, compliant: true, violations: [], warnings: [] };
  if (diet === 'keto' || diet === 'low_carb' || diet === 'high_protein') return energyDiet(ctx, diet, opts);

  const report: DietReport = { diet, compliant: true, violations: [], warnings: [] };
  for (const g of ctx.groups) {
    const reasons = g.options.map((u) => violationFor(u, diet));
    if (reasons.every((x) => x !== null)) {
      report.violations.push({ ingredient: g.name, reason: reasons[0] as string });
      continue;
    }
    const okIndex = reasons.findIndex((x) => x === null);
    if (g.options.length > 1 && reasons.some((x) => x !== null)) {
      report.warnings.push({ ingredient: g.name, reason: `offers an option that is not ${diet.replace('_', '-')} (${reasons.find((x) => x !== null)}); choose "${g.options[okIndex].r.name}"` });
      continue;
    }
    const w = g.options.map((u) => warningFor(u, diet)).find((x) => x);
    if (w) report.warnings.push({ ingredient: g.name, reason: w });
  }
  report.compliant = report.violations.length === 0;
  return report;
}

// ---------------------------------------------------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------------------------------------------------

/** Compliance with explanations: violations (definite) and warnings (possible / uncertain). */
export function checkDietDetailed(ings: Array<string | ParsedIngredient>, diet: DietId, opts?: DietOptions): DietReport {
  return evaluate(buildContext(ings), diet, opts);
}

export function checkDiet(
  ings: Array<string | ParsedIngredient>,
  diet: DietId,
  opts?: DietOptions
): { compliant: boolean; violations: { ingredient: string; reason: string }[] } {
  const { compliant, violations } = checkDietDetailed(ings, diet, opts);
  return { compliant, violations };
}

/** Every diet the ingredient list complies with (upward-closed: vegan => vegetarian, eggetarian, pescatarian, dairy_free). */
export function classifyDiets(ings: Array<string | ParsedIngredient>, opts?: DietOptions): DietId[] {
  const ctx = buildContext(ings);
  if (ctx.groups.length === 0) return [];
  return DIET_IDS.filter((d) => evaluate(ctx, d, opts).compliant);
}

/** All diets at once (compliance matrix for the label scanner / recipe checker); shares one analysis pass. */
export function checkAllDiets(ings: Array<string | ParsedIngredient>, opts?: DietOptions): DietReport[] {
  const ctx = buildContext(ings);
  return DIET_IDS.map((d) => evaluate(ctx, d, opts));
}
