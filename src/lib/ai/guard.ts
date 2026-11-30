/**
 * Prompt-injection screening with Llama Prompt Guard 2 (86M) on Groq.
 *
 * The model is a classifier: it answers with the injection PROBABILITY as a string in `message.content`
 * (for example "0.9996"). We send the user's text (truncated to 2,000 characters), parse the number, clamp it to
 * 0-1, and flag the text when the score is > 0.8.
 *
 * FAILS OPEN: if AI is not configured, the call times out (6 s, no retries), errors, or returns something we cannot
 * parse, the result is `{ score: 0, flagged: false }` - a flaky safety classifier must never take the feature down
 * (the other defences - input validation, output encoding, rate limits - still apply).
 */
import { aiTuning, CHAT_URL, isAiConfigured, PROMPT_GUARD_MAX_CHARS, PROMPT_GUARD_MODEL, PROMPT_GUARD_THRESHOLD } from './config';
import { postForJson } from './groq';
import { logUsage } from './store';

/** Extract the probability from the classifier's reply; anything unparseable counts as 0 (fail open). */
export function parseGuardScore(content: unknown): number {
  if (typeof content !== 'string') return 0;
  const text = content.trim();
  const num = text.match(/-?\d*\.?\d+(?:e-?\d+)?/i);
  if (num) {
    const v = parseFloat(num[0]);
    if (Number.isFinite(v)) return Math.min(1, Math.max(0, v));
  }
  // Defensive: some guard variants answer with a label instead of a probability.
  if (/\b(injection|jailbreak|malicious|unsafe)\b/i.test(text)) return 1;
  return 0;
}

export async function scorePromptInjection(text: string): Promise<{ score: number; flagged: boolean }> {
  const open = { score: 0, flagged: false };
  if (typeof text !== 'string' || !text.trim() || !isAiConfigured()) return open;
  const started = Date.now();
  try {
    const json = (await postForJson(
      CHAT_URL,
      JSON.stringify({ model: PROMPT_GUARD_MODEL, messages: [{ role: 'user', content: text.slice(0, PROMPT_GUARD_MAX_CHARS) }] }),
      { json: true, timeoutMs: aiTuning.guardTimeoutMs }
    )) as { choices?: { message?: { content?: unknown } }[]; usage?: { prompt_tokens?: number } };
    const score = parseGuardScore(json?.choices?.[0]?.message?.content);
    await logUsage({
      feature: 'prompt_guard',
      model: PROMPT_GUARD_MODEL,
      promptTokens: Number(json?.usage?.prompt_tokens) || 0,
      latencyMs: Date.now() - started,
      ok: true,
    });
    return { score, flagged: score > PROMPT_GUARD_THRESHOLD };
  } catch (e) {
    await logUsage({ feature: 'prompt_guard', model: PROMPT_GUARD_MODEL, latencyMs: Date.now() - started, ok: false, error: e });
    return open;
  }
}
