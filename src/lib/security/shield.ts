import { ApiError } from '@/lib/api/errors';
import { logSecurityEvent } from './audit';
import { newEventId } from './ids';
import { bodyLimitFor, isInspectableContentType } from './limits';
import { SAFE_METHODS } from './csrf';
import { hasPollutionKeys, jsonDepth, readBodyLimited } from './sanitize';
import { eventTypeFor, inspectItems, isSecretKey, requestItems, walkJson, type WafItem, type WafProfile, type WafResult } from './waf';

/**
 * `shieldGuard` - the Node-side half of SAVORA Shield (the Edge middleware only sees the URL, query and headers).
 * It runs inside `apiHandler`: bounded body read, nesting/size guards, prototype-pollution walk and the body WAF.
 *
 * SHIELD_MODE=block (default) rejects with 403 + a public reference; `monitor` (never honoured in production) only logs,
 * so the simulator's layer-isolation run can show zod / sanitizeFilter / output escaping stopping the same attacks alone.
 */
export type ShieldProfile = WafProfile | 'off';

export interface ShieldOptions {
  ip: string;
  requestId?: string;
  profile?: ShieldProfile;
  maxBodyBytes?: number;
}

export function shieldMode(): 'block' | 'monitor' {
  if (process.env.NODE_ENV === 'production') return 'block';
  return process.env.SHIELD_MODE === 'monitor' ? 'monitor' : 'block';
}

export function shieldMessage(ref: string): string {
  return `Request blocked by SAVORA Shield (ref ${ref})`;
}

/** The ApiError every shield rejection uses: 403, public reference in the message, `errors._ref` and `X-Shield-Ref`. */
export function shieldError(ref: string, status = 403, message?: string): ApiError {
  return new ApiError(status, message ?? shieldMessage(ref), { _ref: [ref] }, { 'X-Shield-Ref': ref });
}

function headerSummary(req: Request): { path: string; ua?: string } {
  const url = new URL(req.url);
  return { path: url.pathname, ua: req.headers.get('user-agent') ?? undefined };
}

async function reject(
  req: Request,
  opts: ShieldOptions,
  result: Pick<WafResult, 'ruleIds' | 'score' | 'snippet'> & { category?: string | null },
  type: string,
  severity: 'medium' | 'high' | 'critical' = 'high',
  details?: Record<string, unknown>,
  outcome: { status: number; message?: string } = { status: 403 }
): Promise<void> {
  const { path, ua } = headerSummary(req);
  const blocking = shieldMode() === 'block';
  const id = await logSecurityEvent({
    type,
    severity,
    ip: opts.ip,
    path,
    method: req.method,
    userAgent: ua,
    payload: result.snippet,
    blocked: blocking,
    ruleIds: result.ruleIds,
    score: result.score,
    requestId: opts.requestId,
    details: { layer: 'shield', ...(details ?? {}) },
  });
  if (blocking) {
    const ref = id ?? newEventId();
    throw shieldError(ref, outcome.status, outcome.message ? `${outcome.message} (ref ${ref})` : undefined);
  }
}

/** Throws ApiError (403 shield block, 413 too large, 400 malformed nesting) or returns when the request looks clean. */
export async function shieldGuard(req: Request, opts: ShieldOptions): Promise<void> {
  const profile = opts.profile ?? 'standard';
  if (profile === 'off') return;
  const url = new URL(req.url);
  const method = req.method.toUpperCase();

  // 1. query string (defence in depth: the middleware already inspected it, but route tests / direct calls skip middleware)
  const queryItems = requestItems(url.pathname, url.searchParams, req.headers).filter((i) => i.ctx !== 'path' && i.ctx !== 'header');
  if (queryItems.length) {
    const q = inspectItems(queryItems, profile);
    if (q.blocked && q.category) await reject(req, opts, q, eventTypeFor(q.category));
  }

  if (SAFE_METHODS.has(method)) return;

  // 2. body size (multipart / binary bodies stop here: size cap only)
  const limit = opts.maxBodyBytes ?? bodyLimitFor(url.pathname, method);
  const declared = Number(req.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) {
    await reject(req, opts, { ruleIds: [], score: 0, snippet: `content-length ${declared}` }, 'oversized_payload', 'medium', { limit, declared }, { status: 413, message: 'Request body is too large' });
    throw new ApiError(413, 'Request body is too large');
  }
  const kind = isInspectableContentType(req.headers.get('content-type'));
  if (!kind) return;

  let text: string;
  try {
    text = await readBodyLimited(req.clone(), limit);
  } catch (err) {
    if (err instanceof ApiError && err.status === 413) {
      await reject(req, opts, { ruleIds: [], score: 0, snippet: `body over ${limit} bytes` }, 'oversized_payload', 'medium', { limit }, { status: 413, message: 'Request body is too large' });
    }
    throw err;
  }
  if (!text) return;

  // 3. body: parse (without trusting it), guard nesting, then inspect keys + strings
  let items: WafItem[];
  if (kind === 'json') {
    if (jsonDepth(text, 32) > 32) {
      await reject(req, opts, { ruleIds: [], score: 0, snippet: 'deeply nested JSON' }, 'oversized_payload', 'medium', { reason: 'nesting' }, { status: 400, message: 'Request body is too deeply nested' });
      throw new ApiError(400, 'Request body is too deeply nested');
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      // malformed JSON: the route returns its own 400, but an attack string inside is still worth catching
      const r = inspectItems([{ ctx: 'value', text: text.slice(0, 4096) }], profile);
      if (r.blocked && r.category) await reject(req, opts, r, eventTypeFor(r.category));
      return;
    }
    if (hasPollutionKeys(parsed)) {
      await reject(req, opts, { ruleIds: ['PROTO-01'], score: 10, snippet: text.slice(0, 200) }, 'prototype_pollution');
    }
    const walked = walkJson(parsed);
    if (walked.tooDeep || walked.truncated) {
      await reject(
        req,
        opts,
        { ruleIds: [], score: 0, snippet: 'oversized JSON structure' },
        'oversized_payload',
        'medium',
        { reason: walked.tooDeep ? 'depth' : 'nodes' },
        { status: 400, message: 'Request body is too deeply nested' }
      );
      throw new ApiError(400, 'Request body is too deeply nested');
    }
    items = walked.items;
  } else {
    items = [];
    for (const [k, v] of new URLSearchParams(text).entries()) {
      items.push({ ctx: 'key', text: k });
      if (v) items.push({ ctx: isSecretKey(k) ? 'secret' : 'value', text: v });
    }
  }

  const result = inspectItems(items, profile);
  if (result.blocked && result.category) await reject(req, opts, result, eventTypeFor(result.category));
}
