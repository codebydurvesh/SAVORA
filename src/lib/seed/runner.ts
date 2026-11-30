import { connectDB } from '@/lib/db/connect';
import { ensureSeedUsers } from './users';
import type { SeedContext, SeedModule } from './types';

export interface SeedRunResult {
  name: string;
  order: number;
  summary: string;
  error?: string;
}

/**
 * Runs the given seed modules in ascending `order`. The admin / demo / system users are upserted first so
 * every module receives them in `ctx.users`. A failing module does not stop the others.
 */
export async function runSeedModules(
  modules: SeedModule[],
  opts: { force?: boolean; log?: (message: string) => void } = {}
): Promise<SeedRunResult[]> {
  const force = Boolean(opts.force);
  const log = opts.log ?? (() => {});

  await connectDB();

  log('Seeding users');
  const users = await ensureSeedUsers({ force, log });
  const ctx: SeedContext = { force, log, users };

  const results: SeedRunResult[] = [];
  for (const mod of [...modules].sort((a, b) => a.order - b.order)) {
    log(`[${mod.order}] ${mod.name}`);
    try {
      const summary = await mod.run(ctx);
      log(`  -> ${summary}`);
      results.push({ name: mod.name, order: mod.order, summary });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log(`  !! ${mod.name} failed: ${message}`);
      results.push({ name: mod.name, order: mod.order, summary: 'failed', error: message });
    }
  }
  return results;
}
