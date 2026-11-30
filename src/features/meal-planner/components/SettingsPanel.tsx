'use client';

import { ChevronRight, Lightbulb, RefreshCw, Sparkles, Utensils, X } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button } from '@/components/ui';
import { ALLERGEN_IDS, DIET_IDS, type AllergenId, type DietId } from '@/lib/food/types';
import { cn } from '@/lib/utils';
import { PLANNER_DIETS, type Priority } from '../lib/config';
import { inr } from '../lib/format';
import type { PlannerForm } from '../lib/form';
import type { Feasibility } from '../types';

const PRIORITIES: { id: Priority; label: string; hint: string }[] = [
  { id: 'savings', label: 'Savings', hint: 'Spend as little as possible' },
  { id: 'balanced', label: 'Balanced', hint: 'Nutrition, cost and variety' },
  { id: 'nutrition', label: 'Nutrition', hint: 'Hit the targets first' },
];

interface Props {
  form: PlannerForm;
  onChange: (patch: Partial<PlannerForm>) => void;
  onGenerate: () => void;
  onReoptimize: () => void;
  busy: boolean;
  hasPlan: boolean;
  lockedCount: number;
  feasibility: Feasibility | null;
}

const label = (id: string) => id.replace(/_/g, ' ');

/** The settings column: diet cards (the 5 original types), budget, household, filters, priority, AI mode. */
export default function SettingsPanel({ form, onChange, onGenerate, onReoptimize, busy, hasPlan, lockedCount, feasibility }: Props) {
  const [dislike, setDislike] = useState('');
  const fasting = form.dietType === 'Fasting' || form.dietType === 'Intermittent';
  const underMin = feasibility && form.budget < feasibility.achievableMin;

  const addDislike = () => {
    const v = dislike.trim().toLowerCase().slice(0, 30);
    if (v && !form.dislikes.includes(v) && form.dislikes.length < 10) onChange({ dislikes: [...form.dislikes, v] });
    setDislike('');
  };

  return (
    <div className="card space-y-6" data-testid="settings-panel">
      <div>
        <h3 className="mb-3 text-lg font-serif font-semibold text-savora-brown-800">Select diet type</h3>
        <div className="space-y-2">
          {PLANNER_DIETS.map((diet) => (
            <button
              key={diet.id}
              type="button"
              onClick={() => onChange({ dietType: diet.id })}
              aria-pressed={form.dietType === diet.id}
              className={cn('w-full rounded-xl border-2 p-3 text-left transition-all duration-200', form.dietType === diet.id ? 'border-savora-green-500 bg-savora-green-50' : 'border-transparent bg-savora-beige-50 hover:bg-savora-beige-100')}
            >
              <div className="flex items-center justify-between">
                <div>
                  <p className={cn('font-medium', form.dietType === diet.id ? 'text-savora-green-700' : 'text-savora-brown-700')}>{diet.name}</p>
                  <p className="text-sm text-savora-brown-500">{diet.description}</p>
                </div>
                {form.dietType === diet.id && <ChevronRight className="h-5 w-5 text-savora-green-500" aria-hidden />}
              </div>
            </button>
          ))}
        </div>
        {fasting && (
          <p className="mt-2 flex gap-2 rounded-lg bg-amber-50 p-2.5 text-xs text-amber-800">
            <Lightbulb className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            A planning aid, not medical advice. Fasting is not suitable in pregnancy, with diabetes or an eating disorder - check with your doctor first.
          </p>
        )}
      </div>

      <div className="space-y-4">
        <div>
          <label htmlFor="mp-budget" className="label">Weekly budget (INR)</label>
          <div className="flex items-center gap-3">
            <input id="mp-budget" type="number" min={200} max={200000} step={50} value={form.budget} onChange={(e) => onChange({ budget: Math.max(0, Number(e.target.value)) })} className="input !w-28 !px-3 !py-2" />
            <input type="range" aria-label="Budget slider" min={300} max={15000} step={50} value={Math.min(15000, Math.max(300, form.budget))} onChange={(e) => onChange({ budget: Number(e.target.value) })} className="h-2 flex-1 accent-savora-green-500" />
          </div>
          {feasibility && (
            <p className={cn('mt-1.5 text-xs', underMin ? 'text-red-600' : 'text-savora-brown-500')}>
              {underMin ? (
                <>
                  Cheapest plan for this diet is about {inr(feasibility.achievableMin)}.{' '}
                  <button type="button" className="font-medium underline" onClick={() => onChange({ budget: feasibility.recommendedBudget })}>
                    Use {inr(feasibility.recommendedBudget)}
                  </button>
                </>
              ) : (
                <>Cheapest plan about {inr(feasibility.achievableMin)} - comfortable at {inr(feasibility.recommendedBudget)}.</>
              )}
            </p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <span className="label">Household</span>
            <div className="flex items-center overflow-hidden rounded-xl border border-savora-beige-300 bg-white">
              <button type="button" aria-label="Fewer people" className="px-3 py-2 text-savora-brown-600 hover:bg-savora-beige-100" onClick={() => onChange({ householdSize: Math.max(1, form.householdSize - 1) })}>-</button>
              <span className="flex-1 text-center text-sm font-medium" aria-live="polite">{form.householdSize} {form.householdSize === 1 ? 'person' : 'people'}</span>
              <button type="button" aria-label="More people" className="px-3 py-2 text-savora-brown-600 hover:bg-savora-beige-100" onClick={() => onChange({ householdSize: Math.min(12, form.householdSize + 1) })}>+</button>
            </div>
          </div>
          <div>
            <label htmlFor="mp-kcal" className="label">kcal / person / day</label>
            <input id="mp-kcal" type="number" min={800} max={5000} step={50} value={form.calories} onChange={(e) => onChange({ calories: Math.max(0, Number(e.target.value)) })} className="input !px-3 !py-2" />
          </div>
        </div>

        <div>
          <label htmlFor="mp-week" className="label">Week starting</label>
          <input id="mp-week" type="date" value={form.weekStart} onChange={(e) => e.target.value && onChange({ weekStart: e.target.value })} className="input !px-3 !py-2" />
        </div>
      </div>

      <div className="space-y-3">
        <div>
          <label htmlFor="mp-diet-filter" className="label">Diet filter</label>
          <select id="mp-diet-filter" value={form.dietFilter} onChange={(e) => onChange({ dietFilter: e.target.value as DietId | 'none' })} className="input !px-3 !py-2">
            <option value="none">No restriction</option>
            {DIET_IDS.map((d) => (
              <option key={d} value={d}>{label(d)}</option>
            ))}
          </select>
        </div>
        <div>
          <span className="label">Allergens to avoid</span>
          <div className="mb-2 flex flex-wrap gap-1.5">
            {form.allergens.map((a) => (
              <Badge key={a} variant="red" className="gap-1">
                {label(a)}
                <button type="button" aria-label={`Remove ${a}`} onClick={() => onChange({ allergens: form.allergens.filter((x) => x !== a) })}><X className="h-3 w-3" /></button>
              </Badge>
            ))}
            {form.allergens.length === 0 && <span className="text-xs text-savora-brown-400">None selected</span>}
          </div>
          <select aria-label="Add an allergen" value="" onChange={(e) => e.target.value && onChange({ allergens: [...new Set([...form.allergens, e.target.value as AllergenId])] })} className="input !px-3 !py-2 text-sm">
            <option value="">+ Add allergen</option>
            {ALLERGEN_IDS.filter((a) => !form.allergens.includes(a)).map((a) => (
              <option key={a} value={a}>{label(a)}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="mp-dislike" className="label">Dislikes</label>
          <div className="mb-2 flex flex-wrap gap-1.5">
            {form.dislikes.map((d) => (
              <Badge key={d} variant="beige" className="gap-1">
                {d}
                <button type="button" aria-label={`Remove ${d}`} onClick={() => onChange({ dislikes: form.dislikes.filter((x) => x !== d) })}><X className="h-3 w-3" /></button>
              </Badge>
            ))}
          </div>
          <input id="mp-dislike" value={dislike} maxLength={30} placeholder="e.g. mushroom, press Enter" onChange={(e) => setDislike(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addDislike())} className="input !px-3 !py-2 text-sm" />
        </div>
        <div>
          <label htmlFor="mp-cook" className="label">Max cooking time</label>
          <select id="mp-cook" value={form.maxCook} onChange={(e) => onChange({ maxCook: Number(e.target.value) })} className="input !px-3 !py-2">
            <option value={0}>No limit</option>
            <option value={30}>30 minutes</option>
            <option value={45}>45 minutes</option>
            <option value={60}>60 minutes</option>
          </select>
        </div>
      </div>

      <div className="space-y-3">
        <div>
          <span className="label">Optimise for</span>
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-savora-beige-100 p-1" role="radiogroup" aria-label="Optimisation priority">
            {PRIORITIES.map((p) => (
              <button key={p.id} type="button" role="radio" aria-checked={form.priority === p.id} title={p.hint} onClick={() => onChange({ priority: p.id })} className={cn('rounded-lg px-2 py-1.5 text-sm font-medium transition-colors', form.priority === p.id ? 'bg-white text-savora-green-700 shadow-soft' : 'text-savora-brown-500')}>
                {p.label}
              </button>
            ))}
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm text-savora-brown-700">
          <input type="checkbox" checked={form.usePantry} onChange={(e) => onChange({ usePantry: e.target.checked })} className="h-4 w-4 accent-savora-green-500" />
          Use what is in my pantry (free, earliest expiry first)
        </label>
        <label className="flex items-center gap-2 text-sm text-savora-brown-700">
          <input type="checkbox" checked={form.snack} onChange={(e) => onChange({ snack: e.target.checked })} className="h-4 w-4 accent-savora-green-500" />
          Add a daily snack (4 meals)
        </label>
      </div>

      <div>
        <span className="label">Planner</span>
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-savora-beige-100 p-1" role="radiogroup" aria-label="Planner engine">
          <button type="button" role="radio" aria-checked={form.mode === 'optimizer'} onClick={() => onChange({ mode: 'optimizer' })} className={cn('flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-medium', form.mode === 'optimizer' ? 'bg-white text-savora-green-700 shadow-soft' : 'text-savora-brown-500')}>
            <Utensils className="h-4 w-4" aria-hidden /> Optimiser
          </button>
          <button type="button" role="radio" aria-checked={form.mode === 'ai'} onClick={() => onChange({ mode: 'ai' })} className={cn('flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-sm font-medium', form.mode === 'ai' ? 'bg-white text-violet-700 shadow-soft' : 'text-savora-brown-500')}>
            <Sparkles className="h-4 w-4" aria-hidden /> AI themed
          </button>
        </div>
        {form.mode === 'ai' && (
          <div className="mt-2">
            <label htmlFor="mp-theme" className="sr-only">Theme</label>
            <input id="mp-theme" value={form.theme} maxLength={80} placeholder="Theme, e.g. cosy South Indian week" onChange={(e) => onChange({ theme: e.target.value })} className="input !px-3 !py-2 text-sm" />
            <p className="mt-1 text-xs text-savora-brown-400">The AI only picks from real recipes; the optimiser then fits your budget. Falls back to Smart rules if AI is unavailable.</p>
          </div>
        )}
      </div>

      <div className="space-y-2">
        <Button className="w-full" onClick={onGenerate} loading={busy} data-testid="generate-btn" leftIcon={<Utensils className="h-4 w-4" />}>
          {hasPlan ? 'Generate a new plan' : 'Generate plan'}
        </Button>
        {hasPlan && (
          <Button variant="outline" className="w-full" onClick={onReoptimize} disabled={busy} data-testid="reoptimize-btn" leftIcon={<RefreshCw className="h-4 w-4" />}>
            Re-optimise unlocked{lockedCount ? ` (${lockedCount} locked)` : ''}
          </Button>
        )}
      </div>
    </div>
  );
}
