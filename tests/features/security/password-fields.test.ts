import { describe, expect, it } from 'vitest';
import { POST as register } from '@/app/api/auth/register/route';
import { POST as login } from '@/app/api/auth/login/route';
import { DELETE as deleteMe } from '@/app/api/auth/me/route';
import { SecurityEvent } from '@/models/SecurityEvent';
import { PASSWORD_RULE_IDS, inspectItems, inspectJson, inspectText, isSecretKey, requestItems, walkJson } from '@/lib/security/waf';
import { callRoute, createTestUser, setupTestDB } from '../../helpers';

setupTestDB();

const GOOD = 'S3cure-pass!';
const SHIELD_REF = /^Request blocked by SAVORA Shield \(ref EVT-[0-9A-HJKMNP-TV-Z]{8}\)$/;
let n = 0;
const email = () => `pw${++n}-${Math.random().toString(36).slice(2, 6)}@example.com`;
const doRegister = (password: string, over: Record<string, unknown> = {}) =>
  callRoute(register, { method: 'POST', url: '/api/auth/register', body: { name: 'Asha Rao', email: email(), password, ...over } });
const doLogin = (e: string, password: string) => callRoute(login, { method: 'POST', url: '/api/auth/login', body: { email: e, password } });

// Passwords are only ever hashed, never interpreted. Each of these contains a sequence that the WAF flags in any OTHER field.
const SPECIAL = ["Tr0ub4dor&3'--x", 'P@$(w0rd)!', 'Zq9;b|c`d-Lm7!', 'Pa55"#word/*x*/!ok', 'x$(id);ls|cat`y`-Qz8!'];

describe('password fields: ordinary special characters never trip the WAF', () => {
  it.each(SPECIAL)('can register and then log in with %s', async (password) => {
    const e = email();
    const reg = await callRoute(register, { method: 'POST', url: '/api/auth/register', body: { name: 'Asha Rao', email: e, password } });
    expect(reg.status, reg.text).toBe(201);
    expect(reg.cookies.savora_at).toBeTruthy();
    const res = await doLogin(e, password);
    expect(res.status, res.text).toBe(200);
    expect(res.cookies.savora_at).toBeTruthy();
    expect(await SecurityEvent.countDocuments({ blocked: true, type: { $in: ['sqli', 'xss', 'command_injection', 'nosqli', 'path_traversal'] } })).toBe(0);
  });

  it('legacy / seeded accounts with a short, symbol-heavy password (a;b|c`d) can still log in', async () => {
    const { user } = await createTestUser({ email: email(), password: 'a;b|c`d' });
    expect((await doLogin(user.email, 'a;b|c`d')).status).toBe(200);
    const { user: other } = await createTestUser({ email: email(), password: "it's--$(x)" });
    expect((await doLogin(other.email, "it's--$(x)")).status).toBe(200);
  });

  it('other password-carrying fields (the DELETE /me confirmation) get the same treatment', async () => {
    const { cookie } = await createTestUser({ password: GOOD });
    const res = await callRoute(deleteMe, { method: 'DELETE', url: '/api/auth/me', body: { password: "P@$(w0rd)!'--" }, cookie });
    expect(res.status).toBe(403); // reached the handler (wrong password) instead of being stopped by the shield
    expect(res.json.message).toBe('Password is incorrect');
  });
});

describe('password fields: obvious injection is still blocked, with a reference and a logged event', () => {
  it('login', async () => {
    const e = email();
    await createTestUser({ email: e, password: GOOD });
    for (const password of [
      "' OR '1'='1",
      "' OR 1=1 --",
      '" OR ""="',
      "admin'--",
      "x' UNION SELECT password FROM users--",
      '<script>alert(1)</script>',
      'javascript:alert(1)',
      '" onerror=alert(1) x="',
      '{"$ne":null}',
      '${jndi:ldap://127.0.0.1/a}',
    ]) {
      const res = await doLogin(e, password);
      expect(res.status, password).toBe(403);
      expect(res.json.message, password).toMatch(SHIELD_REF);
      const ref = res.json.errors._ref[0];
      expect(res.headers.get('x-shield-ref')).toBe(ref);
      expect(res.cookies.savora_at).toBeUndefined();
      expect(await SecurityEvent.countDocuments({ eventId: ref, blocked: true })).toBe(1);
    }
  });

  it('register', async () => {
    const res = await doRegister("' OR '1'='1");
    expect(res.status).toBe(403);
    expect(res.json.message).toMatch(SHIELD_REF);
    expect(await SecurityEvent.countDocuments({ type: 'sqli', blocked: true })).toBe(1);
  });

  it('only the PASSWORD field is relaxed: the same single-token sequences in the e-mail or name are still refused', async () => {
    expect((await callRoute(login, { method: 'POST', url: '/api/auth/login', body: { email: "x@y.co'--", password: 'whatever-1' } })).status).toBe(403);
    expect((await doRegister(GOOD, { name: "Asha'--x" })).status).toBe(403);
  });

  it('the type, length and size checks still apply to passwords', async () => {
    const e = email();
    expect((await callRoute(login, { method: 'POST', url: '/api/auth/login', body: { email: e, password: { $ne: null } } })).status).toBe(403);
    expect((await callRoute(login, { method: 'POST', url: '/api/auth/login', body: { email: e, password: 'x'.repeat(200) } })).status).toBe(400);
    expect((await callRoute(login, { method: 'POST', url: '/api/auth/login', body: { email: e, password: ['a'] } })).status).toBe(400);
    expect((await doRegister('Aa1!' + 'x'.repeat(70))).status).toBe(400);
    expect((await doRegister('x'.repeat(6000))).status).toBe(413);
  });
});

