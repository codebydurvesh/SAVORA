/**
 * Monotone safety merge of the rule engine and the AI second opinion for a label scan. Pure.
 *   1. The AI can only ADD or REINFORCE a finding, never remove or lower a rule finding.
 *   2. An AI finding is dropped unless its `evidence` quote occurs in the label text (grounding kills hallucinations).
 *   3. AI confidence is capped at 0.80 (never "certain"); `may_contain` becomes a trace finding.
 *   4. Agreement fuses by noisy-OR (`source: 'both'`); AI-only findings are marked `source: 'ai'` ("verify on pack").
 */
import { ALLERGEN_LABELS, levelOf } from '@/lib/food/allergens';
import type { AiLabelFinding } from './prompts';
import { normalize } from './matching';
import type { ScanFinding } from '../types';

export const AI_CONFIDENCE_CAP = 0.8;
const TRACE = 0.6;

export interface MergeResult {
  findings: ScanFinding[];
  added: number;
  reinforced: number;
  dropped: number;
}

export function mergeAiFindings(rule: ScanFinding[], ai: AiLabelFinding[], labelText: string): MergeResult {
  const label = normalize(labelText);
  const out: ScanFinding[] = rule.map((f) => ({ ...f, evidence: [...f.evidence] }));
  let added = 0;
  let reinforced = 0;
  let dropped = 0;

  for (const a of ai) {
    const quote = normalize(a.evidence);
    if (quote.length < 3 || !label.includes(quote)) {
      dropped++;
      continue;
    }
    const existing = out.find((f) => f.allergen === a.allergen);
    const conf = Math.min(AI_CONFIDENCE_CAP, a.confidence);
    const evidence = { layer: 'ai' as const, matched: a.evidence, confidence: conf, reason: `AI second opinion: "${a.evidence}" suggests ${ALLERGEN_LABELS[a.allergen].toLowerCase()}` };

    if (a.kind === 'may_contain') {
      if (!existing) {
        out.push({ allergen: a.allergen, ingredient: a.evidence, ingredientIndex: -1, ingredients: [a.evidence], confidence: TRACE, level: 'trace', reason: evidence.reason, evidence: [{ ...evidence, confidence: TRACE }], source: 'ai' });
        added++;
      }
      continue;
    }

    if (existing && existing.level !== 'trace') {
      const fused = Math.min(0.99, 1 - (1 - existing.confidence) * (1 - conf));
      existing.confidence = Math.max(existing.confidence, Math.round(fused * 100) / 100);
      existing.level = levelOf(existing.confidence) ?? existing.level;
      existing.source = existing.source === 'rules' ? 'both' : existing.source;
      existing.evidence.push(evidence);
      reinforced++;
    } else if (existing) {
      // a trace finding is upgraded by an AI "contains"
      existing.confidence = conf;
      existing.level = levelOf(conf) ?? 'possible';
      existing.reason = evidence.reason;
      existing.source = 'both';
      existing.evidence.unshift(evidence);
      reinforced++;
    } else {
      out.push({
        allergen: a.allergen,
        ingredient: a.evidence,
        ingredientIndex: -1,
        ingredients: [a.evidence],
        confidence: conf,
        level: levelOf(conf) ?? 'possible',
        reason: evidence.reason,
        evidence: [evidence],
        source: 'ai',
      });
      added++;
    }
  }
  return { findings: out, added, reinforced, dropped };
}
