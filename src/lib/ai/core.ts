/**
 * aiJSON / aiText / aiStream - the three text entry points of `@/lib/ai`.
 *
 * ## Shared behaviour
 *  - Missing API key => `AiUnavailableError` immediately (checked BEFORE any cache or database access).
 *  - Model fallback: smart -> [SMART, qwen, FAST]; fast -> [FAST, SMART]. Per model: HTTP retries with backoff
 *    (see groq.ts). An empty completion (gpt-oss spends max_completion_tokens on hidden reasoning, so a tiny
 *    budget can yield `content: ""` with finish_reason "length") counts as that model failing.
 *  - If every model fails -> `AiUnavailableError`. Callers catch it and use their rule-based fallback.
 *  - Usage metadata (feature, model, tokens, latency, cached, ok, sanitised error) is logged to AiUsageLog.
 *    Prompts and responses are never logged.
 *
 * ## aiJSON
 *  - Default tier 'smart'. The system prompt gets a short "return ONLY JSON of this shape" contract generated from
 *    the zod schema, and JSON mode (`response_format: json_object`) is requested when the schema is an object.
 *  - Output goes through robust extraction (fences / prose / think blocks) and zod validation. ONE repair
 *    retry per call: the validation errors are sent back to the same model. If the repair also fails the call
 *    moves on to the next model (without another repair), so one aiJSON call costs at most ~4 requests.
 *  - CACHE: when `cache` is omitted the result is cached for 1 hour (`cache: { ttlSec }` to change, `cache: false`
 *    to disable). The key is sha256(feature | tier | system | prompt | schema description), shared across users -
 *    so pass `cache: false` for creative / "surprise me" calls where fresh output is the point. The raw JSON is
 *    cached and re-validated on every hit.
 *
 * ## aiText (default tier 'fast') / aiStream (default tier 'fast')
 *  - aiText returns the whole reply with <think> blocks stripped.
 *  - aiStream rejects with AiUnavailableError BEFORE returning a stream when AI is not configured or no model
 *    could start (fallback happens before the first byte is emitted - the first text chunk is read before the
 *    stream is handed out). The stream carries ONLY `delta.content` text as UTF-8 (never `reasoning`, never
 *    <think> blocks) and ERRORS (does not silently close) if the upstream fails mid-stream.
 *  - reasoning_effort defaults to 'low' for every gpt-oss call (cheap, fast, quota friendly).
 */
import type { ZodType, ZodTypeDef } from 'zod';
import { aiTuning, CHAT_URL, DEFAULT_CACHE_TTL_SEC, isAiConfigured, modelsFor, reasoningEffort, supportsReasoningEffort } from './config';
import type { AiTier } from './config';
import { AiInputError, AiUnavailableError, GroqError } from './errors';
import { chatCompletion, Deadline, postForStream, stripOptionalParams, withRetries } from './groq';
import { describeSchema, extractJson, stripThink, zodIssuesText } from './json';
import { cacheGet, cacheKey, cacheSet, logUsage } from './store';

export type { AiTier } from './config';

type Msg = { role: 'system' | 'user' | 'assistant'; content: string };

const DEFAULT_JSON_MAX_TOKENS = 2048;
const DEFAULT_TEXT_MAX_TOKENS = 1200;

const notConfigured = () =>
  new AiUnavailableError('AI is not configured (set GROQ_API_KEY)', { reason: 'not_configured' });

function buildPayload(model: string, messages: Msg[], o: { temperature: number; maxTokens: number; json: boolean }): Record<string, unknown> {
  const p: Record<string, unknown> = { messages, temperature: o.temperature, max_completion_tokens: o.maxTokens };
  if (o.json) p.response_format = { type: 'json_object' };
  if (supportsReasoningEffort(model)) p.reasoning_effort = reasoningEffort();
  return p;
}

