import { describe, expect, it } from 'vitest';
import cookingAssistantSeedModule from '@/lib/seed/modules/cooking-assistant';
import type { SeedContext } from '@/lib/seed/types';
import { ChatSession } from '@/models/ChatSession';
import { Recipe } from '@/models/Recipe';
import { createTestUser, setupTestDB } from '../../helpers';

setupTestDB();

async function recipe(author: unknown, title: string, extra: Record<string, unknown> = {}) {
  return Recipe.create({
    title,
    description: 'x',
    image: { url: 'https://images.pexels.com/photos/1/x.jpeg' },
    ingredients: [{ name: 'Toor dal', quantity: '1 cup' }, { name: 'Butter', quantity: '2 tbsp' }],
    steps: [{ stepNumber: 1, instruction: 'Pressure cook the dal for 15 minutes.' }, { stepNumber: 2, instruction: 'Temper with cumin.' }],
    servings: 4,
    category: 'Dinner',
    dietType: 'Balanced',
    source: 'seed',
    dietTags: ['vegetarian'],
    allergens: ['milk'],
    author,
    ...extra,
  });
}

describe('cooking-assistant seed module', () => {
  const makeCtx = async (force = false) => {
    const { user } = await createTestUser({ profile: { dietType: 'vegetarian', allergens: ['peanuts'], intolerances: ['lactose'] } });
    const ctx = { force, log: () => undefined, users: { admin: null, demo: user, system: user } } as unknown as SeedContext;
    return { user, ctx };
  };

  it('has the contract shape (order 80, default export)', () => {
    expect(cookingAssistantSeedModule).toMatchObject({ name: 'cooking-assistant', order: 80 });
  });

  it('skips without a demo user', async () => {
    const { user } = await createTestUser();
    const ctx = { force: false, log: () => undefined, users: { admin: null, demo: null, system: user } } as unknown as SeedContext;
    expect(await cookingAssistantSeedModule.run(ctx)).toBe('skipped');
    expect(await ChatSession.countDocuments()).toBe(0);
  });

  it('seeds a recipe chat (preferring a dal recipe the demo user can eat) and a general chat, with honest rules answers', async () => {
    const { user, ctx } = await makeCtx();
    await recipe(user._id, 'Mushroom Risotto', { ingredients: [{ name: 'Mushrooms', quantity: '250g' }] });
    const dal = await recipe(user._id, 'Dal Tadka');
    const summary = await cookingAssistantSeedModule.run(ctx);
    expect(summary).toContain('2 demo conversations created');
    const sessions = await ChatSession.find({ user: user._id }).sort({ lastMessageAt: -1 }).lean();
    expect(sessions).toHaveLength(2);
    const scoped = sessions.find((s) => s.recipe)!;
    expect(String(scoped.recipe)).toBe(String(dal._id));
    expect(scoped.messages.length).toBe(6);
    expect(scoped.messages.every((m) => m.role === 'user' || m.meta?.engine === 'rules')).toBe(true);
    expect(scoped.messages[1].content).toMatch(/Toor dal|dal/i);
    expect(scoped.messageCount).toBe(6);
    expect(sessions.find((s) => !s.recipe)!.messages[1].content).toMatch(/Blanch/);
  });

  it('is idempotent, and rebuilds with --force', async () => {
    const { user, ctx } = await makeCtx();
    await recipe(user._id, 'Dal Tadka');
    await cookingAssistantSeedModule.run(ctx);
    const first = await ChatSession.find({ user: user._id }).select('_id').lean();
    const again = await cookingAssistantSeedModule.run(ctx);
    expect(again).toContain('2 already present');
    expect(await ChatSession.countDocuments({ user: user._id })).toBe(2);
    await cookingAssistantSeedModule.run({ ...ctx, force: true });
    const rebuilt = await ChatSession.find({ user: user._id }).select('_id').lean();
    expect(rebuilt).toHaveLength(2);
    expect(rebuilt.map((s) => String(s._id)).sort()).not.toEqual(first.map((s) => String(s._id)).sort());
  });

  it('still seeds the general chat when there is no recipe', async () => {
    const { user, ctx } = await makeCtx();
    const summary = await cookingAssistantSeedModule.run(ctx);
    expect(summary).toContain('general chat only');
    expect(await ChatSession.countDocuments({ user: user._id })).toBe(1);
  });
});
