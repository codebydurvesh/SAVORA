/** English number words -> numbers (0-99 plus a/an/half/couple). Used by the timer extractor and the voice intent parser. */

const UNITS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

/** Regex source matching a number word (optionally "forty five" / "forty-five"). Contains no capture groups. */
export const NUMBER_WORD_SRC = `(?:(?:${Object.keys(TENS).join('|')})(?:[\\s-](?:${Object.keys(UNITS).slice(1, 10).join('|')}))?|${Object.keys(UNITS).join('|')})`;

/** "forty five" -> 45, "ten" -> 10; null when the token is not a number word. */
export function wordToNumber(word: string): number | null {
  const parts = word.toLowerCase().trim().split(/[\s-]+/);
  if (parts.length === 1) {
    if (parts[0] in UNITS) return UNITS[parts[0]];
    if (parts[0] in TENS) return TENS[parts[0]];
    return null;
  }
  if (parts.length === 2 && parts[0] in TENS && parts[1] in UNITS && UNITS[parts[1]] >= 1 && UNITS[parts[1]] <= 9) {
    return TENS[parts[0]] + UNITS[parts[1]];
  }
  return null;
}

const SPOKEN_NUM_RE = new RegExp(`\\b${NUMBER_WORD_SRC}\\b`, 'g');

/**
 * Normalises spoken durations and numbers so later regexes only deal with digits:
 *   "an hour and a half" -> "90 minutes", "half an hour" -> "30 minutes", "a couple of minutes" -> "2 minutes",
 *   "a minute" -> "1 minute", "ten minutes" -> "10 minutes", "forty five seconds" -> "45 seconds".
 */
export function normaliseSpokenNumbers(input: string): string {
  let s = input.toLowerCase();
  s = s.replace(/\b(?:an|one|1) hour and a half\b/g, '90 minutes');
  s = s.replace(/\b(\d+|a|an|one) and a half hours?\b/g, (_m, n: string) => `${(isNaN(Number(n)) ? 1 : Number(n)) * 60 + 30} minutes`);
  s = s.replace(/\bhalf an? hour\b/g, '30 minutes');
  s = s.replace(/\ba couple of (minutes?|hours?|seconds?)\b/g, (_m, u: string) => `2 ${u}`);
  s = s.replace(SPOKEN_NUM_RE, (m) => String(wordToNumber(m) ?? m));
  s = s.replace(/\b(?:a|an) (minute|hour|second)\b/g, '1 $1');
  return s;
}
