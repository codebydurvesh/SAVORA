'use client';

import { ChefHat } from 'lucide-react';
import { ComingSoon } from '@/components/ui';

/** PLACEHOLDER (CONV) - the cooking-assistant feature owner replaces this page (hands-free cook mode for /cook/[id]). */
export default function CookModePage() {
  return (
    <ComingSoon
      title="Cook Mode"
      description="Hands-free, step-by-step cooking with timers, voice control and a screen that stays awake."
      icon={ChefHat}
      highlights={['One step at a time, in big readable type', 'Built-in timers and voice commands', 'Ask the assistant for help mid-recipe']}
    />
  );
}