function cleanMessages(messages: { role: 'user' | 'assistant'; content: string }[]): Msg[] {
  const out: Msg[] = [];
  for (const m of Array.isArray(messages) ? messages : []) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string' || !m.content.trim()) continue;
    out.push({ role: m.role, content: m.content.slice(0, 6000) });
  }
  const recent = out.slice(-20);
  if (recent.length === 0) throw new AiInputError('aiText/aiStream need at least one non-empty message');
  return recent;
}

const authFailure = (e: unknown) =>
  e instanceof GroqError && e.fatal ? new AiUnavailableError('The AI provider rejected our credentials', { reason: 'auth', cause: e }) : null;

// ------------------------------------------------------------------------------------------------
// aiJSON
// ------------------------------------------------------------------------------------------------

type Outcome<T> = { ok: true; data: T; raw: unknown } | { ok: false; issues: string };

function parseAndValidate<T>(content: string, schema: ZodType<T, ZodTypeDef, unknown>): Outcome<T> {
  let value: unknown;
  try {
    value = extractJson(content);
  } catch (e) {
    return { ok: false, issues: `the reply was not valid JSON (${e instanceof Error ? e.message : 'parse error'})` };
  }
  const r = schema.safeParse(value);
  return r.success ? { ok: true, data: r.data, raw: value } : { ok: false, issues: zodIssuesText(r.error) };
}

const contractFor = (shape: string) =>
  `Respond with ONLY one valid JSON ${shape.trimStart().startsWith('{') ? 'object' : 'value'} - no markdown fences, no commentary - matching exactly this shape:\n${shape}`;

export async function aiJSON<T>(opts: {
  feature: string;
  system: string;
  prompt: string;
  // zod input type is widened to `unknown` so schemas with .default() / .transform() / z.coerce are accepted.
  schema: ZodType<T, ZodTypeDef, unknown>;
  tier?: AiTier;
  temperature?: number;
  maxTokens?: number;
  cache?: { ttlSec: number } | false;
  userId?: string;
}): Promise<{ data: T; model: string; cached: boolean }> {
  if (!isAiConfigured()) throw notConfigured();

  const { feature, system, prompt, schema, userId } = opts;
  const tier: AiTier = opts.tier ?? 'smart';
  const shape = describeSchema(schema);
  const jsonMode = shape.trimStart().startsWith('{');
  const ttl = opts.cache === false ? 0 : Math.max(0, opts.cache?.ttlSec ?? DEFAULT_CACHE_TTL_SEC);
  const key = ttl > 0 ? cacheKey({ feature, tier, system, prompt, schemaDesc: shape }) : null;

  if (key) {
    const hit = await cacheGet(key);
    if (hit) {
      const v = schema.safeParse(hit.response);
      if (v.success) {
        await logUsage({ feature, model: hit.model, cached: true, ok: true, userId });
        return { data: v.data, model: hit.model, cached: true };
      }
    }
  }

  const messages: Msg[] = [
    { role: 'system', content: `${system}\n\n${contractFor(shape)}` },
    { role: 'user', content: prompt },
  ];
  const gen = { temperature: opts.temperature ?? 0.3, maxTokens: opts.maxTokens ?? DEFAULT_JSON_MAX_TOKENS, json: jsonMode };
  const deadline = new Deadline();
  let repairUsed = false;
  let lastError: unknown;

  for (const model of modelsFor(tier)) {
    const started = Date.now();
    let promptTokens = 0;
    let completionTokens = 0;
    try {
      const first = await chatCompletion(model, buildPayload(model, messages, gen), deadline);
      promptTokens += first.promptTokens;
      completionTokens += first.completionTokens;
      if (!stripThink(first.content).trim()) throw new GroqError('empty completion', { kind: 'empty' });

      let outcome = parseAndValidate(first.content, schema);
      let firstIssues: string | undefined;
      if (!outcome.ok && !repairUsed) {
        repairUsed = true; // at most ONE repair per aiJSON call
        firstIssues = outcome.issues;
        const repairMessages: Msg[] = [
          ...messages,
          { role: 'assistant', content: first.content.slice(0, 4000) },
          { role: 'user', content: `Your previous reply could not be used: ${outcome.issues}. Reply again with ONLY the corrected JSON, matching the required shape exactly.` },
        ];
        // The repair prompt is longer (it carries the bad reply) and gpt-oss reasons again; reasoning tokens count against
        // max_completion_tokens, so give the repair 1.5x the budget (seen live: an empty repair reply on a 700-token cap).
        const second = await chatCompletion(model, buildPayload(model, repairMessages, { ...gen, maxTokens: Math.round(gen.maxTokens * 1.5) }), deadline);
        promptTokens += second.promptTokens;
        completionTokens += second.completionTokens;
        outcome = parseAndValidate(second.content, schema);
      }

      if (outcome.ok) {
        if (key) await cacheSet(key, feature, model, outcome.raw, ttl);
        await logUsage({ feature, model, promptTokens, completionTokens, latencyMs: Date.now() - started, ok: true, userId });
        return { data: outcome.data, model, cached: false };
      }
      // Keep BOTH attempts' diagnostics: the repair's complaint alone ("Empty response") hides why the first reply failed.
      lastError = new Error(`model output failed validation: ${firstIssues ? `first reply: ${firstIssues}; repair: ` : ''}${outcome.issues}`);
      await logUsage({ feature, model, promptTokens, completionTokens, latencyMs: Date.now() - started, ok: false, error: lastError, userId });
    } catch (e) {
      if (e instanceof AiUnavailableError) throw e;
      lastError = e;
      await logUsage({ feature, model, promptTokens, completionTokens, latencyMs: Date.now() - started, ok: false, error: e, userId });
      const auth = authFailure(e);
      if (auth) throw auth;
      if (e instanceof GroqError && e.kind === 'budget') break;
    }
  }
  throw new AiUnavailableError(`All AI models failed for "${feature}"`, { reason: 'all_models_failed', cause: lastError });
}

