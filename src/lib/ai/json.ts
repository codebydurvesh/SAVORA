/**
 * JSON helpers for LLM output.
 *
 *  - `stripThink`     removes `<think>...</think>` reasoning blocks (qwen) and orphan closing tags.
 *  - `extractJson`    pulls the first JSON object/array out of messy text: raw JSON, ```json fences, leading prose
 *                     ("Sure! Here is the data: {...}"), trailing commentary, trailing commas, smart quotes.
 *  - `describeSchema` turns a zod schema into a compact, human/LLM-readable shape string. It is used (a) as part
 *                     of the cache key and (b) in the system prompt so the model knows the exact output shape.
 *  - `zodIssuesText`  summarises validation errors for the one-shot "repair" request.
 */
import type { ZodError, ZodTypeAny } from 'zod';

// ------------------------------------------------------------------------------------------------
// <think> blocks
// ------------------------------------------------------------------------------------------------

export function stripThink(text: string): string {
  if (typeof text !== 'string') return '';
  let t = text.replace(/<think>[\s\S]*?<\/think>/gi, '');
  const open = t.search(/<think>/i);
  if (open >= 0) t = t.slice(0, open); // unterminated block: the rest is reasoning
  const orphanClose = t.lastIndexOf('</think>'); // model omitted the opening tag
  if (orphanClose >= 0) t = t.slice(orphanClose + '</think>'.length);
  return t;
}

// ------------------------------------------------------------------------------------------------
// JSON extraction
// ------------------------------------------------------------------------------------------------

function tryParse(candidate: string): unknown | undefined {
  const attempt = (s: string): unknown | undefined => {
    try {
      const v: unknown = JSON.parse(s);
      return v !== null && typeof v === 'object' ? v : undefined;
    } catch {
      return undefined;
    }
  };
  const direct = attempt(candidate);
  if (direct !== undefined) return direct;
  // light repairs: smart quotes, trailing commas, JS-style comments on their own line
  const repaired = candidate
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/,\s*([}\]])/g, '$1');
  return repaired !== candidate ? attempt(repaired) : undefined;
}

/** Find the end index of the balanced {...} / [...] that starts at `start`, honouring strings and escapes. */
function balancedEnd(text: string, start: number): number {
  const open = text[start];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === open) depth++;
    else if (c === close) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Extract the first parseable JSON object/array from `text`. Throws if there is none. */
