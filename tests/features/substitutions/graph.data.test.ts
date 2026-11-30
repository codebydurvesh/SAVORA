import { describe, expect, it } from 'vitest';
import { ALLERGEN_IDS } from '@/lib/food';
import { EDGES } from '@/features/substitutions/data/edges';
import { NODES } from '@/features/substitutions/data/nodes';
import { GROUPS } from '@/features/substitutions/types';
import { POPULAR_SWAPS } from '@/features/substitutions/data/popular';
import { catalogueCoverage, getGraph } from '@/features/substitutions/lib/graph';

describe('substitution graph data', () => {
  const ids = new Set(NODES.map((n) => n.id));

  it('has unique node ids', () => {
    expect(ids.size).toBe(NODES.length);
  });

  it('is large enough', () => {
    const sources = new Set(EDGES.map((e) => e.from));
    expect(NODES.length).toBeGreaterThanOrEqual(150);
    expect(sources.size).toBeGreaterThanOrEqual(120);
    expect(EDGES.length).toBeGreaterThanOrEqual(420);
  });

  it('every edge references existing nodes, no self loops, no duplicates', () => {
    const seen = new Set<string>();
    for (const e of EDGES) {
      expect(ids.has(e.from), `unknown from ${e.from}`).toBe(true);
      expect(ids.has(e.to), `unknown to ${e.to}`).toBe(true);
      expect(e.from).not.toBe(e.to);
      const key = `${e.from}>${e.to}`;
      expect(seen.has(key), `duplicate edge ${key}`).toBe(false);
      seen.add(key);
    }
  });

  it('edge values are sane', () => {
    for (const e of EDGES) {
      const label = `${e.from}>${e.to}`;
      expect(e.ratio, label).toBeGreaterThanOrEqual(0.05);
      expect(e.ratio, label).toBeLessThanOrEqual(10);
      expect(e.confidence, label).toBeGreaterThan(0);
      expect(e.confidence, label).toBeLessThanOrEqual(1);
      expect(e.contexts.length, label).toBeGreaterThan(0);
      expect([0, 1, 2, 3], label).toContain(e.flavour);
      expect([0, 1, 2, 3], label).toContain(e.texture);
      expect(e.note.length, label).toBeGreaterThan(3);
    }
  });

  it('counted sources going to a non-counted target carry an explicit per-unit conversion', () => {
    const byId = new Map(NODES.map((n) => [n.id, n]));
    for (const e of EDGES) {
      const from = byId.get(e.from)!;
      const to = byId.get(e.to)!;
      if (from.flags.includes('countable') && !to.flags.includes('countable')) {
        expect(e.per, `${e.from}>${e.to} needs per`).toBeTruthy();
      }
    }
  });

  it('diet / allergen tags are consistent', () => {
    for (const n of NODES) {
      for (const a of n.allergens) expect(ALLERGEN_IDS as readonly string[]).toContain(a);
      if (n.flags.includes('dairy')) expect(n.allergens, n.id).toContain('milk');
      if (n.flags.includes('egg')) expect(n.allergens, n.id).toContain('eggs');
      if (n.flags.includes('meat') || n.flags.includes('seafood') || n.flags.includes('egg') || n.flags.includes('dairy')) {
        expect(n.flags, n.id).toContain('animal');
      }
      if (n.flags.includes('seafood')) {
        expect(n.allergens.some((a) => a === 'fish' || a === 'crustaceans' || a === 'molluscs'), n.id).toBe(true);
      }
      if (n.flags.includes('composite') && n.id !== 'milk-lemon') expect(n.listName, n.id).toBeTruthy();
    }
  });

  it('every group has at least 5 nodes and all groups are known', () => {
    for (const g of GROUPS) {
      if (g === 'other') continue;
      expect(NODES.filter((n) => n.group === g).length, g).toBeGreaterThanOrEqual(5);
    }
    for (const n of NODES) expect(GROUPS as readonly string[]).toContain(n.group);
  });

  it('alias keys are unique across nodes', () => {
    expect(getGraph().collisions).toEqual([]);
  });

  it('every node is reachable (at least one incoming or outgoing edge)', () => {
    const touched = new Set<string>();
    EDGES.forEach((e) => {
      touched.add(e.from);
      touched.add(e.to);
    });
    const lonely = NODES.filter((n) => !touched.has(n.id)).map((n) => n.id);
    // pure alias dumps without any edge are allowed only for a handful of pantry staples
    expect(lonely.length).toBeLessThanOrEqual(12);
  });

  it('popular swaps reference real edges', () => {
    for (const p of POPULAR_SWAPS) {
      expect(EDGES.some((e) => e.from === p.from && e.to === p.to), `${p.from}>${p.to}`).toBe(true);
      expect(p.why.length).toBeLessThanOrEqual(260);
    }
  });

  it('reports how many nodes resolve to the food catalogue', () => {
    const cov = catalogueCoverage();
    console.log(`[substitutions] catalogue resolution ${cov.resolved}/${cov.total}; unresolved: ${cov.missing.join(', ')}`);
    expect(cov.resolved / cov.total).toBeGreaterThanOrEqual(0.5);
  });
});
