import type { Mode } from './types';

export interface CliArgs {
  mode: Mode;
  /** Raw `--target` value (default applied by the caller from env or http://localhost:3000). */
  target: string | null;
  yes: boolean;
  noWait: boolean;
  verbose: boolean;
  /** Suite ids and/or attack ids (lower-cased), empty = everything. */
  only: string[];
  skip: string[];
  headless: boolean;
  noOpen: boolean;
  cleanup: boolean;
  noAdmin: boolean;
  /** Test/debug: shrink pacing and the refresh-grace wait. Never needed for a normal run. */
  fast: boolean;
  /** The target dev server runs with SHIELD_MODE=monitor: validation layers are expected to do the stopping. */
  layers: boolean;
  slowMo: number | null;
  outDir: string | null;
  help: boolean;
}

export type ParseResult = { ok: true; args: CliArgs } | { ok: false; error: string };

export const DEFAULT_ARGS: CliArgs = {
  mode: 'all',
  target: null,
  yes: false,
  noWait: false,
  verbose: false,
  only: [],
  skip: [],
  headless: false,
  noOpen: false,
  cleanup: false,
  noAdmin: false,
  fast: false,
  layers: false,
  slowMo: null,
  outDir: null,
  help: false,
};

const MODES: readonly string[] = ['api', 'visual', 'all'];

const BOOLEAN_FLAGS: Record<string, keyof CliArgs> = {
  '--yes': 'yes',
  '-y': 'yes',
  '--no-wait': 'noWait',
  '--verbose': 'verbose',
  '-v': 'verbose',
  '--headless': 'headless',
  '--no-open': 'noOpen',
  '--cleanup': 'cleanup',
  '--no-admin': 'noAdmin',
  '--fast': 'fast',
  '--layers': 'layers',
  '--help': 'help',
  '-h': 'help',
};

const VALUE_FLAGS = ['--mode', '--target', '--only', '--skip', '--slowmo', '--out'];

function splitList(value: string): string[] {
  return value
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Parses process.argv.slice(2). Accepts `--mode=x` and `--mode x`, a bare `api|visual|all` positional,
 * and rejects unknown flags so a typo never silently runs a different attack than intended.
 */
export function parseArgs(argv: readonly string[]): ParseResult {
  const args: CliArgs = { ...DEFAULT_ARGS, only: [], skip: [] };

  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i];

    // npm passes a literal "--" through on some versions; ignore it.
    if (raw === '--') continue;

    let flag = raw;
    let inline: string | undefined;
    const eq = raw.startsWith('--') ? raw.indexOf('=') : -1;
    if (eq > 0) {
      flag = raw.slice(0, eq);
      inline = raw.slice(eq + 1);
    }

    if (!raw.startsWith('-')) {
      if (MODES.includes(raw.toLowerCase())) {
        args.mode = raw.toLowerCase() as Mode;
        continue;
      }
      return { ok: false, error: `Unexpected argument "${raw}". Use --help for usage.` };
    }

    if (flag in BOOLEAN_FLAGS) {
      if (inline !== undefined) return { ok: false, error: `Flag ${flag} does not take a value.` };
      (args as unknown as Record<string, boolean>)[BOOLEAN_FLAGS[flag] as string] = true;
      continue;
    }

    if (VALUE_FLAGS.includes(flag)) {
      let value = inline;
      if (value === undefined) {
        const next = argv[i + 1];
        if (next === undefined || next.startsWith('--')) return { ok: false, error: `Flag ${flag} needs a value.` };
        value = next;
        i++;
      }
      if (value === '') return { ok: false, error: `Flag ${flag} needs a non-empty value.` };
      switch (flag) {
        case '--mode': {
          const m = value.toLowerCase();
          if (!MODES.includes(m)) return { ok: false, error: `Invalid mode "${value}". Use api, visual or all.` };
          args.mode = m as Mode;
          break;
        }
        case '--target':
          args.target = value;
          break;
        case '--only':
          args.only = splitList(value);
          break;
        case '--skip':
          args.skip = splitList(value);
          break;
        case '--slowmo': {
          const n = Number(value);
          if (!Number.isFinite(n) || n < 0 || n > 5000) return { ok: false, error: `Invalid --slowmo "${value}" (0-5000 ms).` };
          args.slowMo = Math.round(n);
          break;
        }
        case '--out':
          args.outDir = value;
          break;
      }
      continue;
    }

    return { ok: false, error: `Unknown flag "${raw}". Use --help for usage.` };
  }

  return { ok: true, args };
}

/** True when `id`/`suite` is selected by `--only` / not removed by `--skip` (comparison is case-insensitive, `AT-` prefix optional). */
export function isSelected(args: Pick<CliArgs, 'only' | 'skip'>, id: string, suite: string): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/^at-/, '');
  const keys = [norm(id), suite.toLowerCase()];
  if (args.skip.some((s) => keys.includes(norm(s)))) return false;
  if (args.only.length === 0) return true;
  return args.only.some((s) => keys.includes(norm(s)));
}

export const USAGE = `SAVORA ethical attack simulator

Usage:
  npm run attack:sim [-- <options>]       visual then API mode (default)
  npm run attack:sim:api                  API mode only (no browser needed)
  npm run attack:sim:visual               visual mode only (headed browser)

Options:
  --mode=api|visual|all     what to run (also: --mode api, or a bare "api")
  --target=<url>            default http://localhost:3000 (env ATTACK_SIM_TARGET)
  --yes                     skip the 5 second consent countdown (loopback targets only)
  --no-wait                 do not wait for the shield cool-down from a previous run
  --only=<ids>              comma list of suites (injection, xss, access, session, auth, abuse, llm, collateral, passive)
                            or attack ids (AT-INJ-01 or INJ-01)
  --skip=<ids>              the same list syntax, removes attacks
  --verbose, -v             print every request and the evidence behind each verdict
  --headless                run the visual mode without a visible window (CI, debugging)
  --slowmo=<ms>             visual mode typing/click delay (default 120)
  --no-admin                do not use the seeded admin for read-only evidence lookups
  --no-open                 do not open the HTML report at the end
  --out=<dir>               report folder (default security/reports)
  --layers                  annotate the report: target runs with SHIELD_MODE=monitor
  --cleanup                 only delete leftover *@savora.test accounts from a crashed run, then exit
  --help, -h                this text

Safety: only localhost, 127.0.0.1, ::1 and hosts in ATTACK_SIM_ALLOWED_HOSTS are accepted, only
synthetic *@savora.test accounts are used, and the request count is hard-capped.
Exit code: 1 if any attack is VULNERABLE, 2 on usage or safety errors, 0 otherwise.
`;
