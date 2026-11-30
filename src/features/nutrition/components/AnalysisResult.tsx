'use client';

import { motion } from 'framer-motion';
import { AlertTriangle, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, Card } from '@/components/ui';
import { scaleNutrients } from '@/lib/food/nutrients';
import { cn } from '@/lib/utils';
import type { NutritionAnalysis } from '../types';
import IngredientTable from './IngredientTable';
import LogToDiary from './LogToDiary';
import MacroDonut from './MacroDonut';
import NutriScoreBadge, { NutriScoreBreakdown } from './NutriScoreBadge';
import NutritionFactsLabel from './NutritionFactsLabel';
import ServingsScaler from './ServingsScaler';

interface Props {
  analysis: NutritionAnalysis;
  /** name used for the log entry */
  title: string;
  recipeId?: string;
  /** shown when there are unknown ingredients; omit to hide the AI button */
  onEstimateAi?: () => void;
  aiBusy?: boolean;
  /** when set the AI button is disabled and this text is the reason (e.g. "Log in to use AI") */
  aiDisabledReason?: string | null;
  className?: string;
}

function CoverageMeter({ analysis }: { analysis: NutritionAnalysis }) {
  const pct = Math.round(analysis.coverage.score * 100);
  const band = pct >= 90 ? { label: 'Complete', tone: 'bg-savora-green-500', text: 'text-savora-green-700' } : pct >= 60 ? { label: 'Approximate', tone: 'bg-amber-500', text: 'text-amber-700' } : { label: 'Incomplete', tone: 'bg-red-500', text: 'text-red-600' };
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-xs">
        <span className="font-medium text-savora-brown-600">Data coverage</span>
        <span className={cn('font-semibold', band.text)}>{pct}% - {band.label}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-savora-beige-100" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Data coverage">
        <div className={cn('h-full rounded-full transition-all', band.tone)} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** Everything the analyzer shows for one analysis: score, donut, label, breakdown, coverage, actions. */
export default function AnalysisResult({ analysis, title, recipeId, onEstimateAi, aiBusy, aiDisabledReason, className }: Props) {
  const [portion, setPortion] = useState(1);
  const a = analysis;
  const eaten = scaleNutrients(a.perServing, portion);

  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className={cn('space-y-6', className)}>
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-serif font-semibold text-savora-brown-800">Per serving</h2>
          <Badge variant={a.meta.engine === 'ai' ? 'violet' : 'beige'} title={a.meta.engine === 'ai' ? `AI estimates for ${a.meta.aiItems ?? 0} item(s)${a.meta.cached ? ' (cached)' : ''}` : 'Calculated with the built-in food database'}>
            {a.meta.engine === 'ai' ? <><Sparkles className="h-3 w-3" aria-hidden /> AI</> : 'Smart rules'}
          </Badge>
        </div>

        <div className="mt-4 grid gap-6 md:grid-cols-[auto,1fr] md:items-center">
          <MacroDonut protein={a.perServing.protein} carbs={a.perServing.carbs} fat={a.perServing.fat} calories={a.perServing.calories} size={160} />
          <div className="space-y-4">
            {a.nutriScore ? (
              <div className="flex flex-wrap items-center gap-4">
                <NutriScoreBadge grade={a.nutriScore.grade} />
                <p className="text-xs text-savora-brown-500">
                  Nutri-Score per 100 g of the finished dish.
                  <br />
                  Dish weight ~{Math.round(a.cookedGrams)} g, one serving ~{Math.round(a.servingGrams)} g.
                </p>
              </div>
            ) : (
              <p className="rounded-lg bg-savora-beige-50 p-3 text-sm text-savora-brown-500">Nutri-Score is hidden for this analysis (not enough recognised ingredients to rate it reliably).</p>
            )}
            <CoverageMeter analysis={a} />
            <ServingsScaler value={portion} onChange={setPortion} label="Servings eaten" />
          </div>
        </div>

        {a.unknown.length > 0 && onEstimateAi && (
          <div className="mt-5 flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="flex items-start gap-2 text-sm text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>
                {a.unknown.length} ingredient{a.unknown.length === 1 ? '' : 's'} not in our food database: <strong>{a.unknown.slice(0, 4).join(', ')}{a.unknown.length > 4 ? '...' : ''}</strong>
              </span>
            </p>
            <div className="shrink-0">
              <Button size="sm" variant="secondary" onClick={onEstimateAi} loading={aiBusy} disabled={!!aiDisabledReason} leftIcon={<Sparkles className="h-4 w-4" />} title={aiDisabledReason ?? undefined}>
                Estimate with AI
              </Button>
              {aiDisabledReason && <p className="mt-1 text-xs text-amber-800">{aiDisabledReason}</p>}
            </div>
          </div>
        )}
        {a.meta.aiSkipped === 'unavailable' && <p className="mt-3 text-xs text-savora-brown-500">AI is unavailable right now - showing the rule-based result.</p>}
        {a.meta.aiSkipped === 'rejected' && <p className="mt-3 text-xs text-savora-brown-500">The AI estimates did not pass our plausibility checks, so they were not used.</p>}

        {a.warnings.length > 0 && (
          <ul className="mt-4 space-y-1 text-xs text-savora-brown-500">
            {a.warnings.map((w) => (
              <li key={w}>- {w}</li>
            ))}
          </ul>
        )}

        <div className="mt-5 border-t border-savora-beige-100 pt-4">
          <LogToDiary recipeId={recipeId} perServing={a.perServing} name={title} portion={portion} />
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-[360px,1fr]">
        <div className="space-y-6">
          <NutritionFactsLabel perServing={a.perServing} servingGrams={a.servingGrams} servings={a.servings} portion={portion} coverage={a.coverage} className="mx-auto lg:mx-0" />
          {a.nutriScore && (
            <Card>
              <NutriScoreBreakdown result={a.nutriScore} />
            </Card>
          )}
        </div>
        <div className="space-y-3">
          <h3 className="text-lg font-serif font-semibold text-savora-brown-800">Ingredient breakdown</h3>
          <IngredientTable items={a.items} />
          <p className="text-xs text-savora-brown-400">
            Eating {portion} serving{portion === 1 ? '' : 's'}: {Math.round(eaten.calories)} kcal, {Math.round(eaten.protein)} g protein, {Math.round(eaten.carbs)} g carbs, {Math.round(eaten.fat)} g fat.
          </p>
        </div>
      </div>
    </motion.div>
  );
}