// ------------------------------------------------------------------------------------------------
// aiText
// ------------------------------------------------------------------------------------------------

export async function aiText(opts: {
  feature: string;
  system: string;
  messages: { role: 'user' | 'assistant'; content: string }[];
  tier?: AiTier;
  temperature?: number;
  maxTokens?: number;
  userId?: string;
}): Promise<{ text: string; model: string }> {
  if (!isAiConfigured()) throw notConfigured();
  const { feature, userId } = opts;
  const messages: Msg[] = [{ role: 'system', content: opts.system }, ...cleanMessages(opts.messages)];
  const gen = { temperature: opts.temperature ?? 0.6, maxTokens: opts.maxTokens ?? DEFAULT_TEXT_MAX_TOKENS, json: false };
  const deadline = new Deadline();
  let lastError: unknown;

  for (const model of modelsFor(opts.tier ?? 'fast')) {
    const started = Date.now();
    try {
      const r = await chatCompletion(model, buildPayload(model, messages, gen), deadline);
      const text = stripThink(r.content).trim();
      if (!text) throw new GroqError('empty completion', { kind: 'empty' });
      await logUsage({ feature, model, promptTokens: r.promptTokens, completionTokens: r.completionTokens, latencyMs: Date.now() - started, ok: true, userId });
      return { text, model };
    } catch (e) {
      if (e instanceof AiUnavailableError) throw e;
      lastError = e;
      await logUsage({ feature, model, latencyMs: Date.now() - started, ok: false, error: e, userId });
      const auth = authFailure(e);
      if (auth) throw auth;
      if (e instanceof GroqError && e.kind === 'budget') break;
    }
  }
  throw new AiUnavailableError(`All AI models failed for "${feature}"`, { reason: 'all_models_failed', cause: lastError });
}

// ------------------------------------------------------------------------------------------------
// aiStream
// ------------------------------------------------------------------------------------------------

/** Removes <think>...</think> from a text stream even when a tag is split across chunks. */
export class ThinkFilter {
  private inThink = false;
  private buf = '';
  private trimNext = false;

