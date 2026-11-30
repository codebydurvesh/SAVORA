'use client';

import { Compass } from 'lucide-react';
import { ComingSoon } from '@/components/ui';

/** PLACEHOLDER (CONV) - the discover feature owner replaces this page. */
export default function DiscoverPage() {
  return (
    <ComingSoon
      title="Discover (AI)"
      description="Recipe picks tuned to your taste, your diet and what is already in your kitchen. Smart discovery is on its way."
      icon={Compass}
      highlights={["Personalised recommendations from your dietary profile","Mood, time and budget filters","Always falls back to smart rules when AI is unavailable"]}
    />
  );
}
