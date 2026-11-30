'use client';

import { motion } from 'framer-motion';
import { BookOpen, Calculator, ScanSearch } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useCallback, useEffect, useState } from 'react';
import { PageHeader, Spinner, Tabs } from '@/components/ui';
import AnalyzerTab from './AnalyzerTab';

// recharts only loads when the tab that needs it is opened
const CalculatorTab = dynamic(() => import('./CalculatorTab'), { ssr: false, loading: () => <Spinner size="lg" className="py-16" /> });
const LogTab = dynamic(() => import('./LogTab'), { ssr: false, loading: () => <Spinner size="lg" className="py-16" /> });

export type NutritionTabId = 'analyze' | 'calculator' | 'log';
const TAB_IDS: NutritionTabId[] = ['analyze', 'calculator', 'log'];

export function normaliseTab(v: string | undefined | null): NutritionTabId {
  return TAB_IDS.includes(v as NutritionTabId) ? (v as NutritionTabId) : 'analyze';
}

interface Props {
  initialTab?: string;
  initialRecipeId?: string;
}

export default function NutritionApp({ initialTab, initialRecipeId }: Props) {
  const [tab, setTab] = useState<NutritionTabId>(normaliseTab(initialTab));

  // a link to /nutrition?tab=... while already on the page
  useEffect(() => setTab(normaliseTab(initialTab)), [initialTab]);

  const select = useCallback((id: string) => {
    const next = normaliseTab(id);
    setTab(next);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('tab', next);
      if (next !== 'analyze') url.searchParams.delete('recipe');
      window.history.replaceState(null, '', url.toString());
    } catch {
      /* URL sync is a nicety */
    }
  }, []);

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
      <PageHeader title="Nutrition" description="Analyse any recipe, work out your daily targets and keep a food diary - with a Nutri-Score for every dish." />
      <Tabs
        className="mb-6 sm:w-fit"
        ariaLabel="Nutrition tools"
        active={tab}
        onChange={select}
        tabs={[
          { id: 'analyze', label: 'Analyzer', icon: <ScanSearch className="h-4 w-4" /> },
          { id: 'calculator', label: 'Calculator', icon: <Calculator className="h-4 w-4" /> },
          { id: 'log', label: 'Food Log', icon: <BookOpen className="h-4 w-4" /> },
        ]}
      />
      <motion.div key={tab} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }}>
        {tab === 'analyze' && <AnalyzerTab initialRecipeId={initialRecipeId} />}
        {tab === 'calculator' && <CalculatorTab />}
        {tab === 'log' && <LogTab onOpenCalculator={() => select('calculator')} />}
      </motion.div>
    </div>
  );
}
