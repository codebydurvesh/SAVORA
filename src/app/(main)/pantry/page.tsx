'use client';

import { Refrigerator } from 'lucide-react';
import { ComingSoon } from '@/components/ui';

/** PLACEHOLDER (CONV) - the pantry feature owner replaces this page. */
export default function PantryPage() {
  return (
    <ComingSoon
      title="Pantry"
      description="Keep track of what you have, see what expires soon and get recipe ideas that use it up before it goes to waste."
      icon={Refrigerator}
      highlights={["Expiry tracking for pantry, fridge and freezer","Use-it-up recipe suggestions","Waste and savings insights"]}
    />
  );
}
