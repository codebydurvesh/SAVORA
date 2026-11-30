/**
 * Batched "why does this swap work" explanations.
 * Resolution order per pair: static curated text -> stored per-pair explanation (SubstitutionExplanation, 90 days)
 * -> ONE aiJSON call for all remaining pairs -> rule-based explanation (roles + edge note).
 * SERVER-ONLY. The cache key is sha1(from|to|context): no user data is ever stored or sent.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { aiJSON, AiUnavailableError } from '@/lib/ai';
import { keepValid } from '@/lib/ai/json';
import { SubstitutionExplanation } from '@/models/SubstitutionExplanation';
import { POPULAR_SWAPS } from '../data/popular';
import { ROLE_SCIENCE } from '../data/roles';
import type { Context, ExplainItem, NodeSpec } from '../types';
import { outgoing, resolveNode } from './graph';
import { EXPLAIN_SYSTEM, explainPrompt } from './prompts';
import { buildWhy } from './ranking';
import { keyOf, sanitizeLabel } from './text';

const cut = (max: number) => (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, max) : v);
const textList = (max: number, items: number) =>
  z.preprocess((v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()).map((x: string) => x.trim().slice(0, max)).slice(0, items) : []), z.array(z.string().max(max)).max(items));

/** Tolerant: "1" for the id, a wordy sentence, five bullets - normalised or trimmed, not a reason to throw the reply away. */
const explainItem = z.object({
  id: z.preprocess((v) => (typeof v === 'string' && v.trim() !== '' ? Number(v) : v), z.number().int()),
  why: z.preprocess(cut(400), z.string().min(5).max(400)),
  science: textList(200, 4),
  tips: textList(200, 3),
});
export const ExplainSchema = z.object({
  items: z.preprocess((v) => keepValid(v, explainItem, 8), z.array(explainItem).min(1).max(8)),
});

export interface PairInput {
  from: string;
  to: string;
  context?: Context;
}

const cacheKey = (from: string, to: string, ctx: string) => createHash('sha1').update(`${from}|${to}|${ctx}`).digest('hex');

interface Prepared {
  index: number;
  input: PairInput;
  src: NodeSpec | null;
  dst: NodeSpec | null;
  key: string;
}

/** Rule-based explanation from roles and the edge note (always available). */
export function ruleExplain(src: NodeSpec | null, dst: NodeSpec | null, input: PairInput): ExplainItem {
  const edge = src && dst ? outgoing(src.id).find((e) => e.to === dst.id) : undefined;
  const flavour = edge?.flavour ?? 2;
  const texture = edge?.texture ?? 2;
  const why = dst ? buildWhy(src, dst, { flavour, texture }) : `Expect a clear flavour and texture change: treat ${sanitizeLabel(input.to, 40)} as a starting point and taste as you go.`;
  const roles = src ? [...new Set([...src.roles.filter((r) => dst?.roles.includes(r)), ...src.roles])].slice(0, 3) : [];
  const science = roles.map((r) => `${r[0].toUpperCase()}${r.slice(1)}: it ${ROLE_SCIENCE[r]}.`);
  const tips: string[] = [];
  if (edge?.note) tips.push(edge.note);
  if (dst?.prep) tips.push(dst.prep);
  return { from: input.from, to: input.to, why, science, tips: tips.slice(0, 2), engine: 'rules' };
}

export async function explainPairs(
  pairs: PairInput[],
  userId?: string | null
): Promise<{ items: ExplainItem[]; model?: string; calledAi: boolean }> {
  const prepared: Prepared[] = pairs.map((input, index) => {
    const src = resolveNode(input.from);
    const dst = resolveNode(input.to);
    const ctx = input.context ?? 'any';
    return { index, input, src, dst, key: cacheKey(src?.id ?? keyOf(input.from), dst?.id ?? keyOf(input.to), ctx) };
  });
  const results = new Map<number, ExplainItem>();

  // 1. static curated explanations
  for (const p of prepared) {
    const hit = p.src && p.dst ? POPULAR_SWAPS.find((s) => s.from === p.src!.id && s.to === p.dst!.id) : undefined;
    if (hit) results.set(p.index, { from: p.input.from, to: p.input.to, why: hit.why, science: ruleExplain(p.src, p.dst, p.input).science, tips: ruleExplain(p.src, p.dst, p.input).tips, engine: 'static' });
  }

  // 2. stored explanations
  let pending = prepared.filter((p) => !results.has(p.index));
  if (pending.length > 0) {
    try {
      const stored = await SubstitutionExplanation.find({ key: { $in: pending.map((p) => p.key) } }).lean();
      const byKey = new Map(stored.map((s) => [s.key, s]));
      for (const p of pending) {
        const s = byKey.get(p.key);
        if (s) results.set(p.index, { from: p.input.from, to: p.input.to, why: s.why, science: s.science, tips: s.tips, engine: 'ai' });
      }
    } catch {
      /* cache is optional */
    }
    pending = prepared.filter((p) => !results.has(p.index));
  }

  // 3. ONE AI call for everything still missing
  let model: string | undefined;
  let calledAi = false;
  if (pending.length > 0) {
    try {
      calledAi = true;
      const res = await aiJSON({
        feature: 'substitutions:explain',
        system: EXPLAIN_SYSTEM,
        prompt: explainPrompt(
          pending.map((p, i) => ({ id: i + 1, from: sanitizeLabel(p.input.from, 60), to: sanitizeLabel(p.input.to, 60), context: p.input.context }))
        ),
        schema: ExplainSchema,
        tier: 'fast',
        temperature: 0.2,
        maxTokens: 1400,
        cache: false,
        userId: userId ?? undefined,
      });
      model = res.model;
      const toStore: { key: string; from: string; to: string; context: string; why: string; science: string[]; tips: string[]; model: string }[] = [];
      for (const item of res.data.items) {
        const p = pending[item.id - 1];
        if (!p || results.has(p.index)) continue;
        const why = sanitizeLabel(item.why, 400);
        if (!why) continue;
        const science = item.science.map((s) => sanitizeLabel(s, 200)).filter(Boolean).slice(0, 3);
        const tips = item.tips.map((s) => sanitizeLabel(s, 200)).filter(Boolean).slice(0, 2);
        results.set(p.index, { from: p.input.from, to: p.input.to, why, science, tips, engine: 'ai' });
        toStore.push({ key: p.key, from: sanitizeLabel(p.input.from, 80), to: sanitizeLabel(p.input.to, 80), context: p.input.context ?? 'any', why, science, tips, model: res.model });
      }
      if (toStore.length > 0) {
        try {
          await SubstitutionExplanation.bulkWrite(
            toStore.map((d) => ({ updateOne: { filter: { key: d.key }, update: { $setOnInsert: { ...d, engine: 'ai', createdAt: new Date() } }, upsert: true } })),
            { ordered: false }
          );
        } catch {
          /* storing is best effort */
        }
      }
    } catch (err) {
      if (!(err instanceof AiUnavailableError)) console.error('[substitutions] AI explain failed:', err instanceof Error ? err.message : err);
    }
  }

  // 4. rule-based fallback for anything still missing
  const items = prepared.map((p) => results.get(p.index) ?? ruleExplain(p.src, p.dst, p.input));
  return { items, model, calledAi };
}
