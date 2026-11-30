import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { adminCredsFrom, loadProjectEnv, parseEnv, readNextVersion, simSettings } from '../../../security/attack-simulator/env';
import { b64urlDecode, decodeClaims, forgeAlgNone, forgedClaims, signHs256, tamperPayload } from '../../../security/attack-simulator/jwt';
import { generatePassword, isPolicySafe, randomId, syntheticEmail, syntheticName } from '../../../security/attack-simulator/secrets';
import { gradeFor, mergeByAttack, summarise, exitCodeFor } from '../../../security/attack-simulator/score';
import { addAccount, cooldownRemainingSec, emptyState, readState, removeAccount, writeState } from '../../../security/attack-simulator/state';
import { isSyntheticEmail } from '../../../security/attack-simulator/guard';
import { attackTitle, BANNER_SOURCE, modeForVerdict, resultTitle } from '../../../security/attack-simulator/visual/banner';
import type { AttackResult, Verdict } from '../../../security/attack-simulator/types';

const tmp: string[] = [];
afterAll(() => {
  for (const d of tmp) rmSync(d, { recursive: true, force: true });
});
const tmpdirOf = () => {
  const d = mkdtempSync(join(tmpdir(), 'savora-sim-'));
  tmp.push(d);
  return d;
};

describe('.env parsing', () => {
  it('parses plain, quoted, export and commented lines', () => {
    const env = parseEnv(['# comment', 'A=1', 'B="two words"', "C='single'", 'export D=4', 'E=5 # trailing', '', 'F=', 'bad line', 'G="a\\nb"', 'H=x=y'].join('\r\n'));
    expect(env).toMatchObject({ A: '1', B: 'two words', C: 'single', D: '4', E: '5', F: '', G: 'a\nb', H: 'x=y' });
    expect(env['bad line']).toBeUndefined();
  });
  it('handles a BOM', () => {
    expect(parseEnv('\ufeffKEY=v').KEY).toBe('v');
  });
  it('loads .env.local before .env (first definition wins) and tolerates missing files', () => {
    const dir = tmpdirOf();
    expect(loadProjectEnv(dir)).toEqual({});
    writeFileSync(join(dir, '.env'), 'A=fromEnv\nB=onlyEnv');
    writeFileSync(join(dir, '.env.local'), 'A=fromLocal');
    expect(loadProjectEnv(dir)).toEqual({ A: 'fromLocal', B: 'onlyEnv' });
  });
  it('admin credentials are optional and need both values', () => {
    expect(adminCredsFrom({ SEED_ADMIN_EMAIL: 'a@x.com', SEED_ADMIN_PASSWORD: 'pw' })).toEqual({ email: 'a@x.com', password: 'pw' });
    expect(adminCredsFrom({ SEED_ADMIN_EMAIL: 'a@x.com' })).toBeNull();
    expect(adminCredsFrom({})).toBeNull();
  });
  it('simSettings reads the three ATTACK_SIM_ variables from the project env', () => {
    const s = simSettings({ ATTACK_SIM_ALLOWED_HOSTS: 'savora.vercel.app' });
    expect(s.ATTACK_SIM_ALLOWED_HOSTS).toBeDefined();
  });
  it('reads the installed next version from node_modules', () => {
    expect(readNextVersion(process.cwd())).toMatch(/^\d+\.\d+\.\d+/);
    expect(readNextVersion(tmpdirOf())).toBeNull();
  });
});

