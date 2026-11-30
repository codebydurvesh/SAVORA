/** Shared helpers for the nutrition API tests. */
import type { Types } from 'mongoose';
import { Recipe } from '@/models/Recipe';

export const GOOD_PER100G = { calories: 64, protein: 9.4, carbs: 8.3, fat: 1.4, fiber: 2, sugar: 0.5, sodium: 9, saturatedFat: 0.3, cholesterol: 0 };

export async function makeRecipe(author: Types.ObjectId, over: Record<string, unknown> = {}) {
  return Recipe.create({
    title: 'Test Dal',
    description: 'A test dal',
    image: { url: 'https://images.pexels.com/photos/1/x.jpeg', publicId: 'x' },
    ingredients: [
      { name: 'Toor dal', quantity: '1 cup' },
      { name: 'Onion', quantity: '1 large' },
      { name: 'Ghee', quantity: '1 tbsp' },
      { name: 'Salt', quantity: 'to taste' },
    ],
    steps: [{ stepNumber: 1, instruction: 'Cook.' }],
    servings: 2,
    category: 'Lunch',
    dietType: 'Balanced',
    author,
    ...over,
  });
}

/** `YYYY-MM-DD` for `offset` days before today (UTC, matches the server's date window). */
export function dayOffset(offset: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - offset);
  return d.toISOString().slice(0, 10);
}
