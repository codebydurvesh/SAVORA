import * as React from 'react';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ToastProvider } from '@/components/ui';
import { AuthProvider } from '@/contexts/AuthContext';
import AnalysisResult from '@/features/nutrition/components/AnalysisResult';
import AnalyzerTab from '@/features/nutrition/components/AnalyzerTab';
import CalculatorTab from '@/features/nutrition/components/CalculatorTab';
import LogTab from '@/features/nutrition/components/LogTab';
import NutritionApp from '@/features/nutrition/components/NutritionApp';
import RecipeCardBadges from '@/features/nutrition/components/RecipeCardBadges';
import RecipeDetailSlot from '@/features/nutrition/components/RecipeDetailSlot';
import TrendChart from '@/features/nutrition/components/TrendChart';
import { analyzeText } from '@/features/nutrition/lib/analyzer';
import { buildSeries, fillDays } from '@/features/nutrition/lib/log-stats';
import type { RecipeDTO } from '@/types/recipe';

// tsconfig uses `jsx: preserve`; esbuild then falls back to the classic runtime, which needs a global React.
(globalThis as { React?: unknown }).React = React;

/** Server-renders inside the real providers (effects do not run: this checks first-paint states and render-time crashes). */
const page = (el: ReactElement) =>
  renderToStaticMarkup(createElement(ToastProvider, null, createElement(AuthProvider, null, el)))
    // the (empty) toast region is always rendered by the provider
    .replace(/<div class="pointer-events-none fixed[^>]*><\/div>/, '');

const zero = { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0, saturatedFat: 0, cholesterol: 0 };
const recipe = {
  _id: '64b64b64b64b64b64b64b64b',
  title: 'Test Dal',
  servings: 2,
  category: 'Lunch',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ingredients: [
    { name: 'Toor dal', quantity: '1 cup' },
    { name: 'Onion', quantity: '1 large' },
  ],
  nutrition: { perServing: { ...zero, calories: 321, protein: 15, carbs: 50, fat: 6 }, total: zero, coverage: 1, computedAt: '2026-01-01T00:00:00.000Z' },
} as unknown as RecipeDTO;

describe('first paint of every tab / slot (loading + empty states render without crashing)', () => {
  it('Analyzer tab: empty state, example chips and the paste form', () => {
    const out = page(createElement(AnalyzerTab, {}));
    expect(out).toContain('Paste ingredients');
    expect(out).toContain('From a recipe');
    expect(out).toContain('See what is really in your meal');
    expect(out).toContain('Dal tadka');
  });

  it('Analyzer tab opened from a recipe deep link starts in recipe mode', () => {
    const out = page(createElement(AnalyzerTab, { initialRecipeId: '64b64b64b64b64b64b64b64b' }));
    expect(out).toContain('Search SAVORA recipes');
  });

  it('Calculator tab renders the form and the live result with the default numbers', () => {
    const out = page(createElement(CalculatorTab));
    expect(out).toContain('About you');
    expect(out).toContain('Your daily calorie target');
    expect(out).toContain('Mifflin-St Jeor');
    expect(out).toContain('Harris-Benedict');
    expect(out).toContain('Healthy range');
    expect(out).toContain('Log in to save');
    expect(out).toContain('not medical advice');
  });

  it('Log tab shows a loading spinner until the local date and the session are known', () => {
    expect(page(createElement(LogTab, { onOpenCalculator: () => undefined }))).toContain('Loading your log');
  });

  it('NutritionApp renders the header, the three tabs and the analyzer', () => {
    const out = page(createElement(NutritionApp, { initialTab: 'analyze' }));
    expect(out).toContain('Nutrition');
    expect(out).toContain('Analyzer');
    expect(out).toContain('Calculator');
    expect(out).toContain('Food Log');
    expect(out).toContain('Paste ingredients');
    // unknown / hostile tab values fall back to the analyzer
    expect(page(createElement(NutritionApp, { initialTab: '<script>' }))).toContain('Paste ingredients');
  });

  it('Recipe detail slot: instant placeholder from the stored nutrition, hidden without ingredients', () => {
    const out = page(createElement(RecipeDetailSlot, { recipe }));
    expect(out).toContain('Nutrition');
    expect(out).toContain('321');
    expect(out).toContain('kcal per serving');
    expect(out).toContain('Open in the analyzer');
    expect(page(createElement(RecipeDetailSlot, { recipe: { ...recipe, ingredients: [] } as unknown as RecipeDTO }))).toBe('');
  });

  it('Recipe card badges: kcal pill from the stored nutrition, nothing when there is no data', () => {
    expect(page(createElement(RecipeCardBadges, { recipe }))).toContain('321 kcal');
    expect(page(createElement(RecipeCardBadges, { recipe: { ...recipe, nutrition: undefined } as unknown as RecipeDTO }))).toBe('');
  });
});

describe('AnalysisResult', () => {
  it('shows the hero, label, breakdown and the AI button only when something is unknown', () => {
    const withUnknown = analyzeText('100 g paneer\n150 g zzzfruit leaves', 2);
    const out = page(createElement(AnalysisResult, { analysis: withUnknown, title: 'x', onEstimateAi: () => undefined, aiDisabledReason: 'Log in to use AI estimates' }));
    expect(out).toContain('Per serving');
    expect(out).toContain('Smart rules');
    expect(out).toContain('Nutrition Facts');
    expect(out).toContain('Ingredient breakdown');
    expect(out).toContain('Estimate with AI');
    expect(out).toContain('Log in to use AI estimates');
    expect(out).toContain('Nutri-Score is hidden');

    const clean = analyzeText('100 g paneer\n50 g basmati rice', 2);
    const out2 = page(createElement(AnalysisResult, { analysis: clean, title: 'x', onEstimateAi: () => undefined }));
    expect(out2).not.toContain('Estimate with AI');
    expect(out2).toContain('aria-label="Nutri-Score');
  });

  it('shows the AI badge and the unavailable notice', () => {
    const ai = { ...analyzeText('100 g paneer', 1), meta: { engine: 'ai' as const, aiItems: 1 } };
    expect(page(createElement(AnalysisResult, { analysis: ai, title: 'x' }))).toMatch(/AI<\/span>/);
    const down = { ...analyzeText('100 g paneer', 1), meta: { engine: 'rules' as const, aiSkipped: 'unavailable' as const } };
    expect(page(createElement(AnalysisResult, { analysis: down, title: 'x' }))).toContain('AI is unavailable right now');
  });
});

describe('TrendChart', () => {
  it('renders the accessible chart wrapper, legend and the table alternative', () => {
    const days = buildSeries(
      fillDays([{ date: '2026-03-10', meal: 'lunch', count: 1, nutrients: { ...zero, calories: 1900 } }], '2026-03-10', 7),
      2000
    );
    const out = renderToStaticMarkup(createElement(TrendChart, { days, target: 2000 }));
    expect(out).toContain('Daily calories for the last 7 days against a target of 2000 kcal');
    expect(out).toContain('View as table');
    expect(out).toContain('On target');
    expect(out.match(/<tr/g)!.length).toBe(8); // header + 7 days
  });
});
