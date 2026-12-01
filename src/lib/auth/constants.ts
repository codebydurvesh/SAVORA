/** Edge-safe constants (imported by middleware). */
export const ACCESS_COOKIE = 'savora_at';
export const REFRESH_COOKIE = 'savora_rt';
/** Non-httpOnly flag cookie (value '1') meaning 'a session probably exists'; lets the browser skip /me + /refresh for guests. */
export const SESSION_HINT_COOKIE = 'savora_session';

/** Shown by login / refresh when an administrator blocked the account. */
export const BLOCKED_MESSAGE = 'This account has been blocked. Contact an administrator.';

const UNITS: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86_400, w: 604_800 };

/** "15m" -> 900, "7d" -> 604800, "3600" -> 3600. Falls back to `fallbackSec` for junk input. */
export function parseDurationSec(input: string | undefined, fallbackSec: number): number {
  if (!input) return fallbackSec;
  const m = /^\s*(\d+)\s*([smhdw]?)\s*$/i.exec(input);
  if (!m) return fallbackSec;
  const n = Number(m[1]);
  const unit = m[2] ? UNITS[m[2].toLowerCase()] : 1;
  const sec = n * unit;
  return sec > 0 ? sec : fallbackSec;
}

export function accessTtlSec(): number {
  return parseDurationSec(process.env.JWT_ACCESS_EXPIRES_IN, 15 * 60);
}

export function refreshTtlSec(): number {
  return parseDurationSec(process.env.JWT_REFRESH_EXPIRES_IN, 7 * 24 * 3600);
}