describe('synthetic identity generation', () => {
  it('emails always satisfy the synthetic guard', () => {
    for (const role of ['victim', 'bystander', 'enum-probe', 'sess-probe', 'vis-bystander', 'Weird Role!!', 'inj-probe']) {
      for (let i = 0; i < 20; i++) expect(isSyntheticEmail(syntheticEmail(role)), role).toBe(true);
    }
  });
  it('emails are random per call', () => {
    expect(new Set(Array.from({ length: 50 }, () => syntheticEmail('victim'))).size).toBe(50);
  });
  it('generated passwords satisfy the password policy of the app (and the personal-substring rule)', () => {
    for (let i = 0; i < 300; i++) {
      const email = syntheticEmail('victim');
      const local = email.split('@')[0];
      const pw = generatePassword([local]);
      expect(isPolicySafe(pw, [local]), pw).toBe(true);
      expect(pw.startsWith('Zq')).toBe(true);
      expect(pw.endsWith('!9')).toBe(true);
      expect(Buffer.byteLength(pw)).toBe(18);
    }
  });
  it('the policy checker rejects what the app rejects', () => {
    expect(isPolicySafe('short1A!')).toBe(false);
    expect(isPolicySafe('alllowercaseletters')).toBe(false);
    expect(isPolicySafe('Abcdefghij1!')).toBe(false); // ascending run
    expect(isPolicySafe('Aaaaabcdef!1')).toBe(false); // repeated characters
    expect(isPolicySafe('Qwerty!Zxcv9x')).toBe(false); // keyboard walk
    expect(isPolicySafe('Xk9!victimZz', ['victim'])).toBe(false);
    expect(isPolicySafe('Xk9!Tr7#Lm2$')).toBe(true);
  });
  it('names are plain letters (valid for any allow-list)', () => {
    expect(syntheticName('vis-bystander')).toMatch(/^[A-Za-z ]{2,50}$/);
    expect(syntheticName('victim')).toBe('Savora Sim Victim');
  });
  it('randomId honours length and alphabet', () => {
    expect(randomId(12)).toMatch(/^[a-z0-9]{12}$/);
    expect(randomId(6, 'ab')).toMatch(/^[ab]{6}$/);
  });
});

describe('JWT forging helpers', () => {
  const claims = forgedClaims('64b000000000000000000001');
  it('alg:none has an unsigned third segment and a none header', () => {
    const t = forgeAlgNone(claims);
    const [h, p, s] = t.split('.');
    expect(JSON.parse(b64urlDecode(h).toString()).alg).toBe('none');
    expect(JSON.parse(b64urlDecode(p).toString()).role).toBe('admin');
    expect(s).toBe('');
    expect(JSON.parse(b64urlDecode(forgeAlgNone(claims, 'nOnE').split('.')[0]).toString()).alg).toBe('nOnE');
  });
  it('signHs256 produces a signature a verifier would accept for that secret only', () => {
    const t = signHs256(claims, 'secret');
    const [h, p, s] = t.split('.');
    const expected = createHmac('sha256', 'secret').update(`${h}.${p}`).digest('base64url');
    expect(s).toBe(expected);
    expect(createHmac('sha256', 'other').update(`${h}.${p}`).digest('base64url')).not.toBe(s);
  });
  it('tamperPayload changes the claims but keeps the ORIGINAL signature', () => {
    const real = signHs256(forgedClaims('x', { role: 'user' }), 'real-secret');
    const tampered = tamperPayload(real, { role: 'admin' });
    expect(tampered).not.toBeNull();
    expect(decodeClaims(tampered!)?.role).toBe('admin');
    expect(tampered!.split('.')[2]).toBe(real.split('.')[2]);
    expect(tampered!.split('.')[1]).not.toBe(real.split('.')[1]);
  });
  it('tamperPayload / decodeClaims refuse junk', () => {
    expect(tamperPayload('not.a.jwt.at.all', {})).toBeNull();
    expect(tamperPayload('a.b', {})).toBeNull();
    expect(decodeClaims('only-one-part')).toBeNull();
    expect(decodeClaims('a.!!!.c')).toBeNull();
  });
  it('forged claims carry a future expiry by default and accept overrides', () => {
    expect(forgedClaims('s').exp!).toBeGreaterThan(Date.now() / 1000);
    expect(forgedClaims('s', { exp: 1 }).exp).toBe(1);
  });
});

