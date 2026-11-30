/**
 * Label scanner pipeline (server): sanitize -> parse -> rule engine -> (optional AI second opinion) -> merge -> persist.
 * Split into small steps so the route can place the prompt-injection gate exactly between the rules and the LLM call.
 */
import { createHash } from 'node:crypto';
import { aiJSON } from '@/lib/ai';
import { ALLERGEN_LABELS, analyzeIngredients } from '@/lib/food/allergens';
import type { AllergenAnalysis, AllergenFinding } from '@/lib/food/allergens';
import { checkAllDiets } from '@/lib/food/diets';
import type { DietReport } from '@/lib/food/diets';
import type { AllergenId, DietId } from '@/lib/food/types';
import { DietaryScan } from '@/models/DietaryScan';
import type { IDietaryScan } from '@/models/DietaryScan';
import { DIET_META } from '../data/allergen-meta';
import { parseLabel, sanitizeLabel } from '../lib/label-parser';
import type { LabelItem } from '../lib/label-parser';
import { normalize } from '../lib/matching';
import { hasConstraints } from '../lib/profile';
import { AiLabelSchema, LABEL_AI, LABEL_SYSTEM_PROMPT, labelUserPrompt } from '../lib/prompts';
import type { AiLabelOutput } from '../lib/prompts';
import { matchIntolerances } from '../lib/safety-score';
import type { ProfileDTO, ScanFinding, ScanResult, ScanSummary } from '../types';

/** AI only runs when the rules do not understand most of the label (quota guard) or the user asks for a deep scan. */
export const AI_RECOGNITION_THRESHOLD = 0.75;
/** Diets that are meaningful without quantities (macro diets need grams, which a label does not give). */
const LABEL_DIETS: DietId[] = ['vegan', 'vegetarian', 'eggetarian', 'pescatarian', 'jain', 'gluten_free', 'dairy_free', 'paleo'];

export interface RuleScan {
  /** the sanitized label text (what is hashed, stored and sent to the AI) */
  text: string;
  items: LabelItem[];
  statements: string[];
  analysis: AllergenAnalysis;
  /** number of leading entries of `analysis.items` that are real ingredients (the rest are statements) */
  itemCount: number;
  /** share of the INGREDIENT lines (not the statements) the engine understood, 0..1 */
  recognition: number;
  findings: ScanFinding[];
  dietReports: DietReport[];
}

const uniq = <T,>(xs: T[]) => Array.from(new Set(xs));

/** One finding per allergen: strongest evidence wins, every ingredient it appears in is listed. */
function aggregate(findings: AllergenFinding[]): ScanFinding[] {
  const out: ScanFinding[] = [];
  const allergens = uniq(findings.map((f) => f.allergen));
  for (const id of allergens) {
    const mine = findings.filter((f) => f.allergen === id);
    const real = mine.filter((f) => f.level !== 'trace');
    const pool = real.length ? real : mine;
    const base = pool.reduce((a, b) => (b.confidence > a.confidence ? b : a));
    out.push({ ...base, ingredients: uniq(pool.map((f) => f.ingredient)).slice(0, 6), source: 'rules' });
  }
  return out.sort((a, b) => b.confidence - a.confidence);
}

/** Layers 1-5 over the parsed label. Pure (no I/O). */
export function ruleScan(raw: string): RuleScan {
  const text = sanitizeLabel(raw);
  const parsed = parseLabel(text);
  const itemTexts = parsed.items.map((i) => i.text);
  const analysis = analyzeIngredients([...itemTexts, ...parsed.statements]);
  const real = analysis.items.filter((i) => i.index < itemTexts.length);
  const itemCount = real.length;
  const recognition = itemCount === 0 ? 0 : real.filter((i) => i.recognized).length / itemCount;
  const dietReports = checkAllDiets(itemTexts).filter((d) => LABEL_DIETS.includes(d.diet));
  return { text, items: parsed.items, statements: parsed.statements, analysis, itemCount, recognition, findings: aggregate(analysis.findings), dietReports };
}

export function shouldUseAi(rs: RuleScan, deep: boolean): boolean {
  return deep || rs.recognition < AI_RECOGNITION_THRESHOLD;
}

export async function aiOpinion(text: string, userId?: string): Promise<{ output: AiLabelOutput; model: string; cached: boolean }> {
  const r = await aiJSON({ ...LABEL_AI, system: LABEL_SYSTEM_PROMPT, prompt: labelUserPrompt(text), schema: AiLabelSchema, userId });
  return { output: r.data, model: r.model, cached: r.cached };
}

const pct = (c: number) => `${Math.round(c * 100)}%`;