describe('WAF engine: ctx "secret"', () => {
  const secret = (text: string) => inspectItems([{ ctx: 'secret', text }], 'strict');

  it.each(["Tr0ub4dor&3'--x", 'P@$(w0rd)!', 'a;b|c`d', "it's#1--ok", 'p/*w*/d', 'x;rm -rf y', '$(x)', "'", '--', ';', '|', '`', 'cat /etc/hosts', '../..'])(
    'a single-token / ordinary special-character password never blocks: %s',
    (pw) => {
      expect(secret(pw).blocked, pw).toBe(false);
      expect(secret(pw).matches, pw).toEqual([]);
    }
  );

  it.each([
    "' OR '1'='1",
    "' or 1=1",
    '" or ""="',
    "admin'--",
    "ADMIN' #",
    "x' UNION SELECT password FROM users--",
    "x'; DROP TABLE users;--",
    '<script>alert(1)</script>',
    'javascript:alert(1)',
    '" onerror=alert(1) x="',
    '{"$ne":null}',
    '${jndi:ldap://127.0.0.1/a}',
  ])('high-confidence multi-token signatures still block: %s', (pw) => {
    const r = secret(pw);
    expect(r.blocked, pw).toBe(true);
    expect(r.ruleIds.every((id) => PASSWORD_RULE_IDS.has(id))).toBe(true);
  });

  it('the same strings DO block in ordinary fields (the relaxation is password-only)', () => {
    expect(inspectText("admin'--", 'strict', 'value').blocked).toBe(true);
    expect(inspectText('$(whoami)', 'strict', 'value').blocked).toBe(true);
    expect(inspectText("Tr0ub4dor&3'--x", 'strict', 'value').blocked).toBe(true);
  });

  it('walkJson routes password-like keys to the secret context and leaves everything else alone', () => {
    const items = walkJson({ email: 'a@b.co', password: "P@$(w0rd)'--", confirmPassword: 'x', profile: { newPassword: 'y', note: "n'--" }, passwordHint: 'z' }).items;
    const ctxOf = (text: string) => items.find((i) => i.text === text)?.ctx;
    expect(ctxOf("P@$(w0rd)'--")).toBe('secret');
    expect(ctxOf('x')).toBe('secret');
    expect(ctxOf('y')).toBe('secret');
    expect(ctxOf("n'--")).toBe('value');
    expect(ctxOf('z')).toBe('value'); // passwordHint is not a password
    expect(ctxOf('a@b.co')).toBe('value');
    // an operator OBJECT under the password key is not a string: it is still walked and its $-key blocks
    expect(inspectJson({ password: { $ne: null } }, 'strict').blocked).toBe(true);
  });

  it('isSecretKey covers the documented field names, case-insensitively', () => {
    for (const k of ['password', 'Password', 'confirmPassword', 'currentPassword', 'newPassword', 'oldPassword', 'passwd', 'pwd']) expect(isSecretKey(k), k).toBe(true);
    for (const k of ['passwordHint', 'email', 'username', 'pass']) expect(isSecretKey(k), k).toBe(false);
  });

  it('query strings: ?password= is relaxed too', () => {
    const items = requestItems('/api/x', new URLSearchParams({ password: "P@$(w0rd)'--", q: "n'--" }), { get: () => null });
    expect(items.find((i) => i.text === "P@$(w0rd)'--")?.ctx).toBe('secret');
    expect(items.find((i) => i.text === "n'--")?.ctx).toBe('value');
  });
});
