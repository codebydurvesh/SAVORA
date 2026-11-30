import { describe, expect, it } from 'vitest';
import { isCommonPassword, leetNormalize } from '@/lib/security/common-passwords';
import { estimateBits, evaluatePassword } from '@/lib/security/password-policy';
import { registerSchema } from '@/lib/auth/schemas';

describe('evaluatePassword', () => {
  it.each(['S3cure-pass!', 'Correct-Horse-Battery-9', 'Zq4KfP9xLm2VbN7r!9', 'purple elephants dance quietly at noon', 'T0mato&Basil#Soup'])('accepts a good password: %s', (pw) => {
    const r = evaluatePassword(pw, { name: 'Asha Rao', email: 'asha@example.com' });
    expect(r.ok, pw + ' ' + r.issues.join('|')).toBe(true);
    expect(r.score).toBeGreaterThanOrEqual(2);
  });

  it.each([
    ['too short', 'Ab1!xyz', 'length'],
    ['common', 'password123', 'common'],
    ['common with leet', 'P@ssw0rd!!', 'common'],
    ['common with a year', 'Summer2026!', 'common'],
    ['app specific', 'Savora@123', 'common'],
    ['keyboard walk', 'qwertyuiop1', 'common'],
    ['sequence', 'Abcd1234xyZ!', 'pattern'],
    ['repeats', 'Hello!!!!World9', 'pattern'],
    ['one character class', 'justlowercase', 'classes'],
  ])('rejects %s (%s)', (_label, pw, failing) => {
    const r = evaluatePassword(pw);
    expect(r.ok).toBe(false);
    expect(r.checks.find((c) => c.id === failing)?.ok, pw).toBe(false);
  });

  it('a 16+ character passphrase may use a single character class', () => {
    expect(evaluatePassword('mango sunrise over green hills').ok).toBe(true);
    expect(evaluatePassword('mango sunrise over green hills').checks.find((c) => c.id === 'classes')?.ok).toBe(true);
  });

  it('rejects passwords that contain the name or the e-mail local part', () => {
    expect(evaluatePassword('Asha-Rao-2026-x!', { name: 'Asha Rao' }).checks.find((c) => c.id === 'personal')?.ok).toBe(false);
    expect(evaluatePassword('Zq9!sunnyDay#asha77', { email: 'asha77@example.com' }).checks.find((c) => c.id === 'personal')?.ok).toBe(false);
    expect(evaluatePassword('Zq9!sunnyDay#koala', { name: 'Asha Rao', email: 'asha@example.com' }).ok).toBe(true);
  });

  it('measures the 72 BYTE limit (bcrypt), not 72 characters', () => {
    expect(evaluatePassword('Aa1!' + 'x'.repeat(68)).checks.find((c) => c.id === 'max')?.ok).toBe(true);
    expect(evaluatePassword('Aa1!' + 'x'.repeat(69)).checks.find((c) => c.id === 'max')?.ok).toBe(false);
    // 30 emoji = 120 bytes, only 30 characters
    expect(evaluatePassword('Aa1!' + '\u{1F600}'.repeat(30)).checks.find((c) => c.id === 'max')?.ok).toBe(false);
  });

  it('strength estimate grows with length and variety, and common passwords are capped', () => {
    expect(estimateBits('aaaaaaaaaa')).toBeLessThan(estimateBits('xK3#vQ9!zL'));
    expect(estimateBits('xK3#vQ9!zL')).toBeLessThan(estimateBits('xK3#vQ9!zL-mP7$wN2&'));
    expect(estimateBits('password123')).toBeLessThanOrEqual(12);
    expect(estimateBits('')).toBe(0);
  });
});

describe('common-password list', () => {
  it('normalises leet speak', () => {
    expect(leetNormalize('P@ssw0rd!')).toBe('passwordi');
    expect(isCommonPassword('P@ssw0rd')).toBe(true);
    expect(isCommonPassword('Qwerty123')).toBe(true);
    expect(isCommonPassword('Tr0ub4dor&3')).toBe(false);
  });
});

describe('registerSchema (strict, string-only)', () => {
  const ok = { name: 'Asha Rao', email: 'ASHA@Example.com ', password: 'S3cure-pass!' };

  it('trims and lower-cases the e-mail and accepts a clean body', () => {
    const r = registerSchema.safeParse(ok);
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.email).toBe('asha@example.com');
  });

  it('rejects unknown keys (mass assignment) and objects where strings belong (NoSQL operators)', () => {
    expect(registerSchema.safeParse({ ...ok, role: 'admin' }).success).toBe(false);
    expect(registerSchema.safeParse({ ...ok, isAdmin: true }).success).toBe(false);
    expect(registerSchema.safeParse({ ...ok, email: { $ne: null } }).success).toBe(false);
    expect(registerSchema.safeParse({ ...ok, name: ['a', 'b'] }).success).toBe(false);
    expect(registerSchema.safeParse({ ...ok, password: { $gt: '' } }).success).toBe(false);
  });

  it('names are allow-listed: markup can never be stored', () => {
    for (const name of ['<script>alert(1)</script>', '<img src=x onerror=alert(1)>', 'Robert"; DROP TABLE', 'A', 'x'.repeat(51)]) {
      expect(registerSchema.safeParse({ ...ok, name }).success, name).toBe(false);
    }
    for (const name of ["Ravi D'Souza", 'Anne-Marie O’Neil', 'José Álvarez', 'अशोक Kumar']) {
      expect(registerSchema.safeParse({ ...ok, name }).success, name).toBe(true);
    }
  });

  it('the password policy runs inside the schema, with the name and e-mail as context', () => {
    expect(registerSchema.safeParse({ ...ok, password: 'password123' }).success).toBe(false);
    expect(registerSchema.safeParse({ ...ok, password: 'Asha-Rao-2026-x!' }).success).toBe(false);
  });

  it('the honeypot field is declared (so .strict() does not reject bots before the honeypot logic sees them)', () => {
    expect(registerSchema.safeParse({ ...ok, website: 'http://spam.example' }).success).toBe(true);
  });
});
