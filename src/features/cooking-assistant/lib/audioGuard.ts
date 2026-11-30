/** Upload checks for the Whisper fallback: mime whitelist, magic-byte sniffing and hallucination filtering. Pure functions. */

export const MAX_AUDIO_BYTES = 2.5 * 1024 * 1024;
export const MIN_AUDIO_BYTES = 1024;

const EXT_BY_MIME: Record<string, string> = {
  'audio/webm': 'webm',
  'video/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'mp4',
  'audio/x-m4a': 'm4a',
  'audio/m4a': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
};

/** `audio/webm;codecs=opus` -> `audio/webm` (lower-case, parameters stripped). */
export function baseMime(type: string): string {
  return (type || '').split(';')[0].trim().toLowerCase();
}

export function extForMime(type: string): string | null {
  return EXT_BY_MIME[baseMime(type)] ?? null;
}

const ascii = (b: Uint8Array, from: number, s: string) => s.split('').every((ch, i) => b[from + i] === ch.charCodeAt(0));

/** True when the first bytes look like webm/mkv, ogg, mp4/m4a, wav or mp3: the client-declared mime is never trusted on its own. */
export function sniffAudio(b: Uint8Array): boolean {
  if (b.length < 12) return false;
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return true; // EBML (webm)
  if (ascii(b, 0, 'OggS')) return true;
  if (ascii(b, 4, 'ftyp')) return true; // mp4 / m4a
  if (ascii(b, 0, 'RIFF') && ascii(b, 8, 'WAVE')) return true;
  if (ascii(b, 0, 'ID3')) return true;
  if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return true; // mp3 frame sync
  return false;
}

const HALLUCINATIONS = new Set([
  'thank you', 'thanks', 'thank you for watching', 'thanks for watching', 'you', 'bye', 'bye bye', 'okay', 'ok', 'so', 'uh', 'um', 'mm', 'hmm', 'the end',
  'subtitles by the amaraorg community',
]);

/** Whisper invents stock phrases for silence; drop them (they would otherwise become bogus commands/questions). */
export function isLikelyHallucination(text: string): boolean {
  const t = text.toLowerCase().replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim();
  return t === '' || HALLUCINATIONS.has(t);
}
