/**
 * Recipe Safety Score (0-100) for one recipe and one profile. Pure + deterministic. SERVER-side (pulls the food engine).
 *
 *   risk_allergen = 1 - PROD_A (1 - c_A)        c_A = strongest non-trace finding for each profile allergen
 *   P_allergen    = round(90 * risk_allergen)   P_trace   = min(24, 12 * trace hits on profile allergens)
 *   P_diet        strict diets 45 + 8*(violations-1) cap 70, +6 per warning (cap 12); paleo 30 + 5*(v-1) cap 50;
 *                 keto / low_carb / high_protein: 30 when non-compliant, 15 when borderline
 *   P_intolerance min(24, 12 * matched intolerances)     P_dislike min(18, 6 * matched dislikes)
 *   score = clamp(100 - sum(P), 0, 100); any certain profile-allergen hit caps it at 10, any likely hit at 25
 *   verdict: certain/likely profile-allergen hit -> unsafe; else >=85 safe, >=60 caution, >=30 risky, else unsafe
 * Every term is returned in `breakdown` and every warning names the offending ingredient and the evidence layer.
 */
import { analyzeIngredients, ALLERGEN_LABELS, LAYER_LABEL } from '@/lib/food/allergens';
import type { AllergenAnalysis, AllergenFinding } from '@/lib/food/allergens';
import { checkAllDiets } from '@/lib/food/diets';
import type { DietReport } from '@/lib/food/diets';
import { parseIngredientLine, parseRecipeIngredient } from '@/lib/food/parse';
import type { AllergenId, DietId, Nutrients, ParsedIngredient } from '@/lib/food/types';
import { DIET_META, INTOLERANCES, intoleranceLabel } from '../data/allergen-meta';
import type { IntoleranceDef } from '../data/allergen-meta';
import { suggestSwap } from '../data/swaps';
import type { ProfileDTO, SafetyBrief, SafetyReport, SafetyWarning, Verdict } from '../types';
import { containsRun, normalize, tokenize } from './matching';

export interface RecipeInput {
  title?: string;
  servings?: number;
  /** `{name, quantity}` rows (a stored recipe) or free-text lines ("2 cups chopped onions") */
  ingredients: (string | { name: string; quantity?: string })[];
  nutrition?: { perServing?: Nutrients } | null;
}

export interface AnalyzeOptions {
  /** treat intolerances as hard (any match -> unsafe) */
  strictIntolerances?: boolean;
  /** evaluate against this diet instead of `profile.dietType` (what-if) */
  dietOverride?: DietId | 'none';
}

const pct = (c: number) => `${Math.round(c * 100)}%`;
const layerOf = (f: AllergenFinding) => LAYER_LABEL[f.evidence[0]?.layer ?? 'catalog'];

