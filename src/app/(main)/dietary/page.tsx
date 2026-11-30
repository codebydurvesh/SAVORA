'use client';

import { BookOpen, ScanLine, ShieldCheck, UserCog } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback } from 'react';
import { PageHeader, Spinner, Tabs } from '@/components/ui';
import type { TabItem } from '@/components/ui';
import AllergenGuideTab from '@/features/dietary/components/AllergenGuideTab';
import LabelScannerTab from '@/features/dietary/components/LabelScannerTab';
import ProfileWizard from '@/features/dietary/components/ProfileWizard';
import SafeRecipesTab from '@/features/dietary/components/SafeRecipesTab';
import { useRequireAuth } from '@/hooks/useRequireAuth';

const TABS: TabItem[] = [
  { id: 'profile', label: 'My profile', icon: <UserCog className="h-4 w-4" aria-hidden /> },
  { id: 'safe', label: 'Safe for me', icon: <ShieldCheck className="h-4 w-4" aria-hidden /> },
  { id: 'scanner', label: 'Label scanner', icon: <ScanLine className="h-4 w-4" aria-hidden /> },
  { id: 'guide', label: 'Allergen guide', icon: <BookOpen className="h-4 w-4" aria-hidden /> },
];

function DietaryContent() {
  const { ready } = useRequireAuth();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const tab = TABS.some((t) => t.id === params.get('tab')) ? (params.get('tab') as string) : 'profile';

  const go = useCallback(
    (id: string) => {
      const next = new URLSearchParams(params.toString());
      next.set('tab', id);
      router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    },
    [params, pathname, router]
  );

  if (!ready) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <Spinner size="lg" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
      <PageHeader title="Dietary profile" description="Your diet, allergies and goals, applied to every recipe, plan and label." />
      <Tabs tabs={TABS} active={tab} onChange={go} ariaLabel="Dietary sections" className="mb-6" />
      <div role="tabpanel">
        {tab === 'profile' && <ProfileWizard />}
        {tab === 'safe' && <SafeRecipesTab onGoProfile={() => go('profile')} />}
        {tab === 'scanner' && <LabelScannerTab />}
        {tab === 'guide' && <AllergenGuideTab />}
      </div>
    </div>
  );
}

/** Dietary Preference & Allergy Detection: profile wizard, Safe for me browser, label scanner and allergen guide. */
export default function DietaryPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[50vh] items-center justify-center">
          <Spinner size="lg" />
        </div>
      }
    >
      <DietaryContent />
    </Suspense>
  );
}
