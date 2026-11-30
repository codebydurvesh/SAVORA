/**
 * aiJSON: request shape, JSON extraction + zod validation + repair, model fallback, retries, timeouts, cache,
 * and the "unavailable" paths. global.fetch is mocked everywhere - the real Groq API is never called.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { AiUnavailableError, aiJSON } from '@/lib/ai';
import { cacheKey } from '@/lib/ai/store';
import * as store from '@/lib/ai/store';
import { blockFetch, chat, failure, fastTuning, hang, installFetch } from './helpers';

vi.mock('@/lib/ai/store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/store')>();
  return { ...actual, cacheGet: vi.fn(), cacheSet: vi.fn(), logUsage: vi.fn() };
});

const schema = z.object({ title: z.string(), servings: z.number().int().min(1) });
const VALID = JSON.stringify({ title: 'Dal', servings: 2 });
const base = { feature: 'test', system: 'You are a chef.', prompt: 'Give me a dal recipe', schema };

const cacheMap = new Map<string, { response: unknown; model: string }>();
let restoreTuning: () => void;
const savedEnv = { ...process.env };

beforeEach(() => {
  process.env.GROQ_API_KEY = 'test-key';
  delete process.env.GROQ_MODEL_SMART;
  delete process.env.GROQ_MODEL_FAST;
  delete process.env.GROQ_MODEL_FALLBACK;
  blockFetch();
  restoreTuning = fastTuning();
  cacheMap.clear();
  vi.mocked(store.cacheGet).mockImplementation(async (key: string) => cacheMap.get(key) ?? null);
  vi.mocked(store.cacheSet).mockImplementation(async (key, _feature, model, response) => {
    cacheMap.set(key, { response, model });
  });
  vi.mocked(store.logUsage).mockClear();
  vi.mocked(store.cacheGet).mockClear();
  vi.mocked(store.cacheSet).mockClear();
});

afterEach(() => {
  restoreTuning();
  vi.unstubAllGlobals();
  process.env = { ...savedEnv };
});

describe('availability', () => {
  it('throws AiUnavailableError when the key is missing - before any cache or network access', async () => {
    process.env.GROQ_API_KEY = '';
    const { calls } = installFetch(() => chat(VALID));
    await expect(aiJSON(base)).rejects.toBeInstanceOf(AiUnavailableError);
    await expect(aiJSON(base)).rejects.toMatchObject({ reason: 'not_configured' });
    expect(calls).toHaveLength(0);
    expect(store.cacheGet).not.toHaveBeenCalled();
  });

  it('treats placeholder keys as not configured', async () => {
    process.env.GROQ_API_KEY = 'your_groq_api_key_here';
    await expect(aiJSON(base)).rejects.toBeInstanceOf(AiUnavailableError);
  });

  it('throws AiUnavailableError (with a cause) when every model fails', async () => {
    const { calls } = installFetch(() => failure(500, 'upstream down'));
    const err = await aiJSON(base).catch((e) => e);
    expect(err).toBeInstanceOf(AiUnavailableError);
    expect(err.reason).toBe('all_models_failed');
    expect(String(err.cause)).toContain('500');
    // 3 models x (1 try + 2 retries)
    expect(calls).toHaveLength(9);
  });

  it('fails fast with reason "auth" on 401 - no retries, no fallback', async () => {
    const { calls } = installFetch(() => failure(401, 'Invalid API Key'));
    await expect(aiJSON(base)).rejects.toMatchObject({ reason: 'auth' });
    expect(calls).toHaveLength(1);
  });
});

describe('request shape', () => {
  it('posts to the Groq chat endpoint with the smart model, JSON mode and low reasoning effort', async () => {
    const { calls } = installFetch(() => chat(VALID));
    const r = await aiJSON(base);
    expect(r).toEqual({ data: { title: 'Dal', servings: 2 }, model: 'openai/gpt-oss-120b', cached: false });
    expect(calls).toHaveLength(1);
    const { url, init, body } = calls[0];
    expect(url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer test-key');
    expect(body).toMatchObject({
      model: 'openai/gpt-oss-120b',
      response_format: { type: 'json_object' },
      reasoning_effort: 'low',
      stream: false,
    });
    expect(typeof body?.max_completion_tokens).toBe('number');
    const messages = body?.messages as { role: string; content: string }[];
    expect(messages[0].role).toBe('system');
    expect(messages[0].content).toContain('You are a chef.');
    expect(messages[0].content).toMatch(/JSON/); // json_object mode requires the word JSON
    expect(messages[0].content).toContain('title: string'); // shape generated from the zod schema
    expect(messages[1]).toEqual({ role: 'user', content: 'Give me a dal recipe' });
  });

  it('uses the fast model (still with reasoning_effort low) for tier "fast"', async () => {
    const { calls } = installFetch(() => chat(VALID));
    const r = await aiJSON({ ...base, tier: 'fast' });
    expect(r.model).toBe('openai/gpt-oss-20b');
    expect(calls[0].body).toMatchObject({ model: 'openai/gpt-oss-20b', reasoning_effort: 'low' });
  });

  it('honours GROQ_MODEL_SMART / GROQ_MODEL_FAST overrides and custom generation settings', async () => {
    process.env.GROQ_MODEL_SMART = 'custom/smart';
    const { calls } = installFetch(() => chat(VALID));
    await aiJSON({ ...base, temperature: 0.9, maxTokens: 777 });
    expect(calls[0].body).toMatchObject({ model: 'custom/smart', temperature: 0.9, max_completion_tokens: 777 });
    // custom model ids are not gpt-oss, so no reasoning_effort is sent
    expect(calls[0].body).not.toHaveProperty('reasoning_effort');
  });

  it('ignores the reasoning field and never leaks it', async () => {
    installFetch(() => chat(VALID));
    const r = await aiJSON(base);
    expect(JSON.stringify(r)).not.toContain('SECRET-REASONING');
  });

  it('omits response_format for non-object schemas (JSON mode only allows objects)', async () => {
    const { calls } = installFetch(() => chat('[1,2,3]'));
    const r = await aiJSON({ ...base, schema: z.array(z.number()) });
    expect(r.data).toEqual([1, 2, 3]);
    expect(calls[0].body).not.toHaveProperty('response_format');
  });

  it('accepts schemas whose input differs from output (default / coerce / transform)', async () => {
    installFetch(() => chat('{"count":"7","tags":"a,b"}'));
    const s = z.object({
      count: z.coerce.number(),
      tags: z.string().transform((t) => t.split(',')),
      note: z.string().default('none'),
    });
    const r = await aiJSON({ ...base, schema: s });
    expect(r.data).toEqual({ count: 7, tags: ['a', 'b'], note: 'none' });
  });
});

describe('JSON extraction', () => {
  it.each([
    ['plain JSON', VALID],
    ['code fence', '```json\n' + VALID + '\n```'],
    ['fence without language', '```\n' + VALID + '\n```'],
    ['leading prose', 'Sure! Here is the recipe you asked for:\n' + VALID + '\nEnjoy!'],
    ['trailing comma', '{"title":"Dal","servings":2,}'],
    ['think block + JSON', '<think>let me think about dal...</think>\n' + VALID],
  ])('parses %s', async (_name, content) => {
    installFetch(() => chat(content));
    const r = await aiJSON(base);
    expect(r.data).toEqual({ title: 'Dal', servings: 2 });
  });
});

describe('validation and repair', () => {
  it('sends the validation errors back once, then succeeds', async () => {
    const replies = ['{"title":"Dal","servings":"two"}', VALID];
    const { calls } = installFetch(() => chat(replies.shift() as string));
    const r = await aiJSON(base);
    expect(r.data).toEqual({ title: 'Dal', servings: 2 });
    expect(calls).toHaveLength(2);
    const repairMessages = calls[1].body?.messages as { role: string; content: string }[];
    expect(repairMessages.at(-2)).toMatchObject({ role: 'assistant' });
    expect(repairMessages.at(-2)?.content).toContain('"servings":"two"');
    expect(repairMessages.at(-1)?.role).toBe('user');
    expect(repairMessages.at(-1)?.content).toMatch(/servings/);
    expect(repairMessages.at(-1)?.content).toMatch(/corrected JSON/i);
  });

  it('gives the repair call 1.5x the token budget (reasoning tokens share max_completion_tokens)', async () => {
    const replies = ['{"nope":1}', VALID];
    const { calls } = installFetch(() => chat(replies.shift() as string));
    await aiJSON({ ...base, maxTokens: 700 });
    expect(calls[0].body?.max_completion_tokens).toBe(700);
    expect(calls[1].body?.max_completion_tokens).toBe(1050);
  });

  it('logs BOTH the first reply and the repair diagnostics when the model never validates', async () => {
    const replies = ['{"title":"Dal","servings":"two"}', '', '{"nope":1}', '{"nope":2}'];
    installFetch(() => chat(replies.shift() as string));
    await expect(aiJSON(base)).rejects.toBeInstanceOf(AiUnavailableError);
    const failures = vi.mocked(store.logUsage).mock.calls.map((c) => c[0]).filter((e) => !e.ok);
    expect(String((failures[0].error as Error).message)).toMatch(/first reply: .*servings.*repair: /);
  });

  it('repairs invalid JSON syntax too', async () => {
    const replies = ['I cannot comply, sorry', VALID];
    const { calls } = installFetch(() => chat(replies.shift() as string));
    expect((await aiJSON(base)).data.title).toBe('Dal');
    expect(calls).toHaveLength(2);
  });

  it('allows only ONE repair per call: next model gets a clean attempt, not another repair', async () => {
    // model 1: invalid, invalid(repair)  -> model 2: valid
    const models: string[] = [];
    const replies: Record<string, string[]> = {
      'openai/gpt-oss-120b': ['{"nope":1}', '{"still":"bad"}'],
      'qwen/qwen3.8-27b': [VALID],
    };
    installFetch((_url, init) => {
      const model = (JSON.parse(init.body as string) as { model: string }).model;
      models.push(model);
      return chat(replies[model].shift() as string);
    });
    const r = await aiJSON(base);
    expect(r.model).toBe('qwen/qwen3.8-27b');
    expect(models).toEqual(['openai/gpt-oss-120b', 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b']);
  });

  it('gives up with AiUnavailableError after one repair + one attempt on every other model', async () => {
    const { calls } = installFetch(() => chat('{"nope":1}'));
    await expect(aiJSON(base)).rejects.toBeInstanceOf(AiUnavailableError);
    expect(calls).toHaveLength(4); // m1 + repair, m2, m3
  });

  it('treats an empty completion (reasoning ate the token budget) as a model failure', async () => {
    const replies = [chat('', { finish: 'length' }), chat(VALID)];
    const { calls } = installFetch(() => replies.shift() as Response);
    const r = await aiJSON(base);
    expect(r.model).toBe('qwen/qwen3.8-27b');
    expect(calls).toHaveLength(2); // no repair wasted on an empty reply
  });

  it('salvages the provider\'s failed_generation after a json_validate_failed 400', async () => {
    installFetch(() => failure(400, 'Failed to generate JSON', {}, { code: 'json_validate_failed', failed_generation: '```json\n' + VALID + '\n```' }));
    const r = await aiJSON(base);
    expect(r.data).toEqual({ title: 'Dal', servings: 2 });
  });
});

describe('model fallback, retries and timeouts', () => {
  it('falls back smart -> qwen -> fast on 429 and strips reasoning_effort for qwen', async () => {
    const seen: { model: string; effort: unknown }[] = [];
    installFetch((_url, init) => {
      const b = JSON.parse(init.body as string) as { model: string; reasoning_effort?: unknown };
      seen.push({ model: b.model, effort: b.reasoning_effort });
      return b.model === 'openai/gpt-oss-20b' ? chat(VALID) : failure(429, 'rate limited', { 'retry-after': '30' });
    });
    const r = await aiJSON(base);
    expect(r.model).toBe('openai/gpt-oss-20b');
    expect(seen.map((s) => s.model)).toEqual(['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b']);
    expect(seen[0].effort).toBe('low');
    expect(seen[1].effort).toBeUndefined();
    expect(seen[2].effort).toBe('low');
  });

  it('fast tier chain is fast -> smart', async () => {
    const models: string[] = [];
    installFetch((_url, init) => {
      const m = (JSON.parse(init.body as string) as { model: string }).model;
      models.push(m);
      return m === 'openai/gpt-oss-120b' ? chat(VALID) : failure(429, 'slow down', { 'retry-after': '60' });
    });
    const r = await aiJSON({ ...base, tier: 'fast' });
    expect(models).toEqual(['openai/gpt-oss-20b', 'openai/gpt-oss-120b']);
    expect(r.model).toBe('openai/gpt-oss-120b');
  });

  it('retries the same model on 5xx with backoff', async () => {
    const replies = [failure(503, 'unavailable'), chat(VALID)];
    const { calls } = installFetch(() => replies.shift() as Response);
    const r = await aiJSON(base);
    expect(r.model).toBe('openai/gpt-oss-120b');
    expect(calls.map((c) => c.body?.model)).toEqual(['openai/gpt-oss-120b', 'openai/gpt-oss-120b']);
  });

  it('honours a short retry-after header on the same model (decimal seconds)', async () => {
    const sleep = vi.fn(async () => undefined);
    restoreTuning();
    restoreTuning = fastTuning({ sleep });
    const replies = [failure(429, 'slow down', { 'retry-after': '0.004' }), chat(VALID)];
    const { calls } = installFetch(() => replies.shift() as Response);
    await aiJSON(base);
    expect(calls).toHaveLength(2);
    expect(sleep).toHaveBeenCalledWith(4);
  });

  it('skips to the next model instead of waiting when retry-after is long', async () => {
    const sleep = vi.fn(async () => undefined);
    restoreTuning();
    restoreTuning = fastTuning({ sleep });
    const replies = [failure(429, 'daily limit', { 'retry-after': '3600' }), chat(VALID)];
    const { calls } = installFetch(() => replies.shift() as Response);
    const r = await aiJSON(base);
    expect(r.model).toBe('qwen/qwen3.8-27b');
    expect(calls).toHaveLength(2);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('retries without response_format / reasoning_effort when the provider rejects them (400)', async () => {
    const replies = [failure(400, "response_format not supported with this model"), chat(VALID)];
    const { calls } = installFetch(() => replies.shift() as Response);
    const r = await aiJSON(base);
    expect(r.model).toBe('openai/gpt-oss-120b');
    expect(calls[0].body).toHaveProperty('response_format');
    expect(calls[1].body).not.toHaveProperty('response_format');
    expect(calls[1].body).not.toHaveProperty('reasoning_effort');
  });

  it('times out hung requests (AbortController) and recovers on a retry', async () => {
    restoreTuning();
    restoreTuning = fastTuning({ timeoutMs: 100, maxRetries: 1 });
    let n = 0;
    const { calls } = installFetch((_url, init) => (n++ === 0 ? hang(init) : chat(VALID)));
    const r = await aiJSON(base);
    expect(r.data.title).toBe('Dal');
    expect(calls).toHaveLength(2);
    expect(calls[0].init.signal?.aborted).toBe(true);
  });

  it('gives up with AiUnavailableError when every model times out', async () => {
    restoreTuning();
    restoreTuning = fastTuning({ timeoutMs: 100, maxRetries: 0 });
    const { calls } = installFetch((_url, init) => hang(init));
    const started = Date.now();
    const err = await aiJSON(base).catch((e) => e);
    expect(err).toBeInstanceOf(AiUnavailableError);
    expect(String(err.cause)).toMatch(/timed out/i);
    expect(calls).toHaveLength(3);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('survives a network error (fetch rejects)', async () => {
    const replies: (Response | Error)[] = [new TypeError('fetch failed'), chat(VALID)];
    installFetch(() => {
      const r = replies.shift() as Response | Error;
      if (r instanceof Error) throw r;
      return r;
    });
    expect((await aiJSON(base)).data.title).toBe('Dal');
  });
});

describe('cache', () => {
  it('serves identical calls from the cache (default on, 1 hour) without calling Groq', async () => {
    const { calls } = installFetch(() => chat(VALID));
    const first = await aiJSON(base);
    const second = await aiJSON(base);
    expect(first.cached).toBe(false);
    expect(second).toEqual({ data: { title: 'Dal', servings: 2 }, model: 'openai/gpt-oss-120b', cached: true });
    expect(calls).toHaveLength(1);
    expect(store.cacheSet).toHaveBeenCalledWith(expect.any(String), 'test', 'openai/gpt-oss-120b', expect.anything(), 3600);
  });

  it('honours a custom TTL and cache: false', async () => {
    const { calls } = installFetch(() => chat(VALID));
    await aiJSON({ ...base, cache: { ttlSec: 90 } });
    expect(store.cacheSet).toHaveBeenCalledWith(expect.any(String), 'test', expect.any(String), expect.anything(), 90);
    await aiJSON({ ...base, cache: false });
    await aiJSON({ ...base, cache: false });
    expect(calls).toHaveLength(3); // 1 + 2 uncached
    expect(store.cacheSet).toHaveBeenCalledTimes(1);
  });

  it('keys on feature, tier, system, prompt and schema shape', () => {
    const k = (o: Partial<Parameters<typeof cacheKey>[0]> = {}) =>
      cacheKey({ feature: 'f', tier: 'smart', system: 's', prompt: 'p', schemaDesc: 'd', ...o });
    expect(k()).toMatch(/^[0-9a-f]{64}$/);
    expect(k()).toBe(k());
    for (const change of [{ feature: 'g' }, { tier: 'fast' }, { system: 't' }, { prompt: 'q' }, { schemaDesc: 'e' }]) {
      expect(k(change)).not.toBe(k());
    }
    // field boundaries cannot be confused
    expect(k({ system: 'ab', prompt: 'c' })).not.toBe(k({ system: 'a', prompt: 'bc' }));
  });

  it('a different prompt or a different schema is a cache miss', async () => {
    const { calls } = installFetch(() => chat(VALID));
    await aiJSON(base);
    await aiJSON({ ...base, prompt: 'Something else' });
    await aiJSON({ ...base, schema: z.object({ title: z.string(), servings: z.number(), extra: z.string().optional() }) });
    expect(calls).toHaveLength(3);
  });

  it('ignores (and replaces) cached data that no longer validates', async () => {
    const key = cacheKey({ feature: 'test', tier: 'smart', system: base.system, prompt: base.prompt, schemaDesc: '{ title: string, servings: integer(1..) }' });
    cacheMap.set(key, { response: { title: 'Poisoned' }, model: 'x' });
    const { calls } = installFetch(() => chat(VALID));
    const r = await aiJSON(base);
    expect(r.cached).toBe(false);
    expect(r.data.title).toBe('Dal');
    expect(calls).toHaveLength(1);
  });

  it('works when the cache layer is unavailable (cacheGet returns null, cacheSet is a no-op)', async () => {
    vi.mocked(store.cacheGet).mockResolvedValue(null);
    vi.mocked(store.cacheSet).mockResolvedValue(undefined);
    installFetch(() => chat(VALID));
    expect((await aiJSON(base)).data.title).toBe('Dal');
  });
});

describe('usage logging and privacy', () => {
  it('logs metadata only: feature, model, tokens, latency, cached, ok', async () => {
    installFetch(() => chat(VALID, { prompt: 100, completion: 20 }));
    await aiJSON({ ...base, userId: 'user-1' });
    expect(store.logUsage).toHaveBeenCalledTimes(1);
    const entry = vi.mocked(store.logUsage).mock.calls[0][0];
    expect(entry).toMatchObject({ feature: 'test', model: 'openai/gpt-oss-120b', promptTokens: 100, completionTokens: 20, ok: true, userId: 'user-1' });
    expect(entry.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('logs a cache hit as cached with no tokens', async () => {
    installFetch(() => chat(VALID));
    await aiJSON(base);
    vi.mocked(store.logUsage).mockClear();
    await aiJSON(base);
    expect(vi.mocked(store.logUsage).mock.calls[0][0]).toMatchObject({ cached: true, ok: true });
  });

  it('logs failed attempts per model without prompt text or the API key', async () => {
    installFetch(() => failure(500, 'Bearer test-key leaked? gsk_abc123SECRET'));
    await aiJSON({ ...base, prompt: 'my-secret-prompt-text' }).catch(() => undefined);
    const logged = JSON.stringify(vi.mocked(store.logUsage).mock.calls);
    expect(logged).not.toContain('my-secret-prompt-text');
    expect(logged).not.toContain('SECRET');
    expect(logged).not.toContain('test-key');
    expect(vi.mocked(store.logUsage).mock.calls.every(([e]) => e.ok === false)).toBe(true);
  });

  it('never writes prompts or the key to the console', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    installFetch(() => chat(VALID));
    await aiJSON({ ...base, prompt: 'private-user-data-123' });
    installFetch(() => failure(500, 'x'));
    await aiJSON({ ...base, prompt: 'private-user-data-456', cache: false }).catch(() => undefined);
    const output = JSON.stringify(spies.flatMap((s) => s.mock.calls));
    expect(output).not.toContain('private-user-data');
    expect(output).not.toContain('test-key');
    spies.forEach((s) => s.mockRestore());
  });
});
