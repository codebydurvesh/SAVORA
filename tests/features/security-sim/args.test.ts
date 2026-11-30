import { describe, expect, it } from 'vitest';
import { DEFAULT_ARGS, isSelected, parseArgs, USAGE } from '../../../security/attack-simulator/args';

function ok(argv: string[]) {
  const r = parseArgs(argv);
  if (!r.ok) throw new Error(`expected ok, got: ${r.error}`);
  return r.args;
}

describe('argument parsing', () => {
  it('defaults to all (visual then API) with every safety option off', () => {
    const a = ok([]);
    expect(a).toEqual(DEFAULT_ARGS);
    expect(a.mode).toBe('all');
    expect(a.yes).toBe(false);
    expect(a.noWait).toBe(false);
  });

  it('accepts --mode=x and --mode x', () => {
    expect(ok(['--mode=api']).mode).toBe('api');
    expect(ok(['--mode', 'visual']).mode).toBe('visual');
    expect(ok(['--mode=ALL']).mode).toBe('all');
  });

  it('accepts a bare positional mode (npm run attack:sim -- api)', () => {
    expect(ok(['api']).mode).toBe('api');
    expect(ok(['visual', '--yes']).mode).toBe('visual');
  });

  it('ignores a literal -- passed through by npm', () => {
    expect(ok(['--', '--mode=api']).mode).toBe('api');
  });

  it('parses --target in both forms', () => {
    expect(ok(['--target=http://127.0.0.1:3999']).target).toBe('http://127.0.0.1:3999');
    expect(ok(['--target', 'http://localhost:3001']).target).toBe('http://localhost:3001');
  });

  it('parses boolean flags and short aliases', () => {
    const a = ok(['--yes', '--no-wait', '--verbose', '--headless', '--no-open', '--cleanup', '--no-admin', '--fast', '--layers']);
    expect(a).toMatchObject({ yes: true, noWait: true, verbose: true, headless: true, noOpen: true, cleanup: true, noAdmin: true, fast: true, layers: true });
    expect(ok(['-y', '-v']).yes).toBe(true);
    expect(ok(['-h']).help).toBe(true);
    expect(ok(['--help']).help).toBe(true);
  });

  it('parses --only / --skip lists (lower-cased, trimmed)', () => {
    expect(ok(['--only=Injection, XSS ,AT-ACL-04']).only).toEqual(['injection', 'xss', 'at-acl-04']);
    expect(ok(['--only', 'inj-01']).only).toEqual(['inj-01']);
    expect(ok(['--skip=llm']).skip).toEqual(['llm']);
  });

  it('parses numeric and path options', () => {
    expect(ok(['--slowmo=250']).slowMo).toBe(250);
    expect(ok(['--out=reports-x']).outDir).toBe('reports-x');
  });

  it('rejects typos instead of silently running something else', () => {
    expect(parseArgs(['--mod=api']).ok).toBe(false);
    expect(parseArgs(['--target']).ok).toBe(false);
    expect(parseArgs(['--target=']).ok).toBe(false);
    expect(parseArgs(['--mode=everything']).ok).toBe(false);
    expect(parseArgs(['--yes=1']).ok).toBe(false);
    expect(parseArgs(['--slowmo=abc']).ok).toBe(false);
    expect(parseArgs(['--slowmo=99999']).ok).toBe(false);
    expect(parseArgs(['banana']).ok).toBe(false);
    expect(parseArgs(['--only']).ok).toBe(false);
  });

  it('reports a helpful error text', () => {
    const r = parseArgs(['--bogus']);
    expect(!r.ok && r.error).toMatch(/Unknown flag "--bogus"/);
  });

  it('usage mentions every important flag', () => {
    for (const flag of ['--mode', '--target', '--yes', '--only', '--verbose', '--headless', '--cleanup', '--no-wait']) expect(USAGE).toContain(flag);
  });
});

describe('--only / --skip selection', () => {
  const sel = (only: string[], skip: string[], id: string, suite: string) => isSelected({ only, skip }, id, suite);

  it('selects everything when --only is empty', () => {
    expect(sel([], [], 'AT-INJ-01', 'injection')).toBe(true);
  });
  it('matches by suite', () => {
    expect(sel(['injection'], [], 'AT-INJ-05', 'injection')).toBe(true);
    expect(sel(['injection'], [], 'AT-XSS-01', 'xss')).toBe(false);
  });
  it('matches by full or short attack id, case-insensitively', () => {
    expect(sel(['at-inj-01'], [], 'AT-INJ-01', 'injection')).toBe(true);
    expect(sel(['inj-01'], [], 'AT-INJ-01', 'injection')).toBe(true);
    expect(sel(['inj-01'], [], 'AT-INJ-02', 'injection')).toBe(false);
  });
  it('--skip removes attacks even when --only selects them', () => {
    expect(sel(['injection'], ['inj-04'], 'AT-INJ-04', 'injection')).toBe(false);
    expect(sel([], ['llm'], 'AT-LLM-01', 'llm')).toBe(false);
    expect(sel([], ['llm'], 'AT-INJ-01', 'injection')).toBe(true);
  });
});
