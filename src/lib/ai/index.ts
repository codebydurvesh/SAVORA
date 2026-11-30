/**
 * `@/lib/ai` - SAVORA's Groq client (plain `fetch`, no SDK). SERVER-ONLY: it reads process.env and talks to MongoDB, so
 * never import it from a client component. (Next's `server-only` package is not installed; this is the rule.)
 *
 *   aiJSON            structured output validated by zod (cache + model fallback + one repair retry)
 *   aiText            plain text reply
 *   aiStream          plain-text ReadableStream<Uint8Array>, ready for `new Response(stream)`
 *   transcribeAudio   whisper-large-v3-turbo speech-to-text
 *   scorePromptInjection   Prompt Guard 2 classifier (fails open)
 *   isAiConfigured / AiUnavailableError   - callers must catch the error and use their rule-based fallback
 *   getAiUsageStats   admin dashboard aggregation over AiUsageLog
 *
 * See core.ts for the behaviour contract (defaults, caching, fallback, streaming rules).
 */
export type { AiTier } from './config';
export { aiTuning, isAiConfigured } from './config';
export { AiInputError, AiUnavailableError } from './errors';
export { aiJSON, aiStream, aiText } from './core';
export { transcribeAudio } from './audio';
export { scorePromptInjection } from './guard';
export { getAiUsageStats } from './store';
export type { AiUsageRow, AiUsageStats } from './store';
export { describeSchema, extractJson } from './json';
