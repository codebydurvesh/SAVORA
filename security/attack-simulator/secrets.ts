import { randomBytes, randomInt } from 'node:crypto';
import { SYNTHETIC_DOMAIN } from './contract';

/** Random identity material for the synthetic accounts. Nothing here is a real credential. */

const LOWER_ALNUM = 'abcdefghijklmnopqrstuvwxyz0123456789';
const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function randomId(length = 8, alphabet: string = LOWER_ALNUM): string {
  let out = '';
  for (let i = 0; i < length; i++) out += alphabet[randomInt(alphabet.length)];
  return out;
}

export function newRunId(): string {
  return `run-${randomId(8)}`;
}

/** `label-<random>@savora.test`. The label is lower-case letters/digits only (hyphens are allowed between parts). */
export function syntheticEmail(label: string): string {
  const clean = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'sim';
  return `${clean}-${randomId(8)}@${SYNTHETIC_DOMAIN}`;
}

const KEYBOARD_WALKS = ['qwer', 'wert', 'erty', 'rtyu', 'tyui', 'yuio', 'uiop', 'asdf', 'sdfg', 'dfgh', 'fghj', 'ghjk', 'hjkl', 'zxcv', 'xcvb', 'cvbn', 'vbnm', '1234', '2345', '3456', '4567', '5678', '6789', '7890'];

/** Mirrors the app's password policy (10..72 bytes, >=3 character classes, no run of 4, no sequences, no keyboard walks, no personal substrings). */
export function isPolicySafe(password: string, personal: readonly string[] = []): boolean {
  const bytes = Buffer.byteLength(password, 'utf8');
  if (bytes < 10 || bytes > 72) return false;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(password)).length;
  if (classes < 3) return false;
  const lower = password.toLowerCase();
  for (let i = 0; i + 3 < lower.length; i++) {
    const w = lower.slice(i, i + 4);
    if (/^(.)\1{3}$/.test(w)) return false;
    if (KEYBOARD_WALKS.includes(w)) return false;
    const codes = [...w].map((c) => c.charCodeAt(0));
    const asc = codes.every((c, k) => k === 0 || c === codes[k - 1] + 1);
    const desc = codes.every((c, k) => k === 0 || c === codes[k - 1] - 1);
    if (asc || desc) return false;
  }
  for (const p of personal) {
    const s = p.toLowerCase();
    if (s.length >= 4 && lower.includes(s)) return false;
  }
  return true;
}

/** `Zq` + 14 random base64url characters + `!9`: always >= 4 character classes, regenerated until it satisfies the policy. */
export function generatePassword(personal: readonly string[] = []): string {
  for (let attempt = 0; attempt < 200; attempt++) {
    const pw = `Zq${randomId(14, B64URL)}!9`;
    if (isPolicySafe(pw, personal)) return pw;
  }
  // Statistically unreachable; fall back to an obviously safe shape rather than throw mid-run.
  return `Zq${randomBytes(9).toString('hex')}Mx!9`;
}

/** Display names: letters and spaces only so every plausible allow-list regex accepts them. */
export function syntheticName(role: string): string {
  const word = role.replace(/[^a-z]/gi, ' ').trim() || 'probe';
  const cap = word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
  return `Savora Sim ${cap}`.slice(0, 50);
}
