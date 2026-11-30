import { z } from 'zod';
import { ApiError, apiHandler, parseObject, readFormData } from '@/lib/api';
import { AiInputError, AiUnavailableError, transcribeAudio } from '@/lib/ai';
import { MAX_AUDIO_BYTES, MIN_AUDIO_BYTES, baseMime, extForMime, isLikelyHallucination, sniffAudio } from '@/features/cooking-assistant/lib/audioGuard';

export const runtime = 'nodejs';
export const maxDuration = 60;

const fields = z.object({ language: z.enum(['en', 'hi']).optional() });

/** POST /api/assistant/transcribe - multipart `audio` (<= 2.5 MB webm/ogg/mp4/mp3/wav) -> Groq Whisper -> `{ text }` (the voice fallback). */
export const POST = apiHandler(
  async (req) => {
    const declared = Number(req.headers.get('content-length') ?? 0);
    if (declared > MAX_AUDIO_BYTES + 64 * 1024) throw new ApiError(413, 'Recording is too large (2.5 MB max)');

    const form = await readFormData(req);
    const file = form.get('audio');
    if (!file || typeof file === 'string' || typeof (file as Blob).arrayBuffer !== 'function') {
      throw new ApiError(400, 'An audio recording is required', { audio: ['Required'] });
    }
    const blob = file as Blob & { name?: string };
    if (blob.size > MAX_AUDIO_BYTES) throw new ApiError(413, 'Recording is too large (2.5 MB max)');
    if (blob.size < MIN_AUDIO_BYTES) throw new ApiError(400, 'Recording is too short', { audio: ['Too short'] });

    const mime = baseMime(blob.type);
    const ext = extForMime(mime);
    if (!ext) throw new ApiError(400, 'Unsupported audio format', { audio: [`Unsupported type "${mime || 'unknown'}"`] });

    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (!sniffAudio(bytes)) throw new ApiError(400, 'That file is not a valid audio recording', { audio: ['Invalid audio data'] });

    const { language } = parseObject({ language: (form.get('language') as string | null) ?? undefined }, fields);

    try {
      const named = new File([bytes], `audio.${ext}`, { type: mime });
      const raw = await transcribeAudio(named, { language });
      const text = raw.trim().slice(0, 400);
      return { text: isLikelyHallucination(text) ? '' : text, meta: { engine: 'whisper' as const } };
    } catch (err) {
      if (err instanceof AiUnavailableError) throw new ApiError(503, 'Voice transcription is unavailable right now. Use browser voice or type instead.');
      if (err instanceof AiInputError) throw new ApiError(400, err.message);
      throw err;
    }
  },
  { auth: 'required', rateLimit: { key: 'assistant:stt', limit: 20, windowSec: 60 } }
);
