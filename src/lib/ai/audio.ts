/**
 * Speech-to-text via Groq Whisper (`whisper-large-v3-turbo`, falling back to `whisper-large-v3`).
 *
 * The audio goes up as multipart/form-data. Two details matter:
 *  - the `file` part MUST carry a filename WITH an extension (Groq rejects "blob" with no extension): we use
 *    `file.name` when the Blob is a File that has one, otherwise `audio.<ext>` derived from the MIME type
 *    (default `audio.webm`, which is what browser MediaRecorder produces);
 *  - no Content-Type header is set by us - `fetch` adds the multipart boundary itself. The FormData is rebuilt for
 *    every retry because fetch consumes it.
 */
import { aiTuning, isAiConfigured, MAX_AUDIO_BYTES, TRANSCRIPTION_URL, WHISPER_FALLBACK_MODEL, WHISPER_MODEL } from './config';
import { AiInputError, AiUnavailableError, GroqError } from './errors';
import { Deadline, postForJson, withRetries } from './groq';
import { logUsage } from './store';

const EXT_BY_MIME: Record<string, string> = {
  'audio/webm': 'webm',
  'video/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/opus': 'opus',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/m4a': 'm4a',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/flac': 'flac',
  'audio/x-flac': 'flac',
};

export function audioFilename(file: Blob): string {
  const name = typeof File !== 'undefined' && file instanceof File ? file.name : '';
  if (name && /\.[A-Za-z0-9]{2,5}$/.test(name)) return name;
  const type = (file.type || '').split(';')[0].trim().toLowerCase();
  const ext = EXT_BY_MIME[type] ?? 'webm';
  return name ? `${name}.${ext}` : `audio.${ext}`;
}

export async function transcribeAudio(file: Blob, opts?: { language?: string }): Promise<string> {
  if (!isAiConfigured()) throw new AiUnavailableError('AI is not configured (set GROQ_API_KEY)', { reason: 'not_configured' });
  if (!file || typeof (file as Blob).size !== 'number' || file.size === 0) throw new AiInputError('The audio file is empty');
  if (file.size > MAX_AUDIO_BYTES) throw new AiInputError('The audio file is too large (max 25 MB)');

  const filename = audioFilename(file);
  const language = opts?.language?.trim();
  const deadline = new Deadline();
  let lastError: unknown;

  for (const model of [WHISPER_MODEL, WHISPER_FALLBACK_MODEL]) {
    const started = Date.now();
    try {
      const json = (await withRetries(
        () =>
          postForJson(
            TRANSCRIPTION_URL,
            () => {
              const form = new FormData();
              form.append('file', file, filename);
              form.append('model', model);
              form.append('response_format', 'json');
              form.append('temperature', '0');
              if (language) form.append('language', language);
              return form;
            },
            { json: false, timeoutMs: Math.min(aiTuning.timeoutMs, Math.max(1000, deadline.remaining())) }
          ),
        deadline
      )) as { text?: unknown };
      const text = typeof json?.text === 'string' ? json.text.trim() : '';
      await logUsage({ feature: 'transcribe', model, latencyMs: Date.now() - started, ok: true });
      return text;
    } catch (e) {
      if (e instanceof AiUnavailableError) throw e;
      lastError = e;
      await logUsage({ feature: 'transcribe', model, latencyMs: Date.now() - started, ok: false, error: e });
      if (e instanceof GroqError && e.fatal) throw new AiUnavailableError('The AI provider rejected our credentials', { reason: 'auth', cause: e });
      if (e instanceof GroqError && e.kind === 'budget') break;
    }
  }
  throw new AiUnavailableError('Speech-to-text is unavailable', { reason: 'all_models_failed', cause: lastError });
}
