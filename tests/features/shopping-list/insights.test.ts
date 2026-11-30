import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/security/rate-limit', () => ({ checkRateLimit: async () => ({ allowed: true, remaining: 99 }) }));
vi.mock('@/lib/security/audit', () => ({ logSecurityEvent: vi.fn(async () => null) }));

import { GET as insights } from '@/app/api/shopping-lists/insights/route';
import { computeAccuracy, type TripRow } from '@/features/shopping-list/lib/insights';
import { ShoppingList } from '@/models/ShoppingList';
import { callRoute, createTestUser, setupTestDB } from '../../helpers';

setupTestDB();

const trip = (day: number, estimated: number, actual: number): TripRow => ({ name: `t${day}`, date: new Date(2026, 10, day).toISOString(), estimated, actual });

describe('computeAccuracy', () => {
  it('returns neutral numbers without data and ignores rows missing an estimate or a real total', () => {
    expect(computeAccuracy([])).toEqual({ n: 0, meanAbsPctError: null, factor: 1, trend: [] });
    expect(computeAccuracy([trip(1, 0, 100), trip(2, 100, 0)]).n).toBe(0);
  });

  it('computes the mean absolute percentage error', () => {
    const a = computeAccuracy([trip(1, 90, 100), trip(2, 120, 100)]);
    expect(a.n).toBe(2);
    expect(a.meanAbsPctError).toBeCloseTo(0.15, 5);
    expect(a.factor).toBe(1); // fewer than 3 trips: not trusted
  });

  it('calibrates with an EWMA of actual / estimate (newest weighs most) and clamps it', () => {
    const rows = [trip(1, 100, 100), trip(2, 100, 110), trip(3, 100, 120)];
    const a = computeAccuracy(rows);
    expect(a.factor).toBeGreaterThan(1.05);
    expect(a.factor).toBeLessThan(1.2);
    expect(computeAccuracy([...rows].reverse()).factor).toBe(a.factor); // input order does not matter
    expect(computeAccuracy([trip(1, 10, 1000), trip(2, 10, 1000), trip(3, 10, 1000)]).factor).toBe(2);
    expect(computeAccuracy([trip(1, 1000, 10), trip(2, 1000, 10), trip(3, 1000, 10)]).factor).toBe(0.5);
  });

  it('keeps the last 8 trips as the trend', () => {
    const a = computeAccuracy(Array.from({ length: 12 }, (_, i) => trip(i + 1, 100, 100)));
    expect(a.trend).toHaveLength(8);
    expect(a.trend[0].name).toBe('t5');
  });
});

describe('GET /api/shopping-lists/insights', () => {
  it('requires auth', async () => {
    expect((await callRoute(insights)).status).toBe(401);
  });

  it('reports accuracy over the caller\'s finished trips and their usual items only', async () => {
    const a = await createTestUser();
    const b = await createTestUser();
    const item = (name: string, key: string, addedBy = 'user') => ({ name, key, quantity: 1, unit: 'piece', aisle: 'Produce', addedBy });
    for (let i = 0; i < 3; i++) {
      await ShoppingList.create({
        user: a.user._id,
        name: `Trip ${i}`,
        status: 'completed',
        completedAt: new Date(2026, 10, i + 1),
        actualTotal: 110,
        totals: { estimatedCost: 100 },
        items: [item('Milk', 'milk'), item(`Special ${i}`, `special-${i}`), item('Ai thing', 'ai-thing', 'ai')],
      });
    }
    await ShoppingList.create({ user: b.user._id, name: 'Other', status: 'completed', actualTotal: 5, totals: { estimatedCost: 500 }, items: [item('Secret', 'secret')] });

    const res = await callRoute(insights, { cookie: a.cookie });
    expect(res.status).toBe(200);
    const d = res.json.data;
    expect(d.accuracy.n).toBe(3);
    expect(d.accuracy.meanAbsPctError).toBeCloseTo(10 / 110, 2);
    expect(d.accuracy.factor).toBeCloseTo(1.1, 2);
    expect(d.frequent).toEqual([{ name: 'Milk', count: 3 }]); // single-use and AI-suggested items are not "usual"
  });
});
