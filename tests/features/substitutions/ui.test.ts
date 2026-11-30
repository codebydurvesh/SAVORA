/**
 * Render smoke tests for the presentational components (server-side render, no browser): they must render real engine
 * output without throwing and expose the accessible labels the UI promises.
 */
import React, { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import DeltaCards from '@/features/substitutions/components/DeltaCards';
import EgoGraph from '@/features/substitutions/components/EgoGraph';
import ImpactMeter from '@/features/substitutions/components/ImpactMeter';
import ScoreRing from '@/features/substitutions/components/ScoreRing';
import SubstituteCard from '@/features/substitutions/components/SubstituteCard';
import SwapDiffRow from '@/features/substitutions/components/SwapDiffRow';
import { EngineBadge } from '@/features/substitutions/components/ui';
import { runSubstitution } from '@/features/substitutions/lib/engine';
import { NO_CONSTRAINTS } from '@/features/substitutions/lib/safety';
import { planTransform } from '@/features/substitutions/lib/transform';

// the project's tsconfig uses `jsx: preserve`, so esbuild compiles component files with the classic runtime in vitest
(globalThis as { React?: unknown }).React = React;

const result = runSubstitution({
  text: 'butter',
  qty: '1 cup',
  context: 'baking',
  reason: 'any',
  limit: 8,
  maxHops: 2,
  constraints: NO_CONSTRAINTS,
  pantry: new Map([['ghee', { name: 'Ghee', grams: 300, expiresInDays: 2 }]]),
  community: null,
});

describe('presentational components', () => {
  it('ScoreRing and ImpactMeter expose text alternatives (colour is never the only signal)', () => {
    expect(renderToStaticMarkup(h(ScoreRing, { score: 87 }))).toContain('aria-label="Match score 87 out of 100"');
    const meter = renderToStaticMarkup(h(ImpactMeter, { label: 'Flavour', level: 2 }));
    expect(meter).toContain('Flavour impact: noticeable, 2 of 3');
    expect(meter).toContain('Noticeable');
    expect(renderToStaticMarkup(h(ImpactMeter, { label: 'Texture', level: 9 }))).toContain('3 of 3');
  });

  it('EngineBadge shows provenance', () => {
    expect(renderToStaticMarkup(h(EngineBadge, { engine: 'rules' }))).toContain('Smart rules');
    expect(renderToStaticMarkup(h(EngineBadge, { engine: 'ai' }))).toContain('AI');
  });

  it('SubstituteCard renders name, scaled quantity, pantry badge, impact meters and the why toggle', () => {
    const ghee = result.substitutes.find((s) => s.id === 'ghee')!;
    const html = renderToStaticMarkup(h(SubstituteCard, { item: ghee, sourceName: 'Butter', context: 'baking', canVote: true, onVote: () => undefined, qtyLabel: '1 cup' }));
    expect(html).toContain('Ghee');
    expect(html).toContain('In pantry');
    expect(html).toContain('use soon');
    expect(html).toContain('3/4 cup');
    expect(html).toContain('Flavour impact');
    expect(html).toContain('Why it works');
    expect(html).toContain('aria-label="Rate this swap"');
    expect(html).toContain('contains milk');
    // AI suggestions cannot be voted on, and 2-step swaps are labelled
    const aiItem = { ...ghee, source: 'ai' as const, hops: 2 as const, path: ['Butter', 'Mid', 'Ghee'] };
    const aiHtml = renderToStaticMarkup(h(SubstituteCard, { item: aiItem, sourceName: 'Butter', context: 'baking', canVote: true, onVote: () => undefined }));
    expect(aiHtml).not.toContain('Rate this swap');
    expect(aiHtml).toContain('2-step swap');
    expect(aiHtml).toContain('via Mid');
  });

  it('EgoGraph draws the source, direct and 2-step substitutes (and nothing for an empty list)', () => {
    const html = renderToStaticMarkup(h(EgoGraph, { source: 'Butter', items: result.substitutes }));
    expect(html).toContain('Knowledge graph');
    expect(html).toContain('Butter');
    expect(html).toContain('<circle');
    expect(html).toContain('Ghee');
    expect(renderToStaticMarkup(h(EgoGraph, { source: 'Butter', items: [] }))).toBe('');
  });

  it('transformer pieces render a real plan: before/after cards, diff rows with alternatives', () => {
    const { dto } = planTransform({
      recipe: {
        id: 'r',
        title: 'Pancakes',
        servings: 4,
        category: 'Breakfast',
        ingredients: [
          { name: 'Milk', quantity: '1.5 cups' },
          { name: 'Eggs', quantity: '2 large' },
          { name: 'Butter', quantity: '4 tbsp' },
        ],
        steps: [{ stepNumber: 1, instruction: 'Whisk milk, eggs and butter.' }],
      },
      goals: ['vegan'],
      picks: [],
      constraints: NO_CONSTRAINTS,
      pantry: null,
      community: null,
    });
    const cards = renderToStaticMarkup(h(DeltaCards, { result: dto }));
    expect(cards).toContain('Calories / serving');
    expect(cards).toContain('Protein / serving');
    expect(cards).toContain('Cost / serving');
    expect(cards).toContain('now vegan');
    expect(cards).toContain('no egg');
    const egg = dto.swaps.find((s) => s.original.name === 'Eggs')!;
    const row = renderToStaticMarkup(h('ul', null, h(SwapDiffRow, { swap: egg, onChoose: () => undefined })));
    expect(row).toContain('Eggs');
    expect(row).toContain('Change the swap for Eggs');
    expect(row).toContain(egg.substitute.display);
    expect(row).toContain('Alternatives');
  });
});
