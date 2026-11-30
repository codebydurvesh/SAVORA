/**
 * Step rewriting for saved variants: "Whisk milk, eggs and butter" must not survive a vegan transformation.
 * One combined, word-boundary, case-preserving regex over all swaps (so inserted text is never re-replaced);
 * plural-tolerant ("egg" matches "eggs"); regex-special characters in ingredient names are escaped.
 * Composite substitutes (flax egg, milk + lemon ...) add a preparation step at the top; steps are renumbered.
 * O(S * W) for S steps and W name variants.
 */
import { capitalize, escapeRegExp } from './text';
import { scaleText } from './quantity';

export interface StepSwap {
  /** original ingredient name variants to find in the steps */
  names: string[];
  /** replacement text (lower-case; the matched case is preserved) */
  to: string;
  /** preparation text of a composite substitute, with numbers for ONE unit */
  prep?: string;
  /** how many units the recipe needs (scales the numbers in `prep`) */
  prepFactor?: number;
  /** display name used in the prep step heading */
  label?: string;
}

export interface RewrittenSteps {
  steps: { stepNumber: number; instruction: string }[];
  rewritten: number;
  added: string[];
}

function matchCase(matched: string, to: string): string {
  if (matched.length > 1 && matched === matched.toUpperCase() && /[A-Z]/.test(matched)) return to.toUpperCase();
  if (matched[0] === matched[0].toUpperCase() && /[A-Z]/.test(matched[0])) return capitalize(to);
  return to;
}

export function rewriteSteps(steps: { stepNumber: number; instruction: string }[], swaps: StepSwap[]): RewrittenSteps {
  const map = new Map<string, string>();
  for (const s of swaps) {
    for (const raw of s.names) {
      const name = raw.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
      if (name.length >= 3 && !map.has(name)) map.set(name, s.to);
    }
  }
  const names = [...map.keys()].sort((a, b) => b.length - a.length);
  let rewritten = 0;
  let out = steps.map((st) => ({ stepNumber: st.stepNumber, instruction: st.instruction }));
  if (names.length > 0) {
    const re = new RegExp(`\\b(${names.map(escapeRegExp).join('|')})(?:s|es)?\\b`, 'gi');
    out = out.map((st) => ({
      stepNumber: st.stepNumber,
      instruction: st.instruction.replace(re, (m: string, base: string) => {
        const to = map.get(base.toLowerCase());
        if (!to) return m;
        rewritten += 1;
        return matchCase(m, to);
      }),
    }));
  }

  const added: string[] = [];
  for (const s of swaps) {
    if (!s.prep) continue;
    const text = s.prepFactor && s.prepFactor > 0 && s.prepFactor !== 1 ? scaleText(s.prep, s.prepFactor) : s.prep;
    added.push(`Prepare the ${(s.label ?? s.to).toLowerCase()}: ${text}`);
  }
  const all = [...added.map((instruction) => ({ stepNumber: 0, instruction })), ...out];
  return { steps: all.map((st, i) => ({ stepNumber: i + 1, instruction: st.instruction })), rewritten, added };
}
