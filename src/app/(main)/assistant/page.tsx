import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Spinner } from '@/components/ui';
import AssistantPage from '@/features/cooking-assistant/components/AssistantPage';

export const metadata: Metadata = { title: 'Cooking Assistant | SAVORA' };

/** /assistant - standalone cooking chat. Public: guests get a login prompt, technique lookup and offline "Smart rules" answers. */
export default function Page() {
  return (
    <Suspense fallback={<Spinner size="lg" className="py-24" label="Loading the assistant" />}>
      <AssistantPage />
    </Suspense>
  );
}
