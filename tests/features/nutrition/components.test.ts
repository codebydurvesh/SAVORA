import * as React from 'react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import CoachCard from '@/features/nutrition/components/CoachCard';
import IngredientTable from '@/features/nutrition/components/IngredientTable';
import MacroDonut from '@/features/nutrition/components/MacroDonut';
import NutriScoreBadge, { NutriScoreBreakdown, NutriScorePill } from '@/features/nutrition/components/NutriScoreBadge';
import NutritionFactsLabel from '@/features/nutrition/components/NutritionFactsLabel';
import ProgressRings, { MiniBar } from '@/features/nutrition/components/ProgressRings';
import { analyzeText } from '@/features/nutrition/lib/analyzer';
import type { CoachResponse } from '@/features/nutrition/types';

// tsconfig uses `jsx: preserve`; esbuild then falls back to the classic runtime, which needs a global React.
(globalThis as { React?: unknown }).React = React;

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
const a = analyzeText('100 g paneer\n50 g basmati rice\n2 cups zzzfruit leaves', 2);

describe('presentational components render (server render smoke tests)', () => {
  it('NutritionFactsLabel: FDA structure, estimate wording, %DV only where FDA gives one, coverage ribbon', () => {
    const out = html(createElement(NutritionFactsLabel, { perServing: a.perServing, servingGrams: a.servingGrams, servings: a.servings, coverage: { ...a.coverage, score: 0.4 } }));
    expect(out).toContain('Nutrition Facts');
    expect(out).toContain('estimate');
    expect(out).toContain('Amount per serving');
    expect(out).toContain('% Daily Value*');
    expect(out).toContain('Total Fat');
    expect(out).toContain('Dietary Fiber');
    expect(out).toContain('not tracked');
    expect(out).toContain('Incomplete data');
    // 8 rows; protein / sugars have no % DV
    expect(out.match(/<li /g)).toHaveLength(8);
    expect((out.match(/font-bold">\d+%/g) ?? []).length).toBe(6);
  });

  it('NutritionFactsLabel scales with the portion', () => {
    const one = html(createElement(NutritionFactsLabel, { perServing: a.perServing, servingGrams: 200, servings: 2, portion: 1 }));
    const three = html(createElement(NutritionFactsLabel, { perServing: a.perServing, servingGrams: 200, servings: 2, portion: 3 }));
    const cal = (s: string) => Number(/text-4xl font-black leading-none">(\d+)</.exec(s)![1]);
    expect(cal(three)).toBeGreaterThan(cal(one) * 2.5);
  });

  it('Nutri-Score badge, pill and breakdown', () => {
    expect(html(createElement(NutriScoreBadge, { grade: 'C' }))).toContain('aria-label="Nutri-Score C"');
    expect(html(createElement(NutriScorePill, { grade: 'E' }))).toContain('Nutri-Score');
    const out = html(createElement(NutriScoreBreakdown, { result: a.nutriScore ?? analyzeText('200 g paneer', 1).nutriScore! }));
    expect(out).toContain('Energy');
    expect(out).toContain('Fibre');
  });

  it('MacroDonut shows text percentages (never colour only) and survives all-zero input', () => {
    const out = html(createElement(MacroDonut, { protein: 25, carbs: 50, fat: 10, calories: 390 }));
    expect(out).toContain('Protein 25 g');
    expect(out).toContain('aria-label="Calories from protein');
    expect(() => html(createElement(MacroDonut, { protein: 0, carbs: 0, fat: 0, calories: 0 }))).not.toThrow();
  });

  it('ProgressRings expose a text alternative and flag overshoot', () => {
    const out = html(createElement(ProgressRings, { totals: { calories: 2600, protein: 50, carbs: 100, fat: 30 }, targets: { calories: 2000, proteinG: 100, carbsG: 250, fatG: 67 } }));
    expect(out).toContain('Calories: 2600 of 2000 kcal, 600 kcal over');
    expect(out).toContain('Protein: 50 of 100 g, 50 g left');
    const bar = html(createElement(MiniBar, { label: 'Sodium', value: 2500, target: 2000, unit: 'mg', limit: true }));
    expect(bar).toContain('bg-red-500');
  });

  it('IngredientTable labels every status, including AI estimates and unknown rows', () => {
    const out = html(createElement(IngredientTable, { items: a.items }));
    expect(out).toContain('Matched');
    expect(out).toContain('No data');
    expect(html(createElement(IngredientTable, { items: [] }))).toBe('');
  });

  it('CoachCard: loading, error, not-enough-data, AI and rules-only states', () => {
    const base: CoachResponse = { insights: [{ id: 'protein', severity: 'warn', title: 'Protein is running low', detail: 'Eat more dal' }], ai: null, basedOnDays: 5, meta: { engine: 'rules', reason: 'unavailable' } };
    expect(html(createElement(CoachCard, { loading: true, error: false, loggedDays: 0 }))).toContain('Loading insights');
    expect(html(createElement(CoachCard, { loading: false, error: true, loggedDays: 5 }))).toContain('could not load');
    expect(html(createElement(CoachCard, { loading: false, error: false, loggedDays: 1 }))).toContain('at least 3 of the last 7 days');
    const rules = html(createElement(CoachCard, { data: base, loading: false, error: false, loggedDays: 5 }));
    expect(rules).toContain('Smart rules');
    expect(rules).toContain('Protein is running low');
    expect(rules).toContain('AI summary unavailable');
    const ai = html(createElement(CoachCard, { data: { ...base, ai: { headline: 'Good week', paragraph: 'Nice work.', tips: ['Add dal'] }, meta: { engine: 'ai', model: 'm' } }, loading: false, error: false, loggedDays: 5 }));
    expect(ai).toContain('Good week');
    expect(ai).toContain('>AI<');
    expect(ai).not.toContain('<script');
  });

  it('renders AI text as plain text (React escapes markup, nothing is injected as HTML)', () => {
    const evil = { headline: '<img src=x onerror=alert(1)>', paragraph: '<script>alert(1)</script> hello there', tips: ['<b>x</b>'] };
    const out = html(createElement(CoachCard, { data: { insights: [], ai: evil, basedOnDays: 4, meta: { engine: 'ai' } }, loading: false, error: false, loggedDays: 4 }));
    expect(out).not.toContain('<img');
    expect(out).not.toContain('<script');
    expect(out).toContain('&lt;script&gt;');
  });
});
