import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/ai', () => {
  class AiUnavailableError extends Error {}
  return { aiJSON: vi.fn(), scorePromptInjection: vi.fn(async () => ({ score: 0, flagged: false })), isAiConfigured: vi.fn(() => true), AiUnavailableError };
});
vi.mock('@/lib/security/rate-limit', () => ({ checkRateLimit: vi.fn(async (rule: { limit: number }) => ({ allowed: true, remaining: rule.limit })) }));
vi.mock('@/lib/security/audit', () => ({ logSecurityEvent: vi.fn(async () => null) }));

import { GET as getCoach } from '@/app/api/nutrition/coach/route';
import { AiUnavailableError, aiJSON } from '@/lib/ai';
import { NutritionLog } from '@/models/NutritionLog';
import { callRoute, createTestUser, setupTestDB } from '../../helpers';
import { dayOffset } from './helpers';

setupTestDB();
const aiMock = vi.mocked(aiJSON);
beforeEach(() => {
  aiMock.mockReset();
});

const SENTINEL_NAME = 'ZZSENTINEL-secret-recipe-title';

async function seedDays(userId: unknown, offsets: number[], calories = 1500) {
  await NutritionLog.insertMany(
    offsets.map((o) => ({
      user: userId,
      date: dayOffset(o),
      meal: 'dinner',
      source: 'custom',
      name: SENTINEL_NAME,
      portion: { amount: 1, unit: 'serving' },
      basis: { calories, protein: 40, carbs: 150, fat: 40, fiber: 8, sodium: 2500 },
      nutrients: { calories, protein: 40, carbs: 150, fat: 40, fiber: 8, sodium: 2500 },
    }))
  );
}

describe('GET /api/nutrition/coach', () => {
  it('requires auth and a valid date', async () => {
    expect((await callRoute(getCoach, { url: `/api/nutrition/coach?end=${dayOffset(0)}` })).status).toBe(401);
    const { cookie } = await createTestUser();
    expect((await callRoute(getCoach, { cookie, url: '/api/nutrition/coach?end=nope' })).status).toBe(400);
  });

  it('with fewer than 3 logged days: rule insight only, NO AI call', async () => {
    const { user, cookie } = await createTestUser();
    await seedDays(user._id, [1, 2]);
    const res = await callRoute(getCoach, { cookie, url: `/api/nutrition/coach?end=${dayOffset(0)}` });
    expect(res.status).toBe(200);
    expect(res.json.data.meta).toMatchObject({ engine: 'rules', reason: 'not_enough_data' });
    expect(res.json.data.insights[0].id).toBe('log_more');
    expect(aiMock).not.toHaveBeenCalled();
  });

  it('returns rules insights AND the AI phrasing; the prompt contains aggregates only (no entry names)', async () => {
    const { user, cookie } = await createTestUser({ name: 'Priya Secret Name' });
    await seedDays(user._id, [1, 2, 3, 4]);
    aiMock.mockResolvedValue({ data: { headline: 'Solid week', paragraph: 'You logged four days and protein is low.', tips: ['Add dal', 'Add curd', 'Add greens'] }, model: 'm', cached: false } as never);
    const res = await callRoute(getCoach, { cookie, url: `/api/nutrition/coach?end=${dayOffset(0)}` });
    expect(res.status).toBe(200);
    const d = res.json.data;
    expect(d.meta).toMatchObject({ engine: 'ai', model: 'm' });
    expect(d.ai.headline).toBe('Solid week');
    expect(d.insights.length).toBeGreaterThan(0);
    expect(d.insights.length).toBeLessThanOrEqual(3);
    const call = aiMock.mock.calls[0][0];
    expect(call.tier).toBe('fast');
    expect(call.prompt).not.toContain(SENTINEL_NAME);
    expect(call.prompt).not.toContain('Priya');
    expect(call.prompt).not.toMatch(/@/);
    expect(JSON.parse(call.prompt)).toMatchObject({ date: dayOffset(0), loggedDays: 4 });
  });

  it('falls back to the rule-based insights when the AI is unavailable', async () => {
    const { user, cookie } = await createTestUser();
    await seedDays(user._id, [1, 2, 3, 4]);
    aiMock.mockRejectedValue(new AiUnavailableError('down'));
    const res = await callRoute(getCoach, { cookie, url: `/api/nutrition/coach?end=${dayOffset(0)}` });
    expect(res.status).toBe(200);
    expect(res.json.data.ai).toBeNull();
    expect(res.json.data.meta).toMatchObject({ engine: 'rules', reason: 'unavailable' });
    expect(res.json.data.insights.some((i: { id: string }) => ['under', 'protein', 'sodium', 'fibre'].includes(i.id))).toBe(true);
  });

  it('only completed days count: today is excluded from the window', async () => {
    const { user, cookie } = await createTestUser();
    await seedDays(user._id, [0, 1, 2]); // today + 2 completed days = only 2 usable
    const res = await callRoute(getCoach, { cookie, url: `/api/nutrition/coach?end=${dayOffset(0)}` });
    expect(res.json.data.meta.reason).toBe('not_enough_data');
    expect(res.json.data.basedOnDays).toBe(2);
  });
});
