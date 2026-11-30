import { SUGGESTION_RULES, type RuleContext } from '../data/suggestionRules';
import { canonicalName } from './normalize';

export interface Suggestion {
  name: string;
  reason: string;
  category?: string;
  confidence: number;
  origin: 'rule' | 'ai';
}

export interface SuggestInput {
  /** titles of the planned dishes */
  titles: string[];
  /** instructions of those dishes (joined, any case) */
  steps: string;
  /** names already on the list (every item, incl. in-pantry ones) */
  listNames: string[];
  /** names of active pantry items */
  pantryNames: string[];
}

function normalizeText(s: string): string {
  return s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
}

/** Forward-chaining rule engine, O(rules). Deterministic: same input, same output. */
export function ruleSuggestions(input: SuggestInput): Suggestion[] {
  const ctx: RuleContext = {
    dishText: normalizeText(`${input.titles.join(' ')} ${input.steps}`),
    titles: input.titles,
    haveText: normalizeText(`${input.listNames.join(' ')} ${input.pantryNames.join(' ')}`),
  };
  const out: Suggestion[] = [];
  for (const rule of SUGGESTION_RULES) {
    if (rule.when(ctx) && !rule.unless.test(ctx.haveText)) {
      out.push({ name: rule.name, reason: rule.reason, category: rule.category, confidence: 0.9, origin: 'rule' });
    }
  }
  return out;
}

/** Merge rule + AI suggestions: dedupe by canonical name, drop anything already owned, cap at `max`. */
export function mergeSuggestions(lists: Suggestion[][], owned: string[], max = 8): Suggestion[] {
  const ownedKeys = new Set(owned.map((n) => canonicalName(n)).filter(Boolean));
  const seen = new Set<string>();
  const out: Suggestion[] = [];
  for (const s of lists.flat()) {
    const key = canonicalName(s.name);
    if (!key || seen.has(key) || ownedKeys.has(key)) continue;
    // "Onions" vs owned "Onion (red)" etc: also skip when an owned name contains the whole suggestion
    if ([...ownedKeys].some((o) => o === key || o.split(' ').includes(key))) continue;
    seen.add(key);
    out.push(s);
    if (out.length >= max) break;
  }
  return out;
}
