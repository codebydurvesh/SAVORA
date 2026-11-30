'use client';

import { UserCog } from 'lucide-react';
import { ComingSoon } from '@/components/ui';

/** PLACEHOLDER (CONV) - the dietary feature owner replaces this page. */
export default function DietaryPage() {
  return (
    <ComingSoon
      title="Dietary Profile"
      description="Tell SAVORA about your diet, allergies and goals once, and every recipe, plan and suggestion adapts to you."
      icon={UserCog}
      highlights={["Diet type, allergens and intolerances","Calorie and macro targets from your goals","Budget and household preferences"]}
    />
  );
}
