import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/security/rate-limit', () => ({ checkRateLimit: vi.fn(async (rule: { limit: number }) => ({ allowed: true, remaining: rule.limit })) }));
vi.mock('@/lib/security/audit', () => ({ logSecurityEvent: vi.fn(async () => null) }));

import { POST as calculate } from '@/app/api/nutrition/calculate/route';
import { GET as getTargets, PUT as putTargets } from '@/app/api/nutrition/targets/route';
import { calculateTargets } from '@/features/nutrition/lib/calculator';
import { User } from '@/models/User';
import { callRoute, createTestUser, setupTestDB } from '../../helpers';

setupTestDB();

const inputs = { sex: 'male', age: 30, heightCm: 180, weightKg: 80, activityLevel: 'moderate', goal: 'maintain' } as const;

describe('POST /api/nutrition/calculate (public)', () => {
  it('returns the calculator result and validates bounds', async () => {
    const ok = await callRoute(calculate, { method: 'POST', body: inputs });
    expect(ok.status).toBe(200);
    expect(ok.json.data.bmr.mifflin).toBe(1780);
    expect(ok.json.data.calorieTarget).toBe(2759);
    for (const bad of [{ ...inputs, age: 5 }, { ...inputs, weightKg: 900 }, { ...inputs, sex: 'x' }, { ...inputs, heightCm: 'tall' }]) {
      expect((await callRoute(calculate, { method: 'POST', body: bad })).status).toBe(400);
    }
  });
});

describe('GET /api/nutrition/targets', () => {
  it('requires auth', async () => {
    expect((await callRoute(getTargets)).status).toBe(401);
  });

  it('returns no suggestion without body stats, and one with them', async () => {
    const empty = await createTestUser();
    const none = await callRoute(getTargets, { cookie: empty.cookie });
    expect(none.json.data.suggestion).toBeNull();
    expect(none.json.data.dailyCalorieTarget).toBeUndefined();

    const full = await createTestUser({ profile: { sex: 'female', age: 28, heightCm: 165, weightKg: 58, dailyCalorieTarget: 1900, macroTargets: { proteinG: 95, carbsG: 240, fatG: 55 } } });
    const res = await callRoute(getTargets, { cookie: full.cookie });
    expect(res.json.data.dailyCalorieTarget).toBe(1900);
    expect(res.json.data.macroTargets).toEqual({ proteinG: 95, carbsG: 240, fatG: 55 });
    expect(res.json.data.suggestion.calorieTarget).toBeGreaterThan(1200);
  });
});

describe('PUT /api/nutrition/targets', () => {
  it('requires auth', async () => {
    expect((await callRoute(putTargets, { method: 'PUT', body: { mode: 'calculate', inputs, saveBiometrics: false } })).status).toBe(401);
  });

  it('recomputes server-side, writes only dotted profile paths and does NOT clobber the rest of the profile', async () => {
    const { user, cookie } = await createTestUser({ profile: { dietType: 'vegetarian', allergens: ['peanuts'], cuisinePreferences: ['Indian'], householdSize: 3 } });
    const res = await callRoute(putTargets, {
      method: 'PUT',
      cookie,
      // a client trying to smuggle its own numbers: ignored in calculate mode
      body: { mode: 'calculate', inputs, saveBiometrics: false, dailyCalorieTarget: 99999 },
    });
    expect(res.status).toBe(200);
    const expected = calculateTargets(inputs);
    expect(res.json.data.dailyCalorieTarget).toBe(expected.calorieTarget);

    const saved = await User.findById(user._id).lean();
    expect(saved?.profile.dailyCalorieTarget).toBe(expected.calorieTarget);
    expect(saved?.profile.macroTargets).toMatchObject({ proteinG: expected.macros.proteinG, carbsG: expected.macros.carbsG, fatG: expected.macros.fatG });
    // untouched fields survive
    expect(saved?.profile.dietType).toBe('vegetarian');
    expect(saved?.profile.allergens).toEqual(['peanuts']);
    expect(saved?.profile.cuisinePreferences).toEqual(['Indian']);
    expect(saved?.profile.householdSize).toBe(3);
    // biometrics are opt-in
    expect(saved?.profile.weightKg).toBeUndefined();
  });

  it('saves body stats only when asked to', async () => {
    const { user, cookie } = await createTestUser();
    await callRoute(putTargets, { method: 'PUT', cookie, body: { mode: 'calculate', inputs: { ...inputs, goal: 'lose' }, saveBiometrics: true } });
    const saved = await User.findById(user._id).lean();
    expect(saved?.profile).toMatchObject({ sex: 'male', age: 30, heightCm: 180, weightKg: 80, activityLevel: 'moderate', healthGoal: 'lose' });
  });

  it('manual mode validates bounds', async () => {
    const { user, cookie } = await createTestUser();
    const ok = await callRoute(putTargets, { method: 'PUT', cookie, body: { mode: 'manual', dailyCalorieTarget: 2100, macroTargets: { proteinG: 120, carbsG: 250, fatG: 70 } } });
    expect(ok.status).toBe(200);
    expect((await User.findById(user._id).lean())?.profile.dailyCalorieTarget).toBe(2100);
    for (const body of [
      { mode: 'manual', dailyCalorieTarget: 100, macroTargets: { proteinG: 1, carbsG: 1, fatG: 1 } },
      { mode: 'manual', dailyCalorieTarget: 2000, macroTargets: { proteinG: -1, carbsG: 1, fatG: 1 } },
      { mode: 'nope' },
    ]) {
      expect((await callRoute(putTargets, { method: 'PUT', cookie, body })).status).toBe(400);
    }
  });
});
