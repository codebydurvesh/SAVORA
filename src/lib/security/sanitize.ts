import { ApiError } from '@/lib/api/errors';

/** Escape user input before using it inside a RegExp (prevents regex injection / ReDoS patterns). Single implementation, re-exported by `@/lib/api`. */
export function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(input: string): string {
  return input.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
}

const CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u2028\u2029]/g;

export function stripControl(input: string): string {
  return input.replace(CONTROL_RE, '');
}

export function truncate(input: string, max: number): string {
  return input.length > max ? `${input.slice(0, max)}...` : input;
}

/** `dev***@savora.test` - enough to recognise an account, not enough to use it. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return truncate(stripControl(email), 3) + '***';
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  return `${local.slice(0, Math.min(2, local.length))}***@${truncate(stripControl(domain), 60)}`;
}

/** Only same-origin relative paths may be used as redirect targets (`?next=`). */
export function safeNext(next: string | null | undefined, fallback = '/'): string {
  if (!next || typeof next !== 'string') return fallback;
  if (!next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return fallback;
  if (/[\u0000-\u001f\\]/.test(next)) return fallback;
  return next;
}

const POLLUTION_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** True when any object key (at any depth, up to `maxDepth`) is `__proto__`, `constructor` or `prototype`. */
export function hasPollutionKeys(value: unknown, maxDepth = 12): boolean {
  const stack: Array<[unknown, number]> = [[value, 0]];
  while (stack.length) {
    const [v, d] = stack.pop()!;
    if (!v || typeof v !== 'object' || d > maxDepth) continue;
    if (Array.isArray(v)) {
      for (const x of v) stack.push([x, d + 1]);
      continue;
    }
    for (const key of Object.keys(v as Record<string, unknown>)) {
      if (POLLUTION_KEYS.has(key)) return true;
      stack.push([(v as Record<string, unknown>)[key], d + 1]);
    }
  }
  return false;
}

/** Maximum nesting depth of a JSON text, measured without parsing it (cheap guard before JSON.parse). */
export function jsonDepth(text: string, limit = 64): number {
  let depth = 0;
  let max = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (inString) {
      if (c === 92) i++; // backslash escape
      else if (c === 34) inString = false;
      continue;
    }
    if (c === 34) inString = true;
    else if (c === 123 || c === 91) {
      depth++;
      if (depth > max) max = depth;
      if (max > limit) return max;
    } else if (c === 125 || c === 93) depth--;
  }
  return max;
}

/**
 * Reads a request body as text but gives up as soon as it exceeds `maxBytes` (App Router has no body limit).
 * Throws ApiError(413). Never buffers more than `maxBytes + one chunk`.
 */
export async function readBodyLimited(req: Request, maxBytes: number): Promise<string> {
  const declared = Number(req.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) throw new ApiError(413, 'Request body is too large');
  if (!req.body) return '';
  const reader = req.body.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  let out = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new ApiError(413, 'Request body is too large');
    }
    out += decoder.decode(value, { stream: true });
  }
  return out + decoder.decode();
}