function personalVerdict(rs: RuleScan, findings: ScanFinding[], profile: ProfileDTO | null): ScanResult['personal'] {
  if (!profile) return null;
  if (!hasConstraints(profile)) return { verdict: 'unknown', matches: [] };
  let verdict: 'safe' | 'caution' | 'unsafe' = 'safe';
  const matches: string[] = [];
  const raise = (v: 'caution' | 'unsafe') => {
    if (verdict !== 'unsafe') verdict = v;
  };
  const mine = new Set<AllergenId>(profile.allergens);
  for (const f of findings) {
    if (!mine.has(f.allergen)) continue;
    const label = ALLERGEN_LABELS[f.allergen].toLowerCase();
    if (f.level === 'certain' || f.level === 'likely') {
      raise('unsafe');
      matches.push(`Contains ${label}: ${f.ingredients[0] ?? f.ingredient} (${pct(f.confidence)})`);
    } else if (f.level === 'possible') {
      raise('caution');
      matches.push(`May contain ${label}: ${f.ingredients[0] ?? f.ingredient} (${pct(f.confidence)})`);
    } else {
      raise('caution');
      matches.push(`Label warns of traces of ${label}`);
    }
  }
  if (profile.dietType !== 'none') {
    const d = rs.dietReports.find((r) => r.diet === profile.dietType);
    if (d && !d.compliant) {
      raise('unsafe');
      for (const v of d.violations.slice(0, 3)) matches.push(`Not ${DIET_META[d.diet].label.toLowerCase()}: ${v.ingredient} ${v.reason}`);
    }
  }
  for (const m of matchIntolerances(profile.intolerances ?? [], rs.analysis).slice(0, 3)) {
    raise('caution');
    matches.push(`${m.label}: ${m.reason}`);
  }
  return { verdict, matches };
}

export function assembleResult(
  rs: RuleScan,
  findings: ScanFinding[],
  profile: ProfileDTO | null,
  meta: ScanResult['meta'],
  unclear: string[] = []
): ScanResult {
  const real = findings.filter((f) => f.level !== 'trace');
  const risk: ScanResult['risk'] = real.some((f) => f.level === 'certain' || f.level === 'likely') ? 'high' : findings.length > 0 ? 'medium' : rs.recognition >= AI_RECOGNITION_THRESHOLD ? 'none' : 'low';
  const diets: ScanResult['diets'] = {};
  for (const d of rs.dietReports) {
    diets[d.diet] = { compliant: d.compliant, reasons: [...d.violations.map((v) => `${v.ingredient} ${v.reason}`), ...d.warnings.map((w) => `maybe: ${w.ingredient} ${w.reason}`)] };
  }
  const additives = new Map<string, ScanResult['additives'][number]>();
  for (const a of rs.analysis.additives) if (!additives.has(a.code)) additives.set(a.code, { code: a.code, name: a.name, note: a.note, ingredient: a.ingredient });
  const unrecognized = uniq([...rs.analysis.items.filter((i) => i.index < rs.itemCount && !i.recognized).map((i) => i.name), ...unclear]).slice(0, 15);
  return {
    items: rs.items,
    allergens: findings,
    additives: Array.from(additives.values()),
    diets,
    personal: personalVerdict(rs, findings, profile),
    risk,
    unrecognized,
    meta,
  };
}

export const hashLabel = (text: string): string => createHash('sha256').update(normalize(text)).digest('hex').slice(0, 16);

const KEEP_PER_USER = 50;

/** Upsert by (user, label hash), then prune the user's history to the newest 50. Returns the document id. */
export async function persistScan(userId: string, rs: RuleScan, result: ScanResult, extra: { seed?: boolean } = {}): Promise<string> {
  const doc = await DietaryScan.findOneAndUpdate(
    { user: userId, textHash: hashLabel(rs.text) },
    {
      $set: {
        text: rs.text,
        itemCount: rs.items.length,
        allergens: result.allergens.map((f) => ({ id: f.allergen, level: f.level, confidence: f.confidence })),
        additives: result.additives.map((a) => a.code),
        verdict: result.personal?.verdict ?? 'unknown',
        engine: result.meta.engine,
        ...(extra.seed ? { seed: true } : {}),
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  const stale = await DietaryScan.find({ user: userId }).sort({ updatedAt: -1 }).skip(KEEP_PER_USER).select('_id').lean();
  if (stale.length) await DietaryScan.deleteMany({ _id: { $in: stale.map((s) => s._id) } });
  return String(doc._id);
}

export function toScanSummary(doc: Pick<IDietaryScan, '_id' | 'text' | 'itemCount' | 'allergens' | 'additives' | 'verdict' | 'engine' | 'updatedAt'>): ScanSummary {
  return {
    _id: String(doc._id),
    preview: doc.text.replace(/\s+/g, ' ').slice(0, 140),
    itemCount: doc.itemCount,
    allergens: doc.allergens.map((a) => ({ id: a.id, level: a.level, confidence: a.confidence })),
    additives: doc.additives,
    verdict: doc.verdict,
    engine: doc.engine,
    updatedAt: new Date(doc.updatedAt).toISOString(),
  };
}

