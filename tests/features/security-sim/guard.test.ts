import { describe, expect, it } from 'vitest';
import {
  CONFIRM_PHRASE,
  assertAttackEmailIsInert,
  assertSyntheticEmail,
  buildAllowlist,
  checkTarget,
  isAdminEvidenceEmail,
  isHostAllowed,
  isLoopbackAddress,
  isSyntheticEmail,
  isUrlAllowed,
  normaliseHostname,
  parseAllowedHosts,
  verifyResolution,
  GuardError,
} from '../../../security/attack-simulator/guard';

const NO_ENV = {};

describe('target guard: accepted targets', () => {
  it.each(['http://localhost:3000', 'http://127.0.0.1:3000', 'http://[::1]:3000', 'http://localhost', 'https://localhost:3443', 'http://LOCALHOST:3000', 'http://localhost.:3000'])('accepts %s', (target) => {
    const r = checkTarget(target, NO_ENV);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.loopback).toBe(true);
      expect(r.origin).toMatch(/^https?:\/\//);
    }
  });

  it('returns the origin only (path, query and hash are dropped)', () => {
    const r = checkTarget('http://localhost:3000/login?next=/x#frag', NO_ENV);
    expect(r.ok && r.origin).toBe('http://localhost:3000');
  });

  it('normalises IPv6 brackets before comparing', () => {
    expect(normaliseHostname(new URL('http://[::1]:3000').hostname)).toBe('::1');
    expect(isHostAllowed('[::1]', buildAllowlist(NO_ENV))).toBe(true);
  });
});

describe('target guard: refused targets', () => {
  it.each([
    ['localhost.evil.com', 'http://localhost.evil.com'],
    ['127.0.0.1.nip.io', 'http://127.0.0.1.nip.io:3000'],
    ['localhost@evil.com (credentials)', 'http://localhost@evil.com'],
    ['user:pass@localhost (credentials)', 'http://user:pass@localhost:3000'],
    ['file scheme', 'file:///etc/passwd'],
    ['ftp scheme', 'ftp://localhost/'],
    ['javascript scheme', 'javascript:alert(1)'],
    ['ws scheme', 'ws://localhost:3000'],
    ['public site', 'https://savora.vercel.app'],
    ['evil.example', 'https://evil.example'],
    ['0.0.0.0', 'http://0.0.0.0:3000'],
    ['private LAN address', 'http://192.168.1.10:3000'],
    ['garbage', 'not a url'],
    ['empty', ''],
  ])('refuses %s', (_name, target) => {
    expect(checkTarget(target, NO_ENV).ok).toBe(false);
  });

  it('gives a reason that names the problem', () => {
    const r = checkTarget('https://evil.example', NO_ENV);
    expect(!r.ok && r.reason).toMatch(/allow-list/);
    const c = checkTarget('http://u:p@localhost', NO_ENV);
    expect(!c.ok && c.reason).toMatch(/credentials/);
  });
});

describe('target guard: ATTACK_SIM_ALLOWED_HOSTS and remote confirmation', () => {
  it('a listed remote host still needs the explicit ownership confirmation', () => {
    const env = { ATTACK_SIM_ALLOWED_HOSTS: 'savora.vercel.app' };
    const r = checkTarget('https://savora.vercel.app', env);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toContain(CONFIRM_PHRASE);
  });

  it('a wrong confirmation phrase is not enough', () => {
    const env = { ATTACK_SIM_ALLOWED_HOSTS: 'savora.vercel.app', ATTACK_SIM_CONFIRM_REMOTE: 'yes' };
    expect(checkTarget('https://savora.vercel.app', env).ok).toBe(false);
  });

  it('accepts a listed host with the exact confirmation phrase', () => {
    const env = { ATTACK_SIM_ALLOWED_HOSTS: 'savora.vercel.app', ATTACK_SIM_CONFIRM_REMOTE: CONFIRM_PHRASE };
    const r = checkTarget('https://savora.vercel.app', env);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.loopback).toBe(false);
  });

  it('matches the host EXACTLY: a sub-domain or look-alike of a listed host is refused', () => {
    const env = { ATTACK_SIM_ALLOWED_HOSTS: 'savora.vercel.app', ATTACK_SIM_CONFIRM_REMOTE: CONFIRM_PHRASE };
    expect(checkTarget('https://evil.savora.vercel.app', env).ok).toBe(false);
    expect(checkTarget('https://savora.vercel.app.evil.com', env).ok).toBe(false);
    expect(checkTarget('https://savora-vercel.app', env).ok).toBe(false);
  });

  it('parses the list: trims, lower-cases, strips ports/schemes, ignores wildcards and paths', () => {
    expect(parseAllowedHosts(' Savora.Vercel.app , demo.local:8080, https://x.example/path, *.evil.com, a b, ::1 ')).toEqual(['savora.vercel.app', 'demo.local', '::1']);
    expect(parseAllowedHosts(undefined)).toEqual([]);
    expect(parseAllowedHosts('')).toEqual([]);
  });

  it('loopback hosts never need the confirmation', () => {
    expect(checkTarget('http://localhost:3000', { ATTACK_SIM_ALLOWED_HOSTS: 'savora.vercel.app' }).ok).toBe(true);
  });
});

