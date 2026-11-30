/**
 * SAVORA seed runner.
 *
 *   npm run seed            idempotent: creates whatever is missing
 *   npm run seed -- --force overwrite seeded content again (also resets the seed users' passwords)
 *
 * Loads .env.local, connects to MongoDB, then discovers every module in src/lib/seed/modules/*.ts and runs
 * them in ascending `order`. Each module exports `{ name, order, run(ctx) }` (default export or `seedModule`).
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// npm scripts always run from the repo root
const ROOT = resolve(process.cwd());

/** Node 20.11 has no process.loadEnvFile (added in 20.12), so fall back to a tiny .env parser. */
function loadEnvFile(file: string): boolean {
  if (!existsSync(file)) return false;
  const loader = (process as unknown as { loadEnvFile?: (p: string) => void }).loadEnvFile;
  if (typeof loader === 'function') {
    loader.call(process, file);
    return true;
  }
  for (const rawLine of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim().replace(/^export\s+/, '');
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
  return true;
}

interface DiscoveredModule {
  name: string;
  order: number;
  run: (ctx: unknown) => Promise<string>;
}

function isSeedModule(value: unknown): value is DiscoveredModule {
  const v = value as Partial<DiscoveredModule> | null;
  return !!v && typeof v.name === 'string' && typeof v.order === 'number' && typeof v.run === 'function';
}

async function main(): Promise<void> {
  const force = process.argv.includes('--force');

  const loaded = loadEnvFile(join(ROOT, '.env.local')) || loadEnvFile(join(ROOT, '.env'));
  if (!loaded) console.warn('! No .env.local found - relying on the existing environment');
  if (!process.env.MONGODB_URI) {
    console.error('MONGODB_URI is not set (put it in .env.local)');
    process.exit(1);
  }

  // Imported after the env is loaded.
  const { runSeedModules } = await import('../src/lib/seed/runner');
  const { default: mongoose } = await import('mongoose');

  const dir = join(ROOT, 'src', 'lib', 'seed', 'modules');
  const files = readdirSync(dir).filter((f) => /\.(ts|js|mjs)$/.test(f) && !f.endsWith('.d.ts') && !f.startsWith('_'));

  const modules: DiscoveredModule[] = [];
  for (const file of files) {
    const mod = (await import(pathToFileURL(join(dir, file)).href)) as Record<string, unknown>;
    const candidate = [mod.default, mod.seedModule, ...Object.values(mod)].find(isSeedModule);
    if (candidate) modules.push(candidate);
    else console.warn(`! ${file} does not export a seed module ({ name, order, run }) - skipped`);
  }
  modules.sort((a, b) => a.order - b.order);

  console.log(`SAVORA seed${force ? ' (--force)' : ''}: ${modules.map((m) => `${m.order}:${m.name}`).join(', ')}`);
  console.log(`database: ${process.env.MONGODB_DB_NAME || 'savora'}`);

  const results = await runSeedModules(modules as never, { force, log: (m) => console.log(m) });
  await mongoose.disconnect();

  const failed = results.filter((r) => r.error);
  console.log('');
  for (const r of results) console.log(`${r.error ? 'FAIL' : 'OK  '} [${r.order}] ${r.name}: ${r.summary}${r.error ? ` (${r.error})` : ''}`);
  if (failed.length) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
