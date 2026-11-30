import { toAssistantProfile, toCookRecipe } from '@/features/cooking-assistant/lib/adapt';
import { answerWithRules } from '@/features/cooking-assistant/lib/rulesEngine';
import type { CookRecipe } from '@/features/cooking-assistant/types';
import { ChatSession, CHAT_TTL_DAYS } from '@/models/ChatSession';
import { Recipe } from '@/models/Recipe';
import type { SeedContext, SeedModule } from '../types';

/**
 * Cooking-assistant seed (order 80): two demo conversations so /assistant is not empty on first login.
 * The replies are produced by the real rules engine (so they are honest "Smart rules" answers for the demo profile: vegetarian,
 * peanut allergy, lactose intolerance), never hand-written fakes.
 *   1. a recipe-scoped chat (a dal / paneer / buddha-bowl recipe that passes the demo constraints)
 *   2. a general chat (technique + storage)
 * Idempotent: upsert by user + title; an existing conversation is kept unless `--force`, then it is rebuilt.
 */

const MUSHROOM_OR_GOURD = /mushroom|bitter gourd|karela|karele/i;

async function pickRecipe(): Promise<CookRecipe | null> {
  const docs = await Recipe.find({ source: 'seed' }).select('title description servings prepTime cookTime difficulty cuisine allergens dietTags ingredients steps image').sort({ createdAt: 1 }).lean();
  if (docs.length === 0) return null;
  const ok = docs.filter(
    (r) =>
      (r.dietTags ?? []).includes('vegetarian') &&
      !(r.allergens ?? []).includes('peanuts') &&
      !(r.ingredients ?? []).some((i) => MUSHROOM_OR_GOURD.test(i.name)) &&
      !MUSHROOM_OR_GOURD.test(r.title) &&
      (r.steps ?? []).length > 0
  );
  const pick = ok.find((r) => /dal|paneer|buddha bowl/i.test(r.title)) ?? ok[0] ?? docs.find((r) => (r.steps ?? []).length > 0);
  return pick ? toCookRecipe(JSON.parse(JSON.stringify(pick))) : null;
}

interface Turn {
  q: string;
  stepIndex?: number;
}

export const cookingAssistantSeedModule: SeedModule = {
  name: 'cooking-assistant',
  order: 80,

  async run(ctx: SeedContext): Promise<string> {
    const demo = ctx.users.demo;
    if (!demo) {
      ctx.log('  skipped: no demo user');
      return 'skipped';
    }
    const recipe = await pickRecipe();
    const profile = toAssistantProfile(demo.profile);

    const plans: { title: string; recipe: CookRecipe | null; turns: Turn[]; minutesAgo: number }[] = [];
    if (recipe) {
      const firstIngredient = recipe.ingredients[0]?.name.toLowerCase() ?? 'butter';
      plans.push({
        title: `${recipe.title}: amounts, swaps and doneness`.slice(0, 80),
        recipe,
        minutesAgo: 90,
        turns: [
          { q: `How much ${firstIngredient} do I need?`, stepIndex: 0 },
          { q: 'What can I use instead of butter?', stepIndex: 1 },
          { q: 'How do I know when it is done?', stepIndex: Math.max(0, recipe.steps.length - 1) },
        ],
      });
    }
    plans.push({
      title: 'Techniques and storage questions',
      recipe: null,
      minutesAgo: 60 * 26,
      turns: [{ q: 'What does blanch mean?' }, { q: 'How long does cooked rice last in the fridge?' }],
    });

    let created = 0;
    let kept = 0;
    for (const plan of plans) {
      const existing = await ChatSession.findOne({ user: demo._id, title: plan.title }).select('_id');
      if (existing && !ctx.force) {
        kept++;
        continue;
      }
      if (existing) await ChatSession.deleteOne({ _id: existing._id });

      const start = Date.now() - plan.minutesAgo * 60_000;
      const messages = plan.turns.flatMap((t, i) => {
        const at = new Date(start + i * 90_000);
        const answer = answerWithRules(t.q, { recipe: plan.recipe, stepIndex: t.stepIndex, factor: 1, profile });
        const links = (answer.links ?? []).map((l) => `[${l.label}](${l.href})`).join('\n');
        return [
          { role: 'user' as const, content: t.q, createdAt: at, stepIndex: t.stepIndex },
          { role: 'assistant' as const, content: links ? `${answer.text}\n\n${links}` : answer.text, createdAt: new Date(at.getTime() + 4000), stepIndex: t.stepIndex, meta: { engine: 'rules' as const } },
        ];
      });
      const last = messages[messages.length - 1].createdAt;
      await ChatSession.create({
        user: demo._id,
        title: plan.title,
        surface: plan.recipe ? 'page' : 'global',
        recipe: plan.recipe?.id,
        recipeTitle: plan.recipe?.title,
        messages,
        messageCount: messages.length,
        lastMessageAt: last,
        expiresAt: new Date(Date.now() + CHAT_TTL_DAYS * 86_400_000),
      });
      created++;
    }
    return `${created} demo conversations created${kept ? `, ${kept} already present` : ''}${recipe ? ` (recipe: ${recipe.title})` : ' (no recipe found: general chat only)'}`;
  },
};

export default cookingAssistantSeedModule;