describe('redirect / navigation pinning (isUrlAllowed)', () => {
  const allow = buildAllowlist({ ATTACK_SIM_ALLOWED_HOSTS: 'savora.vercel.app' });
  it.each([
    ['http://localhost:3000/login', true],
    ['http://127.0.0.1:3000/', true],
    ['https://savora.vercel.app/x', true],
    ['https://evil.example/', false],
    ['http://localhost.evil.com/', false],
    ['http://user@localhost/', false],
    ['javascript:alert(1)', false],
    ['data:text/html,x', false],
    ['not a url', false],
  ])('%s -> %s', (url, expected) => {
    expect(isUrlAllowed(url, allow)).toBe(expected);
  });
});

describe('DNS rebinding check', () => {
  const localhost = { hostname: 'localhost', loopback: true };

  it('accepts a loopback name that resolves to loopback addresses only', async () => {
    const r = await verifyResolution(localhost, async () => [
      { address: '::1', family: 6 },
      { address: '127.0.0.1', family: 4 },
    ]);
    expect(r.ok).toBe(true);
  });

  it('refuses a loopback name that resolves to somebody else', async () => {
    const r = await verifyResolution(localhost, async () => [{ address: '203.0.113.9', family: 4 }]);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toMatch(/rebinding/i);
  });

  it('refuses when only one of several addresses is not loopback', async () => {
    const r = await verifyResolution(localhost, async () => [
      { address: '127.0.0.1', family: 4 },
      { address: '10.0.0.5', family: 4 },
    ]);
    expect(r.ok).toBe(false);
  });

  it('refuses a name that does not resolve', async () => {
    const r = await verifyResolution(localhost, async () => {
      throw new Error('ENOTFOUND');
    });
    expect(r.ok).toBe(false);
  });

  it('needs no lookup for IP literals', async () => {
    let called = false;
    const r = await verifyResolution({ hostname: '127.0.0.1', loopback: true }, async () => {
      called = true;
      return [];
    });
    expect(r.ok).toBe(true);
    expect(called).toBe(false);
  });

  it('does not require loopback addresses for an allow-listed remote host (it is pinned instead)', async () => {
    const r = await verifyResolution({ hostname: 'savora.vercel.app', loopback: false }, async () => [{ address: '76.76.21.21', family: 4 }]);
    expect(r.ok && r.addresses[0].address).toBe('76.76.21.21');
  });

  it.each([
    ['127.0.0.1', true],
    ['127.255.0.3', true],
    ['::1', true],
    ['::ffff:127.0.0.1', true],
    ['10.0.0.1', false],
    ['192.168.0.1', false],
    ['203.0.113.1', false],
    ['::2', false],
  ])('isLoopbackAddress(%s) = %s', (addr, expected) => {
    expect(isLoopbackAddress(addr)).toBe(expected);
  });
});

describe('synthetic identities (@savora.test only)', () => {
  it.each(['victim-abc12345@savora.test', 'enum-probe-9z8y7x6w@savora.test', 'vis-bystander-a1b2c3d4@savora.test', 'stuff-zzzzzzzz@savora.test'])('accepts %s', (e) => {
    expect(isSyntheticEmail(e)).toBe(true);
    expect(() => assertSyntheticEmail(e)).not.toThrow();
  });

  it.each([
    'admin@savora.test',
    'victim-abc12345@savora.com',
    'victim-abc12345@evil.test',
    'victim-abc12345@savora.test.evil.com',
    'victim@gmail.com',
    'demo@test.savora',
    "victim-abc12345@savora.test'--",
    'VICTIM-ABC12345@SAVORA.TEST ',
    '',
  ])('refuses %j', (e) => {
    expect(isSyntheticEmail(e)).toBe(false);
    expect(() => assertSyntheticEmail(e)).toThrow(GuardError);
  });

  it('refuses non-string values', () => {
    expect(isSyntheticEmail(undefined)).toBe(false);
    expect(isSyntheticEmail({ $ne: null })).toBe(false);
    expect(isSyntheticEmail(42)).toBe(false);
  });

  it('attack payloads: operator objects and inert strings pass, real-looking addresses never do', () => {
    expect(() => assertAttackEmailIsInert({ $ne: null })).not.toThrow();
    expect(() => assertAttackEmailIsInert("' OR '1'='1' --")).not.toThrow();
    expect(() => assertAttackEmailIsInert('{"$ne":null}')).not.toThrow();
    expect(() => assertAttackEmailIsInert(undefined)).not.toThrow();
    expect(() => assertAttackEmailIsInert('victim-abc12345@savora.test')).not.toThrow();
    expect(() => assertAttackEmailIsInert('someone@example.com')).toThrow(GuardError);
    expect(() => assertAttackEmailIsInert('admin@savora.com')).toThrow(GuardError);
  });

  it('the admin evidence login is a separate, explicit path', () => {
    expect(isAdminEvidenceEmail('Admin@Savora.Com', 'admin@savora.com')).toBe(true);
    expect(isAdminEvidenceEmail('other@savora.com', 'admin@savora.com')).toBe(false);
    expect(isAdminEvidenceEmail('admin@savora.com', undefined)).toBe(false);
  });
});