describe('state file and shield cool-down', () => {
  it('round-trips accounts and the last run', () => {
    const file = join(tmpdirOf(), 'nested', '.sim-state.json');
    const s = addAccount(emptyState(), { email: 'a-abcdefgh@savora.test', password: 'p', name: 'n', role: 'victim', runId: 'r', createdAt: 'now' });
    writeState(file, { ...s, lastRun: { endedAt: new Date().toISOString(), mode: 'api', target: 'http://localhost:3000', heavy: true } });
    const back = readState(file);
    expect(back.accounts).toHaveLength(1);
    expect(back.lastRun?.heavy).toBe(true);
    expect(removeAccount(back, 'a-abcdefgh@savora.test').accounts).toHaveLength(0);
  });
  it('a missing or corrupt file is an empty state', () => {
    const dir = tmpdirOf();
    expect(readState(join(dir, 'nope.json'))).toEqual(emptyState());
    writeFileSync(join(dir, 'bad.json'), '{not json');
    expect(readState(join(dir, 'bad.json'))).toEqual(emptyState());
    writeFileSync(join(dir, 'weird.json'), JSON.stringify({ accounts: [1, 'x', null, { email: 'e', password: 'p' }] }));
    expect(readState(join(dir, 'weird.json')).accounts).toHaveLength(1);
  });
  it('adding the same account twice keeps one entry', () => {
    const acc = { email: 'a-abcdefgh@savora.test', password: 'p', name: 'n', role: 'victim', runId: 'r', createdAt: 'now' };
    expect(addAccount(addAccount(emptyState(), acc), acc).accounts).toHaveLength(1);
  });
  it('cool-down: only after a HEAVY run against the SAME target, for at most 5 minutes', () => {
    const now = Date.parse('2026-11-30T10:10:00Z');
    const state = (endedAt: string, heavy = true, target = 'http://localhost:3000') => ({ accounts: [], lastRun: { endedAt, mode: 'api', target, heavy } });
    expect(cooldownRemainingSec(state('2026-11-30T10:08:00Z'), now, 'http://localhost:3000', 300)).toBe(180);
    expect(cooldownRemainingSec(state('2026-11-30T10:04:00Z'), now, 'http://localhost:3000', 300)).toBe(0);
    expect(cooldownRemainingSec(state('2026-11-30T10:09:59Z'), now, 'http://localhost:3000', 300)).toBe(299);
    expect(cooldownRemainingSec(state('2026-11-30T10:08:00Z', false), now, 'http://localhost:3000', 300)).toBe(0);
    expect(cooldownRemainingSec(state('2026-11-30T10:08:00Z'), now, 'http://127.0.0.1:3000', 300)).toBe(0);
    expect(cooldownRemainingSec(emptyState(), now, 'http://localhost:3000', 300)).toBe(0);
    expect(cooldownRemainingSec(state('garbage'), now, 'http://localhost:3000', 300)).toBe(0);
    expect(cooldownRemainingSec(state('2026-11-30T11:00:00Z'), now, 'http://localhost:3000', 300)).toBe(300); // clock skew is capped
  });
});

