import type { Metadata } from 'next';
import MealPlannerApp from '@/features/meal-planner/components/MealPlannerApp';

export const metadata: Metadata = {
  title: 'Meal Planner | SAVORA',
  description: 'Budget-based weekly meal plans, optimised for nutrition, cost, variety and your pantry.',
};

/** /meal-planner - protected by middleware; the app also gates on the session (useRequireAuth). */
export default function MealPlannerPage() {
  return <MealPlannerApp />;
}
