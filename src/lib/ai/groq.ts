/**
 * Low-level Groq HTTP layer (plain `fetch`, no SDK).
 *
 * Responsibilities
 *  - one POST with an AbortController timeout (25 s default) that also covers reading the body;
 *  - classify failures: 401/403 fatal; 429 / 5xx / 408 / timeout / network retryable; other 4xx not retryable;
 *  - retry the SAME model with backoff, honouring `retry-after` (seconds, decimal seconds or HTTP-date) - but if
 *    the server asks for a long wait we give up on that model immediately so the caller can fall back to the next
 *    one (free-tier limits are per model);
 *  - if Groq answers 400 to our optional parameters (response_format / reasoning_effort) retry once without them;
 *  - a shared Deadline keeps a whole fallback chain inside the serverless time limit.
 * It never logs request bodies (prompts may contain personal data) and never prints the API key.
 */
import { aiTuning, CHAT_URL, getApiKey } from './config';
import { AiUnavailableError, GroqError, sanitizeError } from './errors';

// ------------------------------------------------------------------------------------------------
// Deadline
// ------------------------------------------------------------------------------------------------

export class Deadline {
  private readonly end: number;
  constructor(totalMs: number = aiTuning.totalBudgetMs) {
    this.end = Date.now() + totalMs;
  }
  remaining(): number {
    return this.end - Date.now();
  }
}

// ------------------------------------------------------------------------------------------------
// retry-after parsing
// ------------------------------------------------------------------------------------------------

/** Header (seconds | decimal seconds | HTTP-date) or Groq's "Please try again in 1m2.5s" message -> milliseconds. */
export function parseRetryAfter(header: string | null | undefined, message?: string): number | undefined {
  if (header) {
    const secs = Number(header);
    if (Number.isFinite(secs) && secs >= 0) return Math.round(secs * 1000);
    const date = Date.parse(header);
    if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  }
  if (message) {
    const m = message.match(/try again in\s+((?:\d+(?:\.\d+)?(?:ms|s|m|h)\s*)+)/i);
    if (m) {
      let total = 0;
      for (const part of m[1].matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h)/gi)) {
        const n = parseFloat(part[1]);
        const unit = part[2].toLowerCase();
        total += unit === 'ms' ? n : unit === 's' ? n * 1000 : unit === 'm' ? n * 60_000 : n * 3_600_000;
      }
      return Math.round(total);
    }
  }
  return undefined;
}

// ------------------------------------------------------------------------------------------------
// One HTTP request
// ------------------------------------------------------------------------------------------------

type BodyFactory = BodyInit | (() => BodyInit);

interface ParsedErrorBody {
  message: string;
  failedGeneration?: string;
}

function parseErrorBody(text: string): ParsedErrorBody {
  try {
    const j = JSON.parse(text) as { error?: { message?: unknown; failed_generation?: unknown } };
    const message = typeof j?.error?.message === 'string' ? j.error.message : text;
    const fg = typeof j?.error?.failed_generation === 'string' ? j.error.failed_generation : undefined;
    return { message: sanitizeError(message), failedGeneration: fg };
  } catch {
    return { message: sanitizeError(text) };
  }
}

function classify(status: number, retryAfterMs: number | undefined, body: ParsedErrorBody): GroqError {
  const fatal = status === 401 || status === 403;
  const retryable = status === 429 || status === 408 || status >= 500;
  return new GroqError(`Groq HTTP ${status}: ${body.message}`.slice(0, 260), {
    status,
    retryAfterMs,
    retryable,
    fatal,
    kind: 'http',
    failedGeneration: body.failedGeneration,
  });
}

function authHeaders(json: boolean): Record<string, string> {
  const key = getApiKey();
  if (!key) throw new AiUnavailableError('GROQ_API_KEY is not configured', { reason: 'not_configured' });
  // No Content-Type for FormData: fetch must add the multipart boundary itself.
  return json ? { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' } : { Authorization: `Bearer ${key}` };
}

/**
 * POST and return the parsed JSON body. The timeout covers connect + headers + reading the body.
 * `body` may be a factory (FormData must be rebuilt for every retry because fetch consumes it).
 */
export async function postForJson(
  url: string,
  body: BodyFactory,
  opts: { json: boolean; timeoutMs?: number } = { json: true }
): Promise<unknown> {
  const controller = new AbortController();
  const timeoutMs = opts.timeoutMs ?? aiTuning.timeoutMs;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: authHeaders(opts.json),
        body: typeof body === 'function' ? body() : body,
        signal: controller.signal,
      });
    } catch (e) {
      if (e instanceof AiUnavailableError) throw e;
      if (controller.signal.aborted) throw new GroqError(`Groq request timed out after ${timeoutMs} ms`, { retryable: true, kind: 'timeout' });
      throw new GroqError(`Groq network error: ${sanitizeError(e)}`, { retryable: true, kind: 'network' });
    }
    let text: string;
    try {
      text = await res.text();
    } catch (e) {
      if (controller.signal.aborted) throw new GroqError(`Groq response timed out after ${timeoutMs} ms`, { retryable: true, kind: 'timeout' });
      throw new GroqError(`Groq network error while reading the response: ${sanitizeError(e)}`, { retryable: true, kind: 'network' });
    }
    if (!res.ok) {
      const parsed = parseErrorBody(text);
      throw classify(res.status, parseRetryAfter(res.headers?.get?.('retry-after'), parsed.message), parsed);
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new GroqError('Groq returned a non-JSON response', { kind: 'bad_response', retryable: true });
    }
  } finally {
    clearTimeout(timer);
  }
}