describe('score, grade, merge', () => {
  const r = (id: string, verdict: Verdict, severity: AttackResult['severity'] = 'high', mode: AttackResult['mode'] = 'api'): AttackResult => ({
    id,
    name: id,
    suite: 'injection',
    owasp: 'A03',
    severity,
    mode,
    verdict,
    layer: 'l',
    payload: 'p',
    expected: 'e',
    actual: 'a',
    notes: [],
    evidence: {},
    durationMs: 1,
  });

  it('weights by severity: BLOCKED 1.0, MITIGATED 0.6, VULNERABLE 0, excluded for INCONCLUSIVE/SKIPPED', () => {
    const s = summarise([r('a', 'BLOCKED', 'critical'), r('b', 'MITIGATED', 'critical'), r('c', 'SKIPPED'), r('d', 'INCONCLUSIVE')]);
    expect(s.score).toBe(80); // (3*1 + 3*0.6) / 6
    expect(s.skipped).toBe(1);
    expect(s.inconclusive).toBe(1);
  });
  it('a vulnerable attack costs its weight and caps the grade', () => {
    const all = Array.from({ length: 30 }, (_, i) => r(`ok-${i}`, 'BLOCKED', 'medium'));
    const s = summarise([...all, r('bad', 'VULNERABLE', 'medium')]);
    expect(s.vulnerable).toBe(1);
    expect(s.score).toBeGreaterThan(95);
    expect(['A+', 'A', 'A-']).not.toContain(s.grade);
    expect(s.grade).toBe('B');
    expect(exitCodeFor(s)).toBe(1);
  });
  it('three or more vulnerable findings cap the grade at C', () => {
    const all = Array.from({ length: 40 }, (_, i) => r(`ok-${i}`, 'BLOCKED', 'medium'));
    const s = summarise([...all, r('b1', 'VULNERABLE'), r('b2', 'VULNERABLE'), r('b3', 'VULNERABLE')]);
    expect(['C', 'C-', 'D', 'F']).toContain(s.grade);
  });
  it('perfect run is A+ with exit code 0; nothing judged is N/A', () => {
    const s = summarise([r('a', 'BLOCKED'), r('b', 'BLOCKED')]);
    expect(s.score).toBe(100);
    expect(s.grade).toBe('A+');
    expect(exitCodeFor(s)).toBe(0);
    expect(summarise([r('a', 'SKIPPED')]).grade).toBe('N/A');
    expect(summarise([]).score).toBe(0);
  });
  it('grade boundaries', () => {
    expect(gradeFor(97, 5, 0)).toBe('A+');
    expect(gradeFor(93, 5, 0)).toBe('A');
    expect(gradeFor(85, 5, 0)).toBe('B');
    expect(gradeFor(75, 5, 0)).toBe('C');
    expect(gradeFor(61, 5, 0)).toBe('D');
    expect(gradeFor(10, 5, 0)).toBe('F');
  });
  it('an attack run in both modes counts once; worst verdict wins; SKIPPED never hides a result', () => {
    const merged = mergeByAttack([r('AT-X-01', 'BLOCKED', 'high', 'api'), r('AT-X-01', 'MITIGATED', 'high', 'visual'), r('AT-X-02', 'SKIPPED', 'high', 'api'), r('AT-X-02', 'BLOCKED', 'high', 'visual')]);
    expect(merged).toHaveLength(2);
    expect(merged[0].verdict).toBe('MITIGATED');
    expect(merged[0].also).toHaveLength(1);
    expect(merged[1].verdict).toBe('BLOCKED');
    const s = summarise([r('AT-X-01', 'BLOCKED', 'high', 'api'), r('AT-X-01', 'VULNERABLE', 'high', 'visual')]);
    expect(s.total).toBe(1);
    expect(s.scenarios).toBe(2);
    expect(s.vulnerable).toBe(1);
  });
});

describe('visual banner text (pure parts)', () => {
  it('formats the attack and result titles as in the brief', () => {
    expect(attackTitle(3, 12, 'NoSQL operator injection', 'A03')).toBe('ATTACK 3/12  ·  NoSQL operator injection  ·  OWASP A03');
    expect(resultTitle('BLOCKED', 'EVT-8F3K2A9Q')).toContain('BLOCKED (EVT-8F3K2A9Q)');
    expect(resultTitle('BLOCKED')).not.toContain('(');
    expect(resultTitle('VULNERABLE')).toContain('VULNERABLE');
    expect(resultTitle('MITIGATED')).toContain('MITIGATED');
  });
  it('maps verdicts to banner colours', () => {
    expect(modeForVerdict('BLOCKED')).toBe('blocked');
    expect(modeForVerdict('MITIGATED')).toBe('mitigated');
    expect(modeForVerdict('VULNERABLE')).toBe('vulnerable');
    expect(modeForVerdict('INCONCLUSIVE')).toBe('inconclusive');
  });
  it('the in-page script is a plain string (immune to tsx helper injection), uses CSSOM, and never bypasses CSP', () => {
    expect(typeof BANNER_SOURCE).toBe('string');
    expect(BANNER_SOURCE).not.toContain('__name');
    expect(BANNER_SOURCE).toContain('attachShadow');
    expect(BANNER_SOURCE).toContain('style.cssText');
    expect(BANNER_SOURCE).not.toMatch(/setAttribute\(\s*['"]style/);
    expect(BANNER_SOURCE).not.toMatch(/createElement\(\s*['"]style/);
    expect(BANNER_SOURCE).not.toContain('bypassCSP');
    expect(() => new Function(BANNER_SOURCE)).not.toThrow(); // valid JavaScript
  });
});
