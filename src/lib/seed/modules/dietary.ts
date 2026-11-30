import { SAMPLE_LABELS } from '@/features/dietary/data/sample-labels';
import { loadProfile, reindexRecipes } from '@/features/dietary/server/queries';
import { assembleResult, persistScan, ruleScan } from '@/features/dietary/server/scan';
import type { SeedContext, SeedModule } from '../types';

/**
 * Dietary seed (order 20, after the recipe packs):
 *  - recomputes `allergens` + `dietTags` of EVERY recipe with the dietary engine (idempotent: only changed recipes are written)
 *  - two sample label scans for the demo user, computed against the demo profile (CONV `DEMO_PROFILE`, never modified here)
 *    and upserted by (user, label hash), so running the seed twice changes nothing
 */
export const dietarySeedModule: SeedModule = {
  name: 'dietary',
  order: 20,

  async run(ctx: SeedContext): Promise<string> {
    const { log, users } = ctx;

    const r = await reindexRecipes();
    log(`  recipe tags: ${r.scanned} scanned, ${r.updated} updated (${r.tookMs} ms)`);

    if (!users.demo) {
      log('  sample scans skipped: no demo user');
      return `${r.scanned} recipes tagged (${r.updated} updated), sample scans skipped`;
    }

    const profile = await loadProfile(String(users.demo._id));
    let scans = 0;
    for (const sample of SAMPLE_LABELS.slice(0, 2)) {
      const rs = ruleScan(sample.text);
      const result = assembleResult(rs, rs.findings, profile, { engine: 'rules', aiSkippedBecause: 'seed' });
      await persistScan(String(users.demo._id), rs, result, { seed: true });
      scans++;
    }
    log(`  sample scans: ${scans} upserted for ${users.demo.email}`);
    return `${r.scanned} recipes tagged (${r.updated} updated), ${scans} sample scans`;
  },
};

export default dietarySeedModule;