export function extractJson(text: string): unknown {
  const cleaned = stripThink(String(text ?? ''))
    .replace(/^\uFEFF/, '')
    .trim();
  if (!cleaned) throw new Error('Empty response');

  const whole = tryParse(cleaned);
  if (whole !== undefined) return whole;

  // ```json fences
  const fence = /```(?:json|JSON)?\s*([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  while ((m = fence.exec(cleaned))) {
    const v = tryParse(m[1].trim());
    if (v !== undefined) return v;
    const inner = m[1];
    const s = inner.search(/[{[]/);
    if (s >= 0) {
      const e = balancedEnd(inner, s);
      if (e > s) {
        const v2 = tryParse(inner.slice(s, e + 1));
        if (v2 !== undefined) return v2;
      }
    }
  }

  // leading/trailing prose: scan every '{' / '[' start (bounded)
  let tries = 0;
  for (let i = 0; i < cleaned.length && tries < 8; i++) {
    const c = cleaned[i];
    if (c !== '{' && c !== '[') continue;
    tries++;
    const end = balancedEnd(cleaned, i);
    if (end > i) {
      const v = tryParse(cleaned.slice(i, end + 1));
      if (v !== undefined) return v;
    }
  }
  throw new Error('No JSON object found in the response');
}

// ------------------------------------------------------------------------------------------------
// Schema description
// ------------------------------------------------------------------------------------------------

type Def = Record<string, unknown> & { typeName?: string };
const defOf = (s: ZodTypeAny): Def => (s as unknown as { _def: Def })._def;

interface NumCheck {
  kind: string;
  value?: number;
}

function describe(schema: ZodTypeAny, depth: number): string {
  if (depth > 10) return 'any';
  const def = defOf(schema);
  const inner = (s: unknown) => describe(s as ZodTypeAny, depth + 1);
  const note = typeof schema.description === 'string' && schema.description ? ` /*${schema.description.slice(0, 80)}*/` : '';

  switch (def.typeName) {
    case 'ZodString': {
      const checks = (def.checks as { kind: string; value?: number }[] | undefined) ?? [];
      const max = checks.find((c) => c.kind === 'max')?.value;
      return `string${max ? `(max ${max})` : ''}${note}`;
    }
    case 'ZodNumber': {
      const checks = (def.checks as NumCheck[] | undefined) ?? [];
      const isInt = checks.some((c) => c.kind === 'int');
      const min = checks.find((c) => c.kind === 'min')?.value;
      const max = checks.find((c) => c.kind === 'max')?.value;
      const range = min !== undefined || max !== undefined ? `(${min ?? ''}..${max ?? ''})` : '';
      return `${isInt ? 'integer' : 'number'}${range}${note}`;
    }
    case 'ZodBigInt':
      return 'integer';
    case 'ZodBoolean':
      return 'boolean';
    case 'ZodNull':
      return 'null';
    case 'ZodDate':
      return 'ISO-date-string';
    case 'ZodLiteral':
      return JSON.stringify(def.value);
    case 'ZodEnum':
      return (def.values as string[]).map((v) => JSON.stringify(v)).join('|');
    case 'ZodNativeEnum':
      return Object.values(def.values as Record<string, string | number>)
        .filter((v) => typeof v === 'string' || typeof v === 'number')
        .map((v) => JSON.stringify(v))
        .join('|');
    case 'ZodArray': {
      const t = inner(def.type);
      const min = (def.minLength as { value: number } | null)?.value;
      const max = (def.maxLength as { value: number } | null)?.value;
      const size = min !== undefined || max !== undefined ? `(${min ?? 0}..${max ?? ''} items)` : '';
      return `[${t}]${size}${note}`;
    }
    case 'ZodSet':
      return `[${inner(def.valueType)}]`;
    case 'ZodTuple':
      return `[${(def.items as unknown[]).map(inner).join(', ')}]`;
    case 'ZodObject': {
      const shape = (def.shape as () => Record<string, ZodTypeAny>)();
      const parts = Object.entries(shape).map(([key, value]) => {
        const optional = isOptional(value);
        return `${key}${optional ? '?' : ''}: ${inner(unwrapOptional(value))}`;
      });
      return `{ ${parts.join(', ')} }${note}`;
    }
    case 'ZodRecord':
      return `{ [key: string]: ${inner(def.valueType)} }`;
    case 'ZodMap':
      return `{ [key: string]: ${inner(def.valueType)} }`;
    case 'ZodOptional':
    case 'ZodDefault':
    case 'ZodCatch':
    case 'ZodReadonly':
      return inner(def.innerType);
    case 'ZodNullable':
      return `${inner(def.innerType)}|null`;
    case 'ZodEffects':
      return inner(def.schema);
    case 'ZodBranded':
      return inner(def.type);
    case 'ZodPipeline':
      return inner(def.in);
    case 'ZodUnion':
      return (def.options as unknown[]).map(inner).join(' | ');
    case 'ZodDiscriminatedUnion': {
      const options = def.options as unknown[] | Map<unknown, unknown>;
      return (Array.isArray(options) ? options : [...(options as Map<unknown, unknown>).values()]).map(inner).join(' | ');
    }
    case 'ZodIntersection':
      return `${inner(def.left)} & ${inner(def.right)}`;
    case 'ZodLazy':
      return 'object';
    case 'ZodAny':
    case 'ZodUnknown':
      return 'any';
    default:
      return 'any';
  }
}

function isOptional(s: ZodTypeAny): boolean {
  const t = defOf(s).typeName;
  if (t === 'ZodOptional' || t === 'ZodDefault') return true;
  if (t === 'ZodNullable') return isOptional(defOf(s).innerType as ZodTypeAny);
  return false;
}
function unwrapOptional(s: ZodTypeAny): ZodTypeAny {
  const t = defOf(s).typeName;
  return t === 'ZodOptional' || t === 'ZodDefault' ? (defOf(s).innerType as ZodTypeAny) : s;
}

/** Compact shape description, e.g. `{ title: string, steps: [{ n: integer(1..20), text: string }], level?: "easy"|"hard" }`. */
export function describeSchema(schema: ZodTypeAny): string {
  try {
    return describe(schema, 0);
  } catch {
    return 'any';
  }
}

/** Does the schema describe a JSON OBJECT at the top level (required for `response_format: json_object`)? */
export function isObjectSchema(schema: ZodTypeAny): boolean {
  return describeSchema(schema).trimStart().startsWith('{');
}

/**
 * For TOLERANT AI-output schemas: drop malformed items from an array and trim extras beyond the maximum, but only when something usable
 * remains. An all-bad array is returned untouched so the schema fails and the repair step can ask the model to fix it.
 */
export function keepValid(value: unknown, item: ZodTypeAny, max: number): unknown {
  if (!Array.isArray(value)) return value;
  const good = value.filter((x) => item.safeParse(x).success);
  if (value.length > 0 && good.length === 0) return value;
  return good.slice(0, max);
}

/** "path: message; path: message" (max ~700 chars) for the repair prompt. */
export function zodIssuesText(error: ZodError): string {
  return error.issues
    .slice(0, 8)
    .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
    .join('; ')
    .slice(0, 700);
}
