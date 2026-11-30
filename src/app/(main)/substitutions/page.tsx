'use client';

import { Repeat } from 'lucide-react';
import { ComingSoon } from '@/components/ui';

/** PLACEHOLDER (CONV) - the substitutions feature owner replaces this page. */
export default function SubstitutionsPage() {
  return (
    <ComingSoon
      title="Ingredient Substitutions"
      description="Out of an ingredient? Find the best swap with the right ratio and notes, for allergies, diets or just an empty shelf."
      icon={Repeat}
      highlights={["Ratio-aware swaps for any ingredient","Allergy and diet friendly alternatives","Save a vegan or gluten-free variant of any recipe"]}
    />
  );
}
