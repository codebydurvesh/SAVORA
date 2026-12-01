import { z } from 'zod';
import { inspectText, normalize } from './waf';

/**
 * Plain-text guard for fields that must never carry HTML (recipe titles, descriptions, ingredient and step text,
 * tags, cuisine). The body WAF in `shieldGuard` inspects JSON and form bodies but NOT multipart ones, so multipart
 * routes (recipe create with an image) validate these fields here. React already renders every value as inert
 * text; this is the defense-in-depth layer that keeps markup out of the database in the first place (stored XSS).
 *
 * Pure and dependency-light on purpose: it may be imported by server routes, zod schemas and client forms alike.
 */

/**
 * An HTML-looking tag: `<b>`, `</div>`, `<img src=x>`, `<!--`, `<?xml`. This is exactly when a browser's HTML tokenizer opens a
 * tag (`<` immediately followed by a letter, `/`, `!` or `?`), so a stray `<` or `>` ("bake < 180C", "cook < half an
 * hour", "a > b") is NOT markup. No unbounded or nested quantifiers: linear on any input.
 */
const TAG_RE = /<\/?[a-z!?]/i;

/**
 * XSS signatures from the WAF table that count as markup here. Weights 4 (`document.cookie`, `eval(`, `expression(`) never
 * block on their own at the WAF either, and would reject harmless prose ("a bold expression (of spice)"); a real attack
 * needs a tag, an event handler (8), a script URL (8), `data:text/html` (6) or `srcdoc` / `formaction` (6).
 */
const MIN_XSS_WEIGHT = 5;

/**
 * True when the text contains a tag, or any cross-site-scripting signature of weight >= 5 after normalisation
 * (percent / entity decoding, NFKC full-width folding, zero-width removal), so `&lt;b&gt;`, `%3Cscript%3E`,
 * `＜script＞`, `JaVaScRiPt&colon;` and `onerror = alert(1)` are caught as well.
 */
export function hasHtmlMarkup(text: string): boolean {
  if (!text) return false;
  if (TAG_RE.test(text)) return true;
  if (TAG_RE.test(normalize(text))) return true;
  return inspectText(text).matches.some((m) => m.category === 'xss' && m.weight >= MIN_XSS_WEIGHT);
}

/** zod refinement predicate: `z.string().refine(isPlainText, NO_MARKUP_MESSAGE)`. */
export const isPlainText = (text: string): boolean => !hasHtmlMarkup(text);

export const NO_MARKUP_MESSAGE = 'HTML or script content is not allowed here';

/** zod: a trimmed string, 1..max chars, with no HTML / script content. Chain `.optional()` / `.default()` as needed. */
export function plainText(max: number, opts: { min?: number; message?: string } = {}) {
  return z
    .string()
    .trim()
    .min(opts.min ?? 1, opts.message ?? 'This field is required')
    .max(max)
    .refine(isPlainText, NO_MARKUP_MESSAGE);
}