  private static partialSuffix(s: string, tag: string): number {
    for (let k = Math.min(tag.length - 1, s.length); k > 0; k--) if (s.endsWith(tag.slice(0, k))) return k;
    return 0;
  }

  push(chunk: string): string {
    this.buf += chunk;
    let out = '';
    for (;;) {
      if (this.inThink) {
        const end = this.buf.indexOf('</think>');
        if (end === -1) {
          this.buf = this.buf.slice(Math.max(0, this.buf.length - 8)); // maybe a split closing tag
          return out;
        }
        this.buf = this.buf.slice(end + '</think>'.length);
        this.inThink = false;
        this.trimNext = true;
        continue;
      }
      const start = this.buf.indexOf('<think>');
      if (start === -1) {
        const keep = ThinkFilter.partialSuffix(this.buf, '<think>');
        let emit = this.buf.slice(0, this.buf.length - keep);
        this.buf = this.buf.slice(this.buf.length - keep);
        if (this.trimNext && emit) {
          emit = emit.replace(/^\s+/, '');
          if (emit) this.trimNext = false;
        }
        return out + emit;
      }
      out += this.buf.slice(0, start);
      this.buf = this.buf.slice(start + '<think>'.length);
      this.inThink = true;
    }
  }

  flush(): string {
    const rest = this.inThink ? '' : this.buf;
    this.buf = '';
    return rest;
  }
}

interface StreamUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
}

class StreamSession {
  private readonly reader: ReadableStreamDefaultReader<Uint8Array>;
  private readonly decoder = new TextDecoder();
  private readonly think = new ThinkFilter();
  private buffer = '';
  private finished = false;
  private sawEnd = false;
  usage?: StreamUsage;

  constructor(
    res: Response,
    private readonly controller: AbortController
  ) {
    this.reader = (res.body as ReadableStream<Uint8Array>).getReader();
  }

  abort(): void {
    try {
      this.controller.abort();
    } catch {
      /* already aborted */
    }
    void this.reader.cancel().catch(() => undefined);
  }

  private async readIdle(): Promise<ReadableStreamReadResult<Uint8Array>> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const idle = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        // Reject BEFORE aborting: cancelling the reader resolves the pending read() with `done`, which would win the race.
        reject(new GroqError('AI stream stalled (idle timeout)', { kind: 'timeout', retryable: true }));
        this.abort();
      }, aiTuning.timeoutMs);
    });
    try {
      return await Promise.race([this.reader.read(), idle]);
    } catch (e) {
      if (e instanceof GroqError) throw e;
      throw new GroqError('AI stream was interrupted', { kind: 'stream', retryable: true });
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** Handle one SSE line. Returns visible text, or null when the line carries none. */
  private handleLine(line: string): string | null {
    if (!line.startsWith('data:')) return null;
    const payload = line.slice(5).trim();
    if (!payload) return null;
    if (payload === '[DONE]') {
      this.sawEnd = true;
      this.finished = true;
      return null;
    }
    let json: {
      choices?: { delta?: { content?: unknown }; finish_reason?: string | null }[];
      usage?: StreamUsage;
      x_groq?: { usage?: StreamUsage };
      error?: { message?: unknown };
    };
    try {
      json = JSON.parse(payload);
    } catch {
      return null; // keep-alive or partial garbage
    }
    if (json.error) {
      const msg = typeof json.error.message === 'string' ? json.error.message : 'stream error';
      throw new GroqError(`Groq stream error: ${msg}`.slice(0, 220), { kind: 'stream', retryable: true });
    }
    const usage = json.usage ?? json.x_groq?.usage;
    if (usage) this.usage = usage;
    const choice = json.choices?.[0];
    if (choice?.finish_reason) this.sawEnd = true;
    const delta = choice?.delta?.content; // NEVER delta.reasoning
    if (typeof delta === 'string' && delta) {
      const visible = this.think.push(delta);
      return visible || null;
    }
    return null;
  }

  /** Next visible text chunk, or null when the stream has ended cleanly. Throws GroqError if it breaks. */
  async nextText(): Promise<string | null> {
    for (;;) {
      const nl = this.buffer.indexOf('\n');
      if (nl >= 0) {
        const line = this.buffer.slice(0, nl).replace(/\r$/, '');
        this.buffer = this.buffer.slice(nl + 1);
        const text = this.handleLine(line);
        if (text) return text;
        continue;
      }
      if (this.finished) {
        const rest = this.think.flush();
        return rest || null;
      }
      const { value, done } = await this.readIdle();
      if (done) {
        if (this.buffer.trim()) {
          this.buffer += '\n';
          continue;
        }
        if (!this.sawEnd) throw new GroqError('AI stream ended unexpectedly', { kind: 'stream', retryable: true });
        this.finished = true;
        continue;
      }
      this.buffer += this.decoder.decode(value, { stream: true });
    }
  }
}

