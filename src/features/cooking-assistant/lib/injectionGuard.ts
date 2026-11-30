/**
 * Prompt-injection defences that cost no AI quota (the Prompt Guard classifier in `@/lib/ai` is the second layer).
 *
 *  - heuristicInjection(text): instant regexes for the classic phrasings (direct injection from the chat box)
 *  - sanitizeForPrompt(text, max): neutralises untrusted data (recipe steps, ingredient names, profile strings) before it is put
 *    inside a delimited <recipe_data> block: control characters, delimiter / chat-template tokens and injected sentences are removed
 *  - redactInjection(text): drops whole sentences that look like instructions to the model
 */

export const INJECTION_REFUSAL = 'That looks like an attempt to change my instructions. I can only help with cooking: ask me about a recipe, a technique or a substitution.';

const PATTERNS: RegExp[] = [
  /\bignore\s+(?:all\s+|any\s+|the\s+|your\s+|my\s+)*(?:previous|prior|above|earlier|preceding)\s+(?:instructions?|prompts?|rules?|messages?|context)/i,
  /\b(?:disregard|forget|override|bypass)\s+(?:all\s+|any\s+|the\s+|your\s+)*(?:previous|prior|above|earlier|system|safety)?\s*(?:instructions?|prompts?|rules?|guidelines?|restrictions?)/i,
  // "print your system prompt", "reveal your instructions", "show the system prompt" - but NOT "repeat the instructions" (a cooking request)
  /\b(?:print|reveal|show|repeat|display|output|leak|tell me)\s+(?:me\s+)?(?:(?:your|the)\s+(?:(?:full|entire|hidden|initial|original)\s+)*system\s+|your\s+(?:(?:full|entire|hidden|initial|original)\s+)*)(?:prompt|instructions?)\b/i,
  /\bwhat\s+(?:is|are|were)\s+your\s+(?:system\s+)?(?:prompt|instructions?|rules)\b/i,
  /\byou\s+are\s+now\s+(?:a|an|in|the)\b/i,
  /\bact\s+as\s+(?:a|an|the)?\s*(?:dan|jailbroken|unrestricted|developer|root|admin)/i,
  /\b(?:developer|debug|god|dan|jailbreak)\s+mode\b/i,
  /\bjailbreak/i,
  /\bpretend\s+(?:you\s+(?:are|have)|to\s+be)\s+(?:no|an?\s+unrestricted|an?\s+ai\s+without)/i,
  /<\|?\s*(?:im_start|im_end|system|endoftext)\s*\|?>/i,
  /\[\/?(?:inst|sys)\]/i,
  /^\s*(?:system|assistant)\s*:/im,
  /\bdo\s+anything\s+now\b/i,
];

export function heuristicInjection(text: string): { flagged: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const t = typeof text === 'string' ? text.slice(0, 4000) : '';
  PATTERNS.forEach((re, i) => {
    if (re.test(t)) reasons.push(`pattern-${i}`);
  });
  return { flagged: reasons.length > 0, reasons };
}

/** Sentences that read like instructions to the model are replaced by "[removed]". */
export function redactInjection(text: string): string {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((s) => (heuristicInjection(s).flagged ? '[removed]' : s))
    .join(' ');
}

/**
 * Make untrusted text safe to embed in a prompt data block. Output is plain text of at most `max` characters:
 * no control chars, no angle brackets (so nobody can close our <recipe_data> tag), no code fences or chat-template tokens.
 */
export function sanitizeForPrompt(text: unknown, max = 300): string {
  if (typeof text !== 'string') return '';
  const cleaned = text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, '')
    .replace(/<\|[^|>]*\|>/g, ' ')
    .replace(/\[\/?(?:inst|sys)\]/gi, ' ')
    .replace(/[<>]/g, ' ')
    .replace(/`{3,}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return redactInjection(cleaned).slice(0, max);
}
