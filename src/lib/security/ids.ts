/**
 * Edge-safe identifiers (Web Crypto only).
 * Event reference ids look like `EVT-8F3K2A9Q`: `EVT-` + 8 Crockford base32 characters (40 bits from the CSPRNG).
 * The SEC-A <-> SEC-B interface depends on this exact format: /^EVT-[0-9A-HJKMNP-TV-Z]{8}$/.
 */

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export const EVENT_ID_RE = /^EVT-[0-9A-HJKMNP-TV-Z]{8}$/;

export function newEventId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let out = 'EVT-';
  for (let i = 0; i < 8; i++) out += CROCKFORD[bytes[i] & 31];
  return out;
}

/** Random hex string of `bytes` bytes. */
export function randomHex(bytes = 32): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Random base64 nonce (CSP). */
export function randomNonce(bytes = 16): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  let bin = '';
  for (const b of buf) bin += String.fromCharCode(b);
  return btoa(bin);
}