function parseAll(recipe: RecipeInput): ParsedIngredient[] {
  const out: ParsedIngredient[] = [];
  for (const i of Array.isArray(recipe.ingredients) ? recipe.ingredients : []) {
    try {
      out.push(typeof i === 'string' ? parseIngredientLine(i) : parseRecipeIngredient(String(i?.name ?? ''), String(i?.quantity ?? '')));
    } catch {
      /* skip */
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Intolerances and dislikes
// ---------------------------------------------------------------------------------------------------------------------

export interface SoftMatch {
  label: string;
  ingredient: string;
  reason: string;
}

function intoleranceDef(value: string): IntoleranceDef | null {
  const v = normalize(value);
  return INTOLERANCES.find((i) => normalize(i.id) === v || i.aliases.some((a) => normalize(a) === v)) ?? null;
}

/** O(I * (n + terms)): allergen findings, ingredient phrases and additive flags that trigger each intolerance. */
export function matchIntolerances(intolerances: string[], analysis: AllergenAnalysis): SoftMatch[] {
  const out: SoftMatch[] = [];
  const seen = new Set<string>();
  const push = (m: SoftMatch) => {
    const k = `${m.label}|${m.ingredient}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push(m);
    }
  };
  for (const raw of intolerances) {
    const def = intoleranceDef(raw);
    const label = intoleranceLabel(raw);
    const terms = (def?.terms ?? (def?.allergens ? [] : [raw])).map((t) => tokenize(t).map((x) => x.stem)).filter((t) => t.length);
    for (const f of analysis.findings) {
      if (f.level === 'trace' || !def?.allergens?.includes(f.allergen)) continue;
      push({ label, ingredient: f.ingredient, reason: `${f.ingredient} contains ${ALLERGEN_LABELS[f.allergen].toLowerCase()} (${pct(f.confidence)})` });
    }
    for (const item of analysis.items) {
      const stems = tokenize(item.text).map((t) => t.stem);
      const hit = terms.find((t) => containsRun(stems, t));
      if (hit) push({ label, ingredient: item.name, reason: `${item.name} contains ${hit.join(' ')}` });
    }
    if (def?.additive) {
      for (const a of analysis.additives) {
        if (a.intolerances?.includes(def.id)) push({ label, ingredient: a.ingredient, reason: `${a.code} (${a.name}) is a flavour-enhancer additive` });
      }
    }
  }
  return out;
}

export function matchDislikes(dislikes: string[], analysis: AllergenAnalysis): SoftMatch[] {
  const out: SoftMatch[] = [];
  for (const d of dislikes) {
    const phrase = tokenize(d).map((t) => t.stem);
    if (phrase.length === 0) continue;
    for (const item of analysis.items) {
      if (containsRun(tokenize(item.text).map((t) => t.stem), phrase)) out.push({ label: d, ingredient: item.name, reason: `you dislike ${d}` });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------------------------------------------------

const SEVERITY_ORDER: Record<SafetyWarning['severity'], number> = { danger: 0, warning: 1, info: 2 };

export function toBrief(report: SafetyReport): SafetyBrief {
  return { score: report.score, verdict: report.verdict, dangerCount: report.warnings.filter((w) => w.severity === 'danger').length, ...(report.warnings[0] ? { top: report.warnings[0].message } : {}) };
}

/** Analyse a recipe for a profile (or neutrally when `profile` is null). Never throws. */
export function analyzeRecipe(recipe: RecipeInput, profile: ProfileDTO | null, opts: AnalyzeOptions = {}): SafetyReport {
  const parsed = parseAll(recipe);
  const analysis = analyzeIngredients(parsed);
  const servings = recipe.servings && recipe.servings > 0 ? recipe.servings : undefined;
  const perServing = recipe.nutrition?.perServing && recipe.nutrition.perServing.calories > 20 ? recipe.nutrition.perServing : undefined;
  const dietReports: DietReport[] = checkAllDiets(parsed, { servings, perServing });
  const satisfiesDiets = dietReports.filter((d) => d.compliant).map((d) => d.diet);

  const reliability: SafetyReport['reliability'] = analysis.recognition >= 0.85 ? 'high' : analysis.recognition >= 0.6 ? 'medium' : 'low';
  const base = {
    reliability,
    allergens: analysis.findings,
    satisfiesDiets,
    meta: { engine: 'rules' as const },
  };

  if (!profile) {
    return {
      ...base,
      score: 100,
      verdict: 'safe',
      dangerCount: 0,
      profileMatches: [],
      diet: { required: null, compliant: null, violations: [], warnings: [] },
      warnings: [],
      breakdown: [],
      suggestions: [],
      personal: false,
    };
  }

  const warnings: SafetyWarning[] = [];
  const breakdown: { label: string; delta: number }[] = [];
  const suggestions: SafetyReport['suggestions'] = [];
  const addSuggestion = (ingredient: string, hint: { allergen?: AllergenId; diet?: DietId }) => {
    if (suggestions.length >= 6 || suggestions.some((s) => s.ingredient === ingredient)) return;
    const s = suggestSwap(ingredient, hint);
    if (s) suggestions.push({ ingredient, ...s });
  };

  // ---- allergens
  const mine = new Set<AllergenId>(profile.allergens);
  const profileMatches = analysis.findings.filter((f) => mine.has(f.allergen));
  const real = profileMatches.filter((f) => f.level !== 'trace');
  const trace = profileMatches.filter((f) => f.level === 'trace');
  const strongest = new Map<AllergenId, AllergenFinding>();
  for (const f of real) if (!strongest.has(f.allergen) || f.confidence > (strongest.get(f.allergen) as AllergenFinding).confidence) strongest.set(f.allergen, f);
  const risk = 1 - Array.from(strongest.values()).reduce((p, f) => p * (1 - f.confidence), 1);
  const pAllergen = Math.round(90 * risk);
  if (pAllergen > 0) breakdown.push({ label: `Allergen risk (${Array.from(strongest.keys()).map((a) => ALLERGEN_LABELS[a].split(' ')[0].toLowerCase()).join(', ')})`, delta: -pAllergen });
  const hasCertain = real.some((f) => f.level === 'certain');
  const hasLikely = real.some((f) => f.level === 'likely');
  for (const f of real) {
    const danger = f.level === 'certain' || f.level === 'likely';
    warnings.push({
      severity: danger ? 'danger' : 'warning',
      kind: 'allergen',
      ingredient: f.ingredient,
      allergen: f.allergen,
      confidence: f.confidence,
      message: danger
        ? `Contains ${ALLERGEN_LABELS[f.allergen].toLowerCase()}: "${f.ingredient}" (${layerOf(f)}, ${pct(f.confidence)})`
        : `May contain ${ALLERGEN_LABELS[f.allergen].toLowerCase()}: "${f.ingredient}" (${f.reason}${f.alternative ? '; only one of the listed options' : ''})`,
    });
    addSuggestion(f.ingredient, { allergen: f.allergen });
  }
  const pTrace = Math.min(24, 12 * trace.length);
  if (pTrace > 0) breakdown.push({ label: 'Cross-contact warnings', delta: -pTrace });
  for (const f of trace) {
    warnings.push({ severity: 'warning', kind: 'trace', ingredient: f.ingredient, allergen: f.allergen, message: `Label warns it may contain traces of ${ALLERGEN_LABELS[f.allergen].toLowerCase()}`, confidence: f.confidence });
  }

  // ---- diet
  const requiredDiet: DietId | null = (opts.dietOverride ?? profile.dietType) === 'none' ? null : ((opts.dietOverride ?? profile.dietType) as DietId);
  const dietReport = requiredDiet ? dietReports.find((d) => d.diet === requiredDiet) ?? null : null;
  let pDiet = 0;
  if (dietReport && requiredDiet) {
    const meta = DIET_META[requiredDiet];
    const v = dietReport.violations.length;
    if (v > 0) {
      if (meta.strict) pDiet = requiredDiet === 'paleo' ? Math.min(50, 30 + 5 * (v - 1)) : Math.min(70, 45 + 8 * (v - 1));
      else pDiet = 30;
    } else if (!meta.strict && dietReport.warnings.some((w) => /close to/.test(w.reason))) pDiet = 15;
    if (meta.strict) pDiet += Math.min(12, 6 * dietReport.warnings.length);
    if (pDiet > 0) breakdown.push({ label: `Diet: ${meta.label}`, delta: -pDiet });
    for (const x of dietReport.violations) {
      warnings.push({ severity: meta.strict && requiredDiet !== 'paleo' ? 'danger' : 'warning', kind: 'diet', ingredient: x.ingredient, message: `Not ${meta.label.toLowerCase()}: "${x.ingredient}" ${x.reason}` });
      addSuggestion(x.ingredient === '(recipe)' ? recipe.title ?? '' : x.ingredient, { diet: requiredDiet });
    }
    for (const x of dietReport.warnings) {
      warnings.push({ severity: /incomplete/.test(x.reason) ? 'info' : 'warning', kind: /incomplete/.test(x.reason) ? 'uncertain' : 'diet', ingredient: x.ingredient, message: `${meta.label}: "${x.ingredient}" ${x.reason}` });
    }
  }

  // ---- intolerances and dislikes
  const intol = matchIntolerances(profile.intolerances ?? [], analysis);
  const pIntol = Math.min(24, 12 * intol.length);
  if (pIntol > 0) breakdown.push({ label: 'Intolerances', delta: -pIntol });
  for (const m of intol) warnings.push({ severity: opts.strictIntolerances ? 'danger' : 'warning', kind: 'intolerance', ingredient: m.ingredient, message: `${m.label} intolerance: ${m.reason}` });
  const dislikes = matchDislikes(profile.dislikedIngredients ?? [], analysis);
  const pDislike = Math.min(18, 6 * dislikes.length);
  if (pDislike > 0) breakdown.push({ label: 'Disliked ingredients', delta: -pDislike });
  for (const m of dislikes) warnings.push({ severity: 'info', kind: 'dislike', ingredient: m.ingredient, message: `Contains ${m.label}, which you dislike ("${m.ingredient}")` });

  // ---- score + verdict
  let score = Math.max(0, Math.min(100, 100 - (pAllergen + pTrace + pDiet + pIntol + pDislike)));
  if (hasCertain) score = Math.min(score, 10);
  else if (hasLikely) score = Math.min(score, 25);
  let verdict: Verdict = hasCertain || hasLikely ? 'unsafe' : score >= 85 ? 'safe' : score >= 60 ? 'caution' : score >= 30 ? 'risky' : 'unsafe';
  if (opts.strictIntolerances && intol.length > 0) verdict = 'unsafe';
  if (reliability === 'low' && verdict === 'safe') {
    verdict = 'caution';
    warnings.push({ severity: 'info', kind: 'uncertain', ingredient: '(recipe)', message: `Only ${Math.round(analysis.recognition * 100)}% of the ingredients were recognised, so this check is incomplete.` });
  }
  warnings.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);

  const report: SafetyReport = {
    ...base,
    score,
    verdict,
    dangerCount: warnings.filter((w) => w.severity === 'danger').length,
    profileMatches,
    diet: {
      required: requiredDiet,
      compliant: dietReport ? dietReport.compliant : null,
      violations: dietReport?.violations ?? [],
      warnings: dietReport?.warnings ?? [],
      ...(dietReport?.metrics ? { metrics: dietReport.metrics } : {}),
    },
    warnings,
    breakdown,
    suggestions,
    personal: true,
  };
  if (warnings[0]) report.top = warnings[0].message;
  return report;
}

/** Convenience for other features (F1/F5): one number + verdict for a recipe and a profile. */
export function evaluateRecipe(recipe: RecipeInput, profile: ProfileDTO | null, opts?: AnalyzeOptions): SafetyBrief {
  return toBrief(analyzeRecipe(recipe, profile, opts));
}
