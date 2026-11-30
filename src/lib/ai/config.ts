/**
 * AI configuration: endpoints, model chains, tunables.
 *
 * Environment (read at CALL time so tests and hot-reloads see changes):
 *   GROQ_API_KEY           required; absent / blank / obvious placeholder => AI is "not configured"
 *   GROQ_MODEL_SMART       default 'openai/gpt-oss-120b'
 *   GROQ_MODEL_FAST        default 'openai/gpt-oss-20b'
 *   GROQ_MODEL_FALLBACK    default 'qwen/qwen3.8-27b' (middle of the smart chain)
 *   GROQ_REASONING_EFFORT  default 'low' (only sent to gpt-oss models)
 *
 * Fallback chains:   smart -> [SMART, qwen, FAST]      fast -> [FAST, SMART]
 * Free-tier limits are per MODEL (about 8k tokens/min, 1k requests/day), so a 429 on one model usually means
 * another model still has quota - hence the chain.
 */

export type AiTier = 'smart' | 'fast';

export const GROQ_BASE_URL = 'https://api.groq.com/openai/v1';
export const CHAT_URL = `${GROQ_BASE_URL}/chat/completions`;
export const TRANSCRIPTION_URL = `${GROQ_BASE_URL}/audio/transcriptions`;

export const DEFAULT_SMART_MODEL = 'openai/gpt-oss-120b';
export const DEFAULT_FAST_MODEL = 'openai/gpt-oss-20b';
export const DEFAULT_FALLBACK_MODEL = 'qwen/qwen3.8-27b';
export const PROMPT_GUARD_MODEL = 'meta-llama/llama-prompt-guard-2-86m';
export const WHISPER_MODEL = 'whisper-large-v3-turbo';
export const WHISPER_FALLBACK_MODEL = 'whisper-large-v3';

/** Default cache TTL for aiJSON when `cache` is omitted (pass `cache: false` to disable). */
export const DEFAULT_CACHE_TTL_SEC = 60 * 60;
export const MAX_CACHE_TTL_SEC = 60 * 60 * 24 * 30;
export const PROMPT_GUARD_MAX_CHARS = 2000;
export const PROMPT_GUARD_THRESHOLD = 0.8;
export const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

/**
 * Mutable tunables (exported so tests can shrink the waits; production never touches them).
 */
export const aiTuning = {
  /** Per-HTTP-call timeout (AbortController). */
  timeoutMs: 25_000,
  /** Extra attempts on the SAME model for 429/5xx/timeouts. */
  maxRetries: 2,
  /** Exponential backoff base: base * 2^attempt (+ jitter) when the server gives no retry-after. */
  retryBaseMs: 500,
  /** Never sleep longer than this for one retry. */
  maxRetryWaitMs: 8_000,
  /** If the server asks us to wait longer than this, skip to the next model instead of waiting. */
  sameModelMaxWaitMs: 3_000,
  /** Whole aiJSON/aiText/aiStream call budget (route maxDuration is 60 s). */
  totalBudgetMs: 50_000,
  /** Prompt-guard calls are cheap and fail open, so they get a short fuse and no retries. */
  guardTimeoutMs: 6_000,
  sleep: (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)),
};

export function getApiKey(): string | undefined {
  const key = process.env.GROQ_API_KEY?.trim();
  if (!key) return undefined;
  if (/^(your[-_ ]|xxx|changeme|change[-_ ]me|placeholder|todo|<)/i.test(key)) return undefined;
  return key;
}

/** True when a usable GROQ_API_KEY is present. Cheap; safe to call on every request. */
export function isAiConfigured(): boolean {
  return getApiKey() !== undefined;
}

export function modelsFor(tier: AiTier): string[] {
  const smart = process.env.GROQ_MODEL_SMART?.trim() || DEFAULT_SMART_MODEL;
  const fast = process.env.GROQ_MODEL_FAST?.trim() || DEFAULT_FAST_MODEL;
  const qwen = process.env.GROQ_MODEL_FALLBACK?.trim() || DEFAULT_FALLBACK_MODEL;
  const chain = tier === 'fast' ? [fast, smart] : [smart, qwen, fast];
  return [...new Set(chain)];
}

export function reasoningEffort(): 'low' | 'medium' | 'high' {
  const e = process.env.GROQ_REASONING_EFFORT?.trim().toLowerCase();
  return e === 'medium' || e === 'high' ? e : 'low';
}

/** gpt-oss models accept `reasoning_effort`; other models would reject the parameter. */
export const supportsReasoningEffort = (model: string): boolean => /gpt-oss/i.test(model);
