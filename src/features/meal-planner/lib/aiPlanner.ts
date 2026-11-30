/**
 * AI planner mode: ask the model for a themed week, grounded in real recipe aliases, validate it, and hand it to
 * the optimiser as the starting point ("AI proposes, optimiser disposes"). Server-only (imports @/lib/ai).
 */
import { aiJSON } from '@/lib/ai';
import { SLOT_ORDER, type Slot, type Targets } from './config';
import type { Prepared } from './setup';
import { AI_SYSTEM, aiPlanSchema, buildAiPrompt, groundProposal, sanitizeText, type ShortlistRow } from './prompts';

export class AiPlanRejected extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiPlanRejected';
  }
}

export interface AiProposal {
  proposal: { day: number; slot: Slot; recipeId: string }[];
  themeTitle: string;
  rationale: string;
  tips: string[];
  model: string;
  cached: boolean;
  rejected: number;
}

const PER_SLOT = 14;
const MAX_PER_CUISINE = 4;
const MIN_VALID_SHARE = 0.6;

export async function proposeWithAi(
  prepared: Prepared,
  p: { diet: string; budget: number; household: number; targets: Targets; slots: Slot[]; theme?: string; nonce: number; userId?: string }
): Promise<AiProposal> {
  const { pb, c } = prepared;

  // ---- closed vocabulary: <= 14 candidates per slot, cuisine-diversified, aliases r1..rN ----
  const rows: ShortlistRow[] = [];
  const aliasToRecipe = new Map<string, string>();
  const recipeToAlias = new Map<number, string>();
  const slotsUsed = new Set<number>();
  for (const v of pb.freeIdx) slotsUsed.add(pb.varSlot[v]);
  for (const si of [...slotsUsed].sort()) {
    const list = Array.from(pb.cand.bySlot[si]);
    const picked: number[] = [];
    const perCuisine = new Map<number, number>();
    for (const r of list) {
      const cu = c.cuisine[r];
      if ((perCuisine.get(cu) ?? 0) >= MAX_PER_CUISINE) continue;
      picked.push(r);
      perCuisine.set(cu, (perCuisine.get(cu) ?? 0) + 1);
      if (picked.length >= PER_SLOT) break;
    }
    for (const r of list) if (picked.length < PER_SLOT && !picked.includes(r)) picked.push(r);
    for (const r of picked) {
      let alias = recipeToAlias.get(r);
      if (!alias) {
        alias = `r${recipeToAlias.size + 1}`;
        recipeToAlias.set(r, alias);
        aliasToRecipe.set(alias, c.recipes[r].id);
        rows.push({
          alias,
          title: c.recipes[r].title,
          slotFit: SLOT_ORDER[si][0].toUpperCase(),
          cuisine: c.recipes[r].cuisine,
          kcal: Math.round(c.kcal[r]),
          protein: Math.round(c.protein[r]),
          cost: Math.round(c.gross[r]),
          minutes: c.recipes[r].minutes,
        });
      } else {
        const row = rows.find((x) => x.alias === alias);
        if (row && !row.slotFit.includes(SLOT_ORDER[si][0].toUpperCase())) row.slotFit += `/${SLOT_ORDER[si][0].toUpperCase()}`;
      }
    }
  }
  if (rows.length === 0) throw new AiPlanRejected('No eligible recipes to propose from');

  const prompt = buildAiPrompt({
    diet: p.diet,
    budget: p.budget,
    household: p.household,
    targets: p.targets,
    slots: p.slots,
    cap: pb.cap,
    theme: p.theme ? sanitizeText(p.theme, 80) : '',
    variation: p.nonce,
    rows,
  });

  // May throw AiUnavailableError (not configured / all models failed) - the caller falls back to the optimiser.
  const res = await aiJSON({
    feature: 'meal-planner',
    system: AI_SYSTEM,
    prompt,
    schema: aiPlanSchema,
    tier: 'smart',
    temperature: 0.6,
    maxTokens: 1500, // 7 days x up to 4 slots + rationale + hidden reasoning (631 of 900 tokens used live with 3 slots)
    cache: { ttlSec: 6 * 3600 },
    userId: p.userId,
  });

  const wanted = Array.from(pb.freeIdx).map((v) => ({ day: pb.varDay[v], slot: SLOT_ORDER[pb.varSlot[v]] as Slot }));
  const grounded = groundProposal(
    res.data,
    aliasToRecipe,
    (slot, id) => {
      const r = c.index.get(id);
      return r !== undefined && pb.cand.aff[SLOT_ORDER.indexOf(slot)][r] > 0;
    },
    wanted
  );
  if (wanted.length > 0 && grounded.valid / wanted.length < MIN_VALID_SHARE) {
    throw new AiPlanRejected(`Only ${grounded.valid} of ${wanted.length} proposed meals were valid`);
  }
  return {
    proposal: grounded.proposal,
    themeTitle: sanitizeText(res.data.themeTitle, 80),
    rationale: sanitizeText(res.data.rationale, 500),
    tips: res.data.tips.map((t) => sanitizeText(t, 160)).filter(Boolean),
    model: res.model,
    cached: res.cached,
    rejected: grounded.rejected,
  };
}