export async function aiStream(opts: {
  feature: string;
  system: string;
  messages: { role: 'user' | 'assistant'; content: string }[];
  tier?: AiTier;
  temperature?: number;
  maxTokens?: number;
  userId?: string;
}): Promise<ReadableStream<Uint8Array>> {
  if (!isAiConfigured()) throw notConfigured();
  const { feature, userId } = opts;
  const messages: Msg[] = [{ role: 'system', content: opts.system }, ...cleanMessages(opts.messages)];
  const gen = { temperature: opts.temperature ?? 0.6, maxTokens: opts.maxTokens ?? DEFAULT_TEXT_MAX_TOKENS, json: false };
  const deadline = new Deadline();
  let lastError: unknown;

  for (const model of modelsFor(opts.tier ?? 'fast')) {
    const started = Date.now();
    let session: StreamSession | undefined;
    try {
      let body = buildPayload(model, messages, gen);
      const opened = await withRetries(
        () => postForStream(CHAT_URL, { ...body, model, stream: true }, Math.min(aiTuning.timeoutMs, Math.max(1000, deadline.remaining()))),
        deadline,
        'reasoning_effort' in body
          ? () => {
              body = stripOptionalParams(body);
              return true;
            }
          : undefined
      );
      session = new StreamSession(opened.res, opened.controller);
      // Prime: read until the first visible text so fallback still works before any byte reaches the caller.
      const first = await session.nextText();
      if (first === null) throw new GroqError('AI stream produced no text', { kind: 'empty' });
      return toByteStream(session, first, { feature, model, started, userId });
    } catch (e) {
      session?.abort();
      if (e instanceof AiUnavailableError) throw e;
      lastError = e;
      await logUsage({ feature, model, latencyMs: Date.now() - started, ok: false, error: e, userId });
      const auth = authFailure(e);
      if (auth) throw auth;
      if (e instanceof GroqError && e.kind === 'budget') break;
    }
  }
  throw new AiUnavailableError(`All AI models failed for "${feature}"`, { reason: 'all_models_failed', cause: lastError });
}

function toByteStream(
  session: StreamSession,
  first: string,
  meta: { feature: string; model: string; started: number; userId?: string }
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let primed: string | null = first;
  let chars = 0;
  let logged = false;

  const finish = async (ok: boolean, error?: unknown) => {
    if (logged) return;
    logged = true;
    await logUsage({
      feature: meta.feature,
      model: meta.model,
      promptTokens: session.usage?.prompt_tokens ?? 0,
      completionTokens: session.usage?.completion_tokens ?? Math.ceil(chars / 4),
      latencyMs: Date.now() - meta.started,
      ok,
      error,
      userId: meta.userId,
    });
  };

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        let text: string | null;
        if (primed !== null) {
          text = primed;
          primed = null;
        } else {
          text = await session.nextText();
        }
        if (text === null) {
          await finish(true);
          controller.close();
          return;
        }
        chars += text.length;
        controller.enqueue(encoder.encode(text));
      } catch (e) {
        session.abort();
        await finish(false, e);
        controller.error(e); // a mid-stream upstream failure must surface to the client, not silently end
      }
    },
    async cancel() {
      session.abort();
      await finish(true);
    },
  });
}
