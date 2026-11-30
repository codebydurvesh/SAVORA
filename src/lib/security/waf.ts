import { owaspFor } from './owasp';
import { PASSWORD_RULE_IDS, SECRET_KEY_RE, WAF_RULES, type WafCategory, type WafContext, type WafRule } from './waf-rules';

export type { WafCategory, WafContext, WafRule } from './waf-rules';
export { PASSWORD_RULE_IDS, SECRET_KEY_RE, WAF_RULES } from './waf-rules';

/** `strict` (auth endpoints): any single mid-weight signature blocks. `standard` needs a combined score of 8. */
export type WafProfile = 'strict' | 'standard';
export const WAF_THRESHOLDS: Record<WafProfile, number> = { strict: 5, standard: 8 };

const ALL_CONTEXTS: WafContext[] = ['value', 'key', 'path', 'header'];
const MAX_INSPECT_CHARS = 32 * 1024;

const NAMED_ENTITIES: Record<string, string> = {
  lt: '<',
  gt: '>',
  amp: '&',
  quot: '"',
  apos: "'",
  colon: ':',
  tab: ' ',
  newline: ' ',
  lpar: '(',
  rpar: ')',
  sol: '/',
  bsol: '\\',
  equals: '=',
  semi: ';',
  num: '#',
  lbrace: '{',
  rbrace: '}',
  lsqb: '[',
  rsqb: ']',
};

function decodeEntities(s: string): string {
  return s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]{2,8}));?/gi, (m, hex, dec, name) => {
    if (hex || dec) {
      const cp = hex ? parseInt(hex, 16) : parseInt(dec, 10);
      return cp > 0 && cp < 0x110000 ? String.fromCodePoint(cp) : '';
    }
    return NAMED_ENTITIES[String(name).toLowerCase()] ?? m;
  });
}

function percentDecode(s: string): string {
  try {
    return decodeURIComponent(s.replace(/%(?![0-9a-f]{2})/gi, '%25'));
  } catch {
    // malformed UTF-8 sequence (e.g. %c0%ae): decode byte by byte
    return s.replace(/%([0-9a-f]{2})/gi, (_m, h: string) => String.fromCharCode(parseInt(h, 16)));
  }
}

const INVISIBLE_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u00ad\u200b-\u200f\u2028\u2029\u2060\ufeff]/g;

/**
 * Decode and canonicalise text the way an attacker's payload would be interpreted by a downstream parser.
 * Returns one variant, or two when the text contains SQL comments (`UNION/**\/SELECT` and `UN/**\/ION` both collapse).
 */
