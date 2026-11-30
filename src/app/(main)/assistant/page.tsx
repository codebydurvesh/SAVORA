'use client';

import { MessageCircle } from 'lucide-react';
import { ComingSoon } from '@/components/ui';

/** PLACEHOLDER (CONV) - the assistant feature owner replaces this page. */
export default function AssistantPage() {
  return (
    <ComingSoon
      title="Cooking Assistant"
      description="A friendly kitchen companion for substitutions, timings, techniques and troubleshooting, by chat or voice."
      icon={MessageCircle}
      highlights={["Ask anything while you cook","Voice input for messy hands","Step-by-step cook mode for any recipe"]}
    />
  );
}
