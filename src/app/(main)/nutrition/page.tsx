import type { Metadata } from 'next';
import NutritionApp from '@/features/nutrition/components/NutritionApp';

export const metadata: Metadata = {
  title: 'Nutrition | SAVORA',
  description: 'Analyse recipes, get a Nutri-Score, calculate your daily targets and track your food log.',
};

type SearchParams = Record<string, string | string[] | undefined>;

const first = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

/** /nutrition is public (guest-capable): the Log tab, saving targets and the AI buttons ask for a login inside the page. */
export default async function NutritionPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const recipe = first(sp.recipe);
  return <NutritionApp initialTab={first(sp.tab)} initialRecipeId={recipe && /^[a-fA-F0-9]{24}$/.test(recipe) ? recipe : undefined} />;
}
