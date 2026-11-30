import type { RecipeLite } from '@/features/recommendations/lib/features';
import type { InteractionEvent } from '@/features/recommendations/lib/signals';
import type { InteractionType } from '@/features/recommendations/types';

export const NOW = Date.UTC(2026, 10, 30, 12, 0, 0);
export const DAY = 86_400_000;

let seq = 0;
/** A plain-data recipe for the pure recommender tests. */
export function lite(title: string, ingredients: string[], over: Partial<RecipeLite> = {}): RecipeLite {
  seq += 1;
  return {
    id: over.id ?? `r${seq.toString().padStart(4, '0')}`,
    title,
    description: `${title} description`,
    imageUrl: 'https://images.pexels.com/photos/1/x.jpeg',
    category: 'Dinner',
    dietType: 'Balanced',
    tags: [],
    prepTime: 10,
    cookTime: 20,
    servings: 2,
    difficulty: 'Easy',
    source: 'seed',
    ingredients: ingredients.map((name) => ({ name })),
    authorId: 'author',
    createdAt: NOW - 100 * DAY,
    likes: [],
    ...over,
  };
}

export function ev(user: string, recipe: string, type: InteractionType, ageDays = 1): InteractionEvent {
  return { user, recipe, type, at: NOW - ageDays * DAY };
}

/** Six hand-written recipes in three taste clusters (Indian curries, Italian pasta, sweet bakes). */
export function catalogue(): RecipeLite[] {
  return [
    lite('Paneer Tikka Masala', ['Paneer', 'Tomato', 'Cream', 'Garam masala', 'Garlic', 'Ginger'], { id: 'tikka', cuisine: 'Indian' }),
    lite('Palak Paneer', ['Spinach', 'Paneer', 'Cream', 'Garam masala', 'Garlic'], { id: 'palak', cuisine: 'Indian' }),
    lite('Chana Masala', ['Chickpeas', 'Tomato', 'Onion', 'Garam masala', 'Ginger'], { id: 'chana', cuisine: 'Indian' }),
    lite('Penne Arrabbiata', ['Penne', 'Tomato', 'Garlic', 'Chili flakes', 'Basil'], { id: 'penne', cuisine: 'Italian' }),
    lite('Mushroom Risotto', ['Arborio rice', 'Mushrooms', 'Parmesan', 'Butter'], { id: 'risotto', cuisine: 'Italian' }),
    lite('Banana Bread', ['Banana', 'Flour', 'Sugar', 'Butter', 'Egg'], { id: 'banana', cuisine: 'American', category: 'Dessert' }),
  ];
}