export function normalizeVariants(input: string): string[] {
  let s = input.length > MAX_INSPECT_CHARS ? `${input.slice(0, MAX_INSPECT_CHARS / 2)} ${input.slice(-MAX_INSPECT_CHARS / 2)}` : input;
  s = s.normalize('NFKC');
  for (let i = 0; i < 3; i++) {
    const d = percentDecode(s);
    if (d === s) break;
    s = d;
  }
  s = s.replace(/\+/g, ' ');
  for (let i = 0; i < 2; i++) {
    const d = decodeEntities(s);
    if (d === s) break;
    s = d;
  }
  s = s.replace(INVISIBLE_RE, '');
  const finish = (t: string) => t.replace(/\s+/g, ' ').trim().toLowerCase();
  if (!s.includes('/*')) return [finish(s)];
  return [finish(s.replace(/\/\*[\s\S]{0,2000}?\*\//g, ' ')), finish(s.replace(/\/\*[\s\S]{0,2000}?\*\//g, ''))];
}

export function normalize(input: string): string {
  return normalizeVariants(input)[0];
}

export interface WafItem {
  ctx: WafContext;
  text: string;
}

export interface WafMatch {
  id: string;
  category: WafCategory;
  weight: number;
  ctx: WafContext;
  desc: string;
  owasp: string;
}

export interface WafResult {
  score: number;
  threshold: number;
  blocked: boolean;
  matches: WafMatch[];
  category: WafCategory | null;
  ruleIds: string[];
  /** the raw text of the item that produced the heaviest match (for the event log), capped */
  snippet: string;
}

function ruleApplies(rule: WafRule, ctx: WafContext): boolean {
  // password fields: only the high-confidence multi-token signatures (see waf-rules.ts)
  if (ctx === 'secret') return PASSWORD_RULE_IDS.has(rule.id);
  return (rule.ctx ?? ALL_CONTEXTS).includes(ctx);
}

/** True for field names that carry a password (`password`, `confirmPassword`, `currentPassword`, `newPassword`, ...). */
export function isSecretKey(name: string): boolean {
  return SECRET_KEY_RE.test(name);
}

/** Inspect a list of (context, text) items. O(items x rules x length), early exit once a hard block is certain. */
export function inspectItems(items: WafItem[], profile: WafProfile = 'standard'): WafResult {
  const threshold = WAF_THRESHOLDS[profile];
  const seen = new Map<string, WafMatch>();
  let heaviest: { weight: number; text: string } = { weight: 0, text: '' };

  for (const item of items) {
    if (!item.text) continue;
    const lowerRaw = item.text.length > MAX_INSPECT_CHARS ? item.text.slice(0, MAX_INSPECT_CHARS).toLowerCase() : item.text.toLowerCase();
    const variants = normalizeVariants(item.text);
    for (const rule of WAF_RULES) {
      if (seen.has(rule.id) || !ruleApplies(rule, item.ctx)) continue;
      const hit = rule.raw ? rule.re.test(lowerRaw) : variants.some((v) => rule.re.test(v));
      if (!hit) continue;
      seen.set(rule.id, {
        id: rule.id,
        category: rule.category,
        weight: rule.weight,
        ctx: item.ctx,
        desc: rule.desc,
        owasp: owaspFor(rule.category),
      });
      if (rule.weight > heaviest.weight) heaviest = { weight: rule.weight, text: item.text };
    }
  }

  const matches = [...seen.values()].sort((a, b) => b.weight - a.weight);
  const score = Math.min(100, matches.reduce((sum, m) => sum + m.weight, 0));
  return {
    score,
    threshold,
    blocked: score >= threshold,
    matches,
    category: matches[0]?.category ?? null,
    ruleIds: matches.map((m) => m.id),
    snippet: heaviest.text.slice(0, 300),
  };
}

export function inspectText(text: string, profile: WafProfile = 'standard', ctx: WafContext = 'value'): WafResult {
  return inspectItems([{ ctx, text }], profile);
}

export interface WalkResult {
  items: WafItem[];
  tooDeep: boolean;
  truncated: boolean;
}

/** Flatten a parsed JSON value into inspectable items (object keys with ctx 'key', strings with ctx 'value'). */
export function walkJson(value: unknown, opts: { maxDepth?: number; maxNodes?: number } = {}): WalkResult {
  const maxDepth = opts.maxDepth ?? 8;
  const maxNodes = opts.maxNodes ?? 2000;
  const items: WafItem[] = [];
  let tooDeep = false;
  let nodes = 0;
  const stack: Array<[unknown, number]> = [[value, 0]];
  while (stack.length) {
    const [v, depth] = stack.pop()!;
    if (++nodes > maxNodes) return { items, tooDeep, truncated: true };
    if (typeof v === 'string') {
      items.push({ ctx: 'value', text: v });
    } else if (Array.isArray(v)) {
      if (depth >= maxDepth) {
        tooDeep = true;
        continue;
      }
      for (const x of v) stack.push([x, depth + 1]);
    } else if (v && typeof v === 'object') {
      if (depth >= maxDepth) {
        tooDeep = true;
        continue;
      }
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        items.push({ ctx: 'key', text: k });
        if (typeof x === 'string' && isSecretKey(k)) items.push({ ctx: 'secret', text: x });
        else stack.push([x, depth + 1]);
      }
    }
  }
  return { items, tooDeep, truncated: false };
}

export function inspectJson(value: unknown, profile: WafProfile = 'standard'): WafResult & { tooDeep: boolean; truncated: boolean } {
  const walked = walkJson(value);
  return { ...inspectItems(walked.items, profile), tooDeep: walked.tooDeep, truncated: walked.truncated };
}

const SKIPPED_HEADERS = new Set(['cookie', 'authorization']);
const INSPECTED_HEADERS = ['user-agent', 'referer', 'origin', 'x-forwarded-for', 'x-forwarded-host', 'x-real-ip'];

/** Items for a request line: decoded path, query keys/values and the handful of attacker-controlled headers. */
export function requestItems(
  pathname: string,
  searchParams: URLSearchParams,
  headers: { get(name: string): string | null }
): WafItem[] {
  const items: WafItem[] = [{ ctx: 'path', text: pathname }];
  for (const [k, v] of searchParams.entries()) {
    items.push({ ctx: 'key', text: k });
    if (v) items.push({ ctx: isSecretKey(k) ? 'secret' : 'value', text: v });
  }
  for (const name of INSPECTED_HEADERS) {
    if (SKIPPED_HEADERS.has(name)) continue;
    const v = headers.get(name);
    if (v) items.push({ ctx: 'header', text: v });
  }
  return items;
}

/** Event type for a WAF category (identity: they were named to match). */
export function eventTypeFor(category: WafCategory): string {
  return category;
}