/**
 * POST for a streaming (SSE) response. Resolves once the response HEADERS are in and OK; the caller owns the
 * returned controller (abort it to cancel) and must enforce its own idle timeout while reading the body.
 */
export async function postForStream(
  url: string,
  payload: unknown,
  timeoutMs: number = aiTuning.timeoutMs
): Promise<{ res: Response; controller: AbortController }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { ...authHeaders(true), Accept: 'text/event-stream' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch (e) {
      if (e instanceof AiUnavailableError) throw e;
      if (controller.signal.aborted) throw new GroqError(`Groq stream timed out after ${timeoutMs} ms`, { retryable: true, kind: 'timeout' });
      throw new GroqError(`Groq network error: ${sanitizeError(e)}`, { retryable: true, kind: 'network' });
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const parsed = parseErrorBody(text);
      throw classify(res.status, parseRetryAfter(res.headers?.get?.('retry-after'), parsed.message), parsed);
    }
    if (!res.body) throw new GroqError('Groq stream had no body', { kind: 'bad_response', retryable: true });
    return { res, controller };
  } catch (e) {
    controller.abort();
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

// ------------------------------------------------------------------------------------------------
// Retry wrapper
// ------------------------------------------------------------------------------------------------

/** How long the server (retry-after) or our exponential backoff says to wait before the next attempt. */
function requestedWaitMs(err: GroqError, attempt: number): number {
  const jitter = Math.random() * (aiTuning.retryBaseMs / 2);
  return err.retryAfterMs ?? aiTuning.retryBaseMs * 2 ** attempt + jitter;
}

/**
 * Run `fn` with retries on the same model. `onParamRejected` (optional) is called once when the server answers 400:
 * it may return replacement arguments (e.g. the same request without response_format) to try again immediately.
 */
export async function withRetries<T>(fn: () => Promise<T>, deadline: Deadline, onParamRejected?: () => boolean): Promise<T> {
  let attempt = 0;
  let degraded = false;
  for (;;) {
    if (deadline.remaining() < 500) throw new GroqError('AI time budget exhausted', { kind: 'budget' });
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof GroqError)) throw e;
      if (e.fatal) throw e;
      if (e.status === 400 && !degraded && onParamRejected && onParamRejected()) {
        degraded = true;
        continue;
      }
      if (!e.retryable || attempt >= aiTuning.maxRetries) throw e;
      const asked = requestedWaitMs(e, attempt);
      // A long wait means this model's quota is exhausted: let the caller fall back to the next model instead.
      if (asked > aiTuning.sameModelMaxWaitMs) throw e;
      const wait = Math.min(asked, aiTuning.maxRetryWaitMs);
      if (deadline.remaining() < wait + 1000) throw e;
      await aiTuning.sleep(wait);
      attempt++;
    }
  }
}

// ------------------------------------------------------------------------------------------------
// Chat completions
// ------------------------------------------------------------------------------------------------

export interface ChatResult {
  content: string;
  model: string;
  finishReason?: string;
  promptTokens: number;
  completionTokens: number;
}

function toChatResult(json: unknown, model: string): ChatResult {
  const j = json as {
    choices?: { message?: { content?: unknown }; finish_reason?: string }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
    model?: string;
  };
  const choice = j?.choices?.[0];
  const content = choice?.message?.content;
  return {
    content: typeof content === 'string' ? content : '',
    model: model,
    finishReason: choice?.finish_reason,
    promptTokens: Number(j?.usage?.prompt_tokens) || 0,
    completionTokens: Number(j?.usage?.completion_tokens) || 0,
  };
}

/** Optional parameters that some models reject; removed on the single "degraded" retry. */
export function stripOptionalParams(payload: Record<string, unknown>): Record<string, unknown> {
  const { response_format: _rf, reasoning_effort: _re, ...rest } = payload;
  void _rf;
  void _re;
  return rest;
}

/**
 * One chat completion on ONE model, with retries/backoff. Throws GroqError (or AiUnavailableError when the key
 * is missing). A `json_validate_failed` 400 is salvaged: the provider's failed generation is returned as content so
 * the JSON extractor / repair step can still use it.
 */
export async function chatCompletion(model: string, payload: Record<string, unknown>, deadline: Deadline): Promise<ChatResult> {
  let body = payload;
  const hasOptional = 'response_format' in payload || 'reasoning_effort' in payload;
  try {
    const json = await withRetries(
      () => postForJson(CHAT_URL, JSON.stringify({ ...body, model, stream: false }), { json: true, timeoutMs: Math.min(aiTuning.timeoutMs, Math.max(1000, deadline.remaining())) }),
      deadline,
      hasOptional
        ? () => {
            body = stripOptionalParams(body);
            return true;
          }
        : undefined
    );
    return toChatResult(json, model);
  } catch (e) {
    if (e instanceof GroqError && e.failedGeneration) {
      return { content: e.failedGeneration, model, finishReason: 'salvaged', promptTokens: 0, completionTokens: 0 };
    }
    throw e;
  }
}
