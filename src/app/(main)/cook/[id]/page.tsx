import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isValidObjectId } from '@/lib/api';
import { connectDB } from '@/lib/db/connect';
import CookModeClient from '@/features/cooking-assistant/components/CookModeClient';
import { toCookRecipe } from '@/features/cooking-assistant/lib/adapt';
import { Recipe } from '@/models/Recipe';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Cook mode | SAVORA' };

/**
 * /cook/[id] - hands-free, step-by-step cooking. The recipe is read straight from the database (server component) and adapted to the
 * small shape cook mode needs. Public on purpose: cook mode, timers and voice work for guests; only the AI chat needs a login.
 */
export default async function CookPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isValidObjectId(id)) notFound();
  await connectDB();
  const doc = await Recipe.findById(id)
    .select('title description image servings prepTime cookTime difficulty cuisine allergens dietTags ingredients steps')
    .lean();
  if (!doc) notFound();
  // JSON round-trip: turns ObjectIds/Dates into plain strings so the props can cross the server/client boundary
  return <CookModeClient recipe={toCookRecipe(JSON.parse(JSON.stringify(doc)))} />;
}
