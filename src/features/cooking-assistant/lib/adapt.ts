/** Adapters from the Recipe model / RecipeDTO / User.profile to the small shapes this feature uses (so CONV's DTO drift cannot break us). */
import type { AssistantProfile, CookRecipe } from '../types';

interface RecipeLike {
  _id?: unknown;
  id?: unknown;
  title?: unknown;
  description?: unknown;
  image?: { url?: unknown } | null;
  servings?: unknown;
  prepTime?: unknown;
  cookTime?: unknown;
  difficulty?: unknown;
  cuisine?: unknown;
  allergens?: unknown;
  dietTags?: unknown;
  ingredients?: { name?: unknown; quantity?: unknown; foodId?: unknown; grams?: unknown }[] | null;
  steps?: { stepNumber?: unknown; instruction?: unknown }[] | null;
}

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : v == null ? fallback : String(v));
const num = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const strArr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

export function toCookRecipe(doc: RecipeLike): CookRecipe {
  const steps = (doc.steps ?? [])
    .map((s, i) => ({ number: num(s.stepNumber, i + 1), text: str(s.instruction).trim() }))
    .filter((s) => s.text)
    .sort((a, b) => a.number - b.number)
    .map((s, i) => ({ number: i + 1, text: s.text }));
  return {
    id: str(doc._id ?? doc.id),
    title: str(doc.title, 'Recipe'),
    description: str(doc.description),
    imageUrl: typeof doc.image?.url === 'string' ? doc.image.url : undefined,
    servings: Math.max(1, num(doc.servings, 1)),
    prepTime: num(doc.prepTime),
    cookTime: num(doc.cookTime),
    difficulty: str(doc.difficulty, 'Medium'),
    cuisine: typeof doc.cuisine === 'string' ? doc.cuisine : undefined,
    allergens: strArr(doc.allergens),
    dietTags: strArr(doc.dietTags),
    ingredients: (doc.ingredients ?? [])
      .map((i) => ({
        name: str(i.name).trim(),
        quantity: str(i.quantity).trim(),
        foodId: typeof i.foodId === 'string' ? i.foodId : undefined,
        grams: typeof i.grams === 'number' ? i.grams : undefined,
      }))
      .filter((i) => i.name),
    steps,
  };
}

export function toAssistantProfile(p: unknown): AssistantProfile {
  const o = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>;
  return {
    dietType: typeof o.dietType === 'string' ? o.dietType : 'none',
    allergens: strArr(o.allergens),
    intolerances: strArr(o.intolerances),
    dislikedIngredients: strArr(o.dislikedIngredients),
    cookingSkill: typeof o.cookingSkill === 'string' ? o.cookingSkill : 'intermediate',
    householdSize: num(o.householdSize, 1) || 1,
  };
}
