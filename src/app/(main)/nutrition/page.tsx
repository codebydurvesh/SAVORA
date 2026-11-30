'use client';

import { Apple } from 'lucide-react';
import { ComingSoon } from '@/components/ui';

/** PLACEHOLDER (CONV) - the nutrition feature owner replaces this page. */
export default function NutritionPage() {
  return (
    <ComingSoon
      title="Nutrition"
      description="Calories, macros and micronutrients for every recipe and meal, measured against your daily goals."
      icon={Apple}
      highlights={["Per-serving nutrition for every recipe","Daily log with goal tracking","Charts for your weekly trends"]}
    />
  );
}
