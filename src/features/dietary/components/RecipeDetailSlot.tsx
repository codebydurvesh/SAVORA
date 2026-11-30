'use client';

import { motion } from 'framer-motion';
import { ChevronDown, Info, RefreshCw, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Badge, Card, buttonClasses } from '@/components/ui';
import { useAuth } from '@/contexts/AuthContext';
import { cn } from '@/lib/utils';
import type { RecipeDTO } from '@/types/recipe';
import { ALLERGEN_IDS, ALLERGEN_META, DIET_META, DIET_ORDER, intoleranceLabel } from '../data/allergen-meta';
import { useRecipeSafety } from '../hooks/useRecipeSafety';
import { isPristine } from '../lib/profile';
import type { AllergenFinding, SafetyReport, SafetyWarning } from '../types';
import { AllergenIcon, Chip, Disclaimer, LayerChip, LevelBadge, ScoreRing, Skeleton, VerdictBadge } from './ui';

const SEVERITY_STYLE: Record<SafetyWarning['severity'], string> = {
  danger: 'border-red-200 bg-red-50 text-red-800',
  warning: 'border-amber-200 bg-amber-50 text-amber-900',
  info: 'border-savora-beige-200 bg-savora-beige-50 text-savora-brown-700',
};

function AllergenTable({ findings, mine }: { findings: AllergenFinding[]; mine: Set<string> }) {
  return (
    <ul className="grid gap-2 sm:grid-cols-2" aria-label="Allergen check">
      {ALLERGEN_IDS.map((id) => {
        const f = findings.filter((x) => x.allergen === id).sort((a, b) => b.confidence - a.confidence)[0];
        return (
          <li key={id} className={cn('flex items-start gap-2 rounded-xl border px-3 py-2 text-sm', f ? (mine.has(id) ? 'border-red-200 bg-red-50' : 'border-amber-200 bg-amber-50/60') : 'border-savora-beige-200 bg-white')}>
            <AllergenIcon id={id} className={cn('mt-0.5 text-lg', !f && 'opacity-40 grayscale')} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-savora-brown-800">{ALLERGEN_META[id].label}</span>
                {f ? <LevelBadge level={f.level} confidence={f.confidence} /> : <span className="text-xs text-savora-brown-400">none found</span>}
              </div>
              {f && (
                <p className="mt-0.5 text-xs text-savora-brown-600">
                  &ldquo;{f.ingredient}&rdquo; <LayerChip layer={f.evidence[0]?.layer ?? 'catalog'} />
                </p>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function ReportBody({ report, recipeId }: { report: SafetyReport; recipeId: string }) {
  const [open, setOpen] = useState(false);
  const mine = new Set(report.profileMatches.map((f) => f.allergen as string));
  return (
    <div className="space-y-5">
      {report.personal ? (
        <div className="flex flex-wrap items-center gap-4">
          <ScoreRing score={report.score} verdict={report.verdict} size={72} />
          <div className="min-w-0 flex-1">
            <VerdictBadge verdict={report.verdict} />
            <p className="mt-1 text-sm text-savora-brown-600" role="status">
              {report.warnings.length === 0 ? 'Nothing in this recipe conflicts with your profile.' : report.top}
            </p>
            {report.diet.required && (
              <p className="mt-1 text-xs text-savora-brown-400">
                Diet: {DIET_META[report.diet.required].label} {report.diet.compliant ? '- matches' : '- does not match'}
              </p>
            )}
          </div>
          {report.reliability !== 'high' && (
            <Badge variant="beige" title="Share of ingredients the engine recognised">
              <Info className="h-3 w-3" aria-hidden /> {report.reliability === 'low' ? 'Low' : 'Medium'} confidence
            </Badge>
          )}
        </div>
      ) : (
        <p className="text-sm text-savora-brown-600">
          <Link href="/login" className="link">
            Log in
          </Link>{' '}
          and set your profile to get a personal safety score.
        </p>
      )}

      {report.warnings.length > 0 && (
        <ul className="space-y-2" aria-label="Warnings for you">
          {report.warnings.map((w, i) => (
            <li key={`${w.kind}-${w.ingredient}-${i}`} className={cn('rounded-xl border px-3 py-2 text-sm', SEVERITY_STYLE[w.severity])}>
              {w.message}
            </li>
          ))}
        </ul>
      )}

      {report.suggestions.length > 0 && (
        <div>
          <h4 className="mb-2 text-sm font-semibold text-savora-brown-700">Safer swaps</h4>
          <ul className="space-y-1.5 text-sm text-savora-brown-600">
            {report.suggestions.map((s) => (
              <li key={s.ingredient} className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-medium text-savora-brown-800">{s.ingredient}</span>
                <span aria-hidden>&rarr;</span>
                <span>{s.swap}</span>
                <Link href={`/substitutions?ingredient=${encodeURIComponent(s.ingredient)}&recipeId=${recipeId}`} className="link text-xs">
                  Find a substitute
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div>
        <h4 className="mb-2 text-sm font-semibold text-savora-brown-700">Allergens in this recipe</h4>
        <AllergenTable findings={report.allergens} mine={mine} />
      </div>

      <div>
        <h4 className="mb-2 text-sm font-semibold text-savora-brown-700">Suits these diets</h4>
        <div className="flex flex-wrap gap-1.5">
          {DIET_ORDER.filter((d) => report.satisfiesDiets.includes(d)).map((d) => (
            <Chip key={d} tone="green">
              {DIET_META[d].label}
            </Chip>
          ))}
          {report.satisfiesDiets.length === 0 && <span className="text-sm text-savora-brown-400">None of the 11 tracked diets.</span>}
        </div>
      </div>

      {report.personal && report.breakdown.length > 0 && (
        <div>
          <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex items-center gap-1 text-sm font-medium text-savora-green-700 hover:underline">
            Why this score? <ChevronDown className={cn('h-4 w-4 transition-transform', open && 'rotate-180')} aria-hidden />
          </button>
          {open && (
            <ul className="mt-2 space-y-1.5">
              {report.breakdown.map((b) => (
                <li key={b.label} className="text-sm">
                  <div className="flex justify-between text-savora-brown-600">
                    <span>{b.label}</span>
                    <span className="font-medium text-red-600">{b.delta}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-savora-beige-100">
                    <div className="h-1.5 rounded-full bg-red-400" style={{ width: `${Math.min(100, Math.abs(b.delta))}%` }} />
                  </div>
                </li>
              ))}
              <li className="flex justify-between border-t border-savora-beige-200 pt-1.5 text-sm font-semibold text-savora-brown-800">
                <span>Score</span>
                <span>{report.score}/100</span>
              </li>
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Smart-tools card: dietary safety of this recipe for the signed-in user (score ring, named warnings, 14-allergen table, swaps,
 * suitable diets, score breakdown). Guests get no request: they see the stored allergen / diet tags and a log-in prompt.
 */
export default function RecipeDetailSlot({ recipe }: { recipe: RecipeDTO }) {
  const { user } = useAuth();
  const { report, loading, error, retry, guest } = useRecipeSafety(recipe._id);

  if (!recipe.ingredients?.length) return null;

  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
      <Card aria-labelledby="dietary-safety-heading">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h3 id="dietary-safety-heading" className="flex items-center gap-2 text-lg font-serif font-semibold text-savora-brown-800">
            <ShieldCheck className="h-5 w-5 text-savora-green-600" aria-hidden /> Dietary safety
          </h3>
          {user && isPristine(user.profile) && (
            <Link href="/dietary" className={buttonClasses('ghost', 'sm')}>
              Set my profile
            </Link>
          )}
        </div>

        {guest ? (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {(recipe.allergens ?? []).length > 0 ? (
                (recipe.allergens ?? []).map((a) => (
                  <Chip key={a} tone="amber">
                    <AllergenIcon id={a} /> {ALLERGEN_META[a].label}
                  </Chip>
                ))
              ) : (
                <span className="text-sm text-savora-brown-500">No major allergens detected.</span>
              )}
            </div>
            {(recipe.dietTags ?? []).length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {DIET_ORDER.filter((d) => recipe.dietTags?.includes(d)).map((d) => (
                  <Chip key={d} tone="green">
                    {DIET_META[d].label}
                  </Chip>
                ))}
              </div>
            )}
            <p className="text-sm text-savora-brown-600">
              <Link href={`/login?next=${encodeURIComponent(`/recipes/${recipe._id}`)}`} className="link">
                Log in
              </Link>{' '}
              to see your personal safety score and warnings.
            </p>
          </div>
        ) : loading ? (
          <div className="space-y-3" role="status" aria-label="Checking this recipe">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-10 w-3/4" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : error || !report ? (
          <div className="flex flex-wrap items-center gap-3 text-sm text-savora-brown-600" role="alert">
            Could not check this recipe right now.
            <button type="button" onClick={() => retry()} className={buttonClasses('outline', 'sm')}>
              <RefreshCw className="mr-1.5 h-4 w-4" aria-hidden /> Retry
            </button>
          </div>
        ) : (
          <ReportBody report={report} recipeId={recipe._id} />
        )}
        <Disclaimer className="mt-4" />
        {user && user.profile.intolerances?.length > 0 && !loading && report && (
          <p className="mt-1 text-xs text-savora-brown-400">Intolerances ({user.profile.intolerances.map(intoleranceLabel).join(', ')}) lower the score but never block a recipe.</p>
        )}
      </Card>
    </motion.div>
  );
}
