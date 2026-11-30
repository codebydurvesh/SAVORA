import { isCommonPassword } from './common-passwords';

/**
 * Password policy for NEW passwords (registration). Client-safe: pure TypeScript, no Node imports, shared with the
 * sign-up strength meter. Login never applies it, so accounts created under older rules keep working.
 *
 *  - 10..72 BYTES (bcrypt ignores everything after byte 72)
 *  - not in the common-password list (after leet normalisation: p@ssw0rd -> password)
 *  - no personal substrings (name / e-mail local part)
 *  - no 4+ identical characters, ascending/descending sequence or keyboard walk
 *  - at least 3 character classes, unless the password is a 16+ character passphrase
 */
export const PASSWORD_MIN_BYTES = 10;
export const PASSWORD_MAX_BYTES = 72;

export interface PasswordCheck {
  id: 'length' | 'max' | 'classes' | 'common' | 'personal' | 'pattern';
  label: string;
  ok: boolean;
}

export interface PasswordEvaluation {
  ok: boolean;
  /** 0 (very weak) .. 4 (strong) */
  score: 0 | 1 | 2 | 3 | 4;
  bits: number;
  checks: PasswordCheck[];
  /** human readable problems (empty when ok) */
  issues: string[];
}

const SEQUENCES = ['abcdefghijklmnopqrstuvwxyz', '0123456789', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm'];

function byteLength(s: string): number {
  return new TextEncoder().encode(s).length;
}

function charClasses(s: string): number {
  let n = 0;
  if (/[a-z]/.test(s)) n++;
  if (/[A-Z]/.test(s)) n++;
  if (/\d/.test(s)) n++;
  if (/[^A-Za-z0-9]/.test(s)) n++;
  return n;
}

function hasSequence(s: string, run = 4): boolean {
  const lower = s.toLowerCase();
  for (const seq of SEQUENCES) {
    const rev = [...seq].reverse().join('');
    for (let i = 0; i + run <= seq.length; i++) {
      const chunk = seq.slice(i, i + run);
      const back = rev.slice(i, i + run);
      if (lower.includes(chunk) || lower.includes(back)) return true;
    }
  }
  return false;
}

function hasPersonal(password: string, ctx: { name?: string; email?: string }): boolean {
  const lower = password.toLowerCase();
  const tokens: string[] = [];
  if (ctx.name) tokens.push(...ctx.name.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 3));
  if (ctx.email) {
    const local = ctx.email.toLowerCase().split('@')[0] ?? '';
    tokens.push(...local.split(/[^a-z0-9]+/).filter((t) => t.length >= 3));
  }
  return tokens.some((t) => lower.includes(t));
}

/** Rough strength estimate in bits (charset size x length, minus penalties for patterns). O(length). */
export function estimateBits(password: string): number {
  let pool = 0;
  if (/[a-z]/.test(password)) pool += 26;
  if (/[A-Z]/.test(password)) pool += 26;
  if (/\d/.test(password)) pool += 10;
  if (/[^A-Za-z0-9]/.test(password)) pool += 33;
  if (!pool) return 0;
  let bits = password.length * Math.log2(pool);
  const unique = new Set(password).size;
  bits -= Math.max(0, password.length - unique) * 1.5; // repeated characters add little
  if (hasSequence(password)) bits -= 10;
  if (/(.)\1{2,}/.test(password)) bits -= 8;
  if (isCommonPassword(password)) bits = Math.min(bits, 12);
  return Math.max(0, Math.round(bits));
}

export function evaluatePassword(password: string, ctx: { name?: string; email?: string } = {}): PasswordEvaluation {
  const bytes = byteLength(password);
  const classes = charClasses(password);
  const passphrase = password.length >= 16;

  const checks: PasswordCheck[] = [
    { id: 'length', label: `At least ${PASSWORD_MIN_BYTES} characters`, ok: bytes >= PASSWORD_MIN_BYTES },
    { id: 'max', label: `At most ${PASSWORD_MAX_BYTES} bytes`, ok: bytes <= PASSWORD_MAX_BYTES },
    { id: 'classes', label: 'Mix of 3 of: lower, upper, number, symbol (or 16+ characters)', ok: passphrase || classes >= 3 },
    { id: 'common', label: 'Not a common password', ok: !isCommonPassword(password) },
    { id: 'personal', label: 'Does not contain your name or email', ok: !hasPersonal(password, ctx) },
    { id: 'pattern', label: 'No repeats (aaaa) or sequences (1234, qwer)', ok: !/(.)\1{3,}/.test(password) && !hasSequence(password) },
  ];

  const bits = estimateBits(password);
  const score = (bits < 28 ? 0 : bits < 36 ? 1 : bits < 50 ? 2 : bits < 64 ? 3 : 4) as PasswordEvaluation['score'];
  const issues = checks.filter((c) => !c.ok).map((c) => c.label);
  return { ok: issues.length === 0 && score >= 2, score, bits, checks, issues };
}

export const STRENGTH_LABELS = ['Very weak', 'Weak', 'Okay', 'Good', 'Strong'] as const;
