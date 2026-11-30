import * as React from 'react';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import AisleSection from '@/features/shopping-list/components/AisleSection';
import ItemRow from '@/features/shopping-list/components/ItemRow';
import ListSkeleton from '@/features/shopping-list/components/ListSkeleton';
import PrintableList from '@/features/shopping-list/components/PrintableList';
import SummaryPanel from '@/features/shopping-list/components/SummaryPanel';
import { groupByAisle } from '@/features/shopping-list/lib/aisles';
import type { ShoppingItemDTO, ShoppingListDTO } from '@/features/shopping-list/types';

// tsconfig has `jsx: preserve`, so under vitest the component files use the classic JSX runtime and need React in scope
(globalThis as { React?: unknown }).React = React;

const noop = vi.fn();
const item = (over: Partial<ShoppingItemDTO>): ShoppingItemDTO => ({
  _id: Math.random().toString(16).slice(2, 26).padEnd(24, '0'),
  key: 'onion',
  name: 'Onion',
  foodId: 'onion',
  quantity: 480,
  unit: 'g',
  aisle: 'Produce',
  estimatedCost: 24,
  checked: false,
  inPantry: false,
  addedBy: 'auto',
  grossQty: 480,
  pantryQty: 0,
  pantryValue: 0,
  pantryUse: [],
  pack: { label: '~500 g loose', size: 50, count: 10, loose: true, bought: 500, leftover: 20 },
  priceSource: 'estimate',
  estimated: false,
  unquantified: false,
  optional: false,
  sources: [{ title: 'Dal Tadka', qty: 480 }],
  prep: ['chopped'],
  movedToPantry: false,
  ...over,
});

const list = (items: ShoppingItemDTO[], over: Partial<ShoppingListDTO> = {}): ShoppingListDTO => ({
  _id: 'l1',
  name: 'Weekend & <b>stuff</b>',
  source: { type: 'recipes' },
  items,
  totals: { estimatedCost: 1200, itemCount: items.filter((i) => !i.inPantry).length, checkedCount: 1, neededCost: 1100, pantrySavings: 80, wasteCost: 100, unpricedCount: 1 },
  status: 'active',
  budget: 1000,
  servings: [{ recipe: 'r', title: 'Dal Tadka', servings: 4 }],
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...over,
});

const row = { shopMode: false, inCart: false, onToggle: noop, onNotes: async () => {}, onQuantity: async () => {}, onDelete: noop };
const render = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

describe('shopping-list components (server render smoke)', () => {
  it('ItemRow shows the buy label, price, a labelled checkbox and badges', () => {
    const html = render(h('ul', null, h(ItemRow, { ...row, item: item({ addedBy: 'ai', optional: true, estimated: true }) })));
    expect(html).toContain('Onion');
    expect(html).toContain('~500 g loose');
    expect(html).toContain('role="checkbox"');
    expect(html).toContain('aria-checked="false"');
    expect(html).toContain('Check off Onion');
    expect(html).toContain('optional');
    expect(html).toMatch(/₹\s?24/);
  });

  it('ItemRow shows checked, in-pantry, unpriced and "to taste" states', () => {
    expect(render(h('ul', null, h(ItemRow, { ...row, item: item({ checked: true }) })))).toContain('aria-checked="true"');
    const pantry = render(h('ul', null, h(ItemRow, { ...row, item: item({ inPantry: true, pantryQty: 480, pantryUse: [{ item: 'p', name: 'Onion', qty: 480, expiresAt: new Date(Date.now() + 3 * 86_400_000).toISOString() }] }) })));
    expect(pantry).toContain('You have 480 g');
    expect(pantry).not.toContain('role="checkbox"');
    expect(render(h('ul', null, h(ItemRow, { ...row, item: item({ estimatedCost: 0, priceSource: 'none' }) })))).toContain('price ?');
    expect(render(h('ul', null, h(ItemRow, { ...row, item: item({ unquantified: true, quantity: 0, estimatedCost: 0, name: 'Salt', pack: undefined }) })))).toContain('to taste');
  });

  it('ItemRow escapes hostile names (no raw HTML from user content)', () => {
    const html = render(h('ul', null, h(ItemRow, { ...row, item: item({ name: '<img src=x onerror=alert(1)>', notes: '<script>x</script>' }) })));
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<script>x');
    expect(html).toContain('&lt;img');
  });

  it('AisleSection shows the aisle name, progress and a check-all shortcut', () => {
    const items = [item({ name: 'Onion', checked: true }), item({ name: 'Tomato', key: 'tomato' })];
    const group = groupByAisle(items)[0];
    const html = render(h(AisleSection, { ...row, group, cartIds: new Set<string>(), onCheckAisle: noop }));
    expect(html).toContain('Produce');
    expect(html).toContain('1/2');
    expect(html).toContain('Check all');
    expect(html).toContain('aria-valuenow="50"');
  });

  it('SummaryPanel shows the estimate, per-serving cost, over-budget warning, pantry savings and calibration', () => {
    const l = list([item({ estimatedCost: 700, name: 'Paneer' }), item({ estimatedCost: 500, name: 'Rice', key: 'rice' })]);
    const html = render(h(SummaryPanel, { list: l, onSetBudget: async () => {}, calibration: { factor: 1.1, n: 4 } }));
    expect(html).toMatch(/₹1,200/);
    expect(html).toContain('per serving');
    expect(html).toMatch(/over your/);
    expect(html).toContain('Your pantry saved you');
    expect(html).toContain('1 item without a price');
    expect(html).toContain('You usually pay about');
    expect(html).toContain('1 of 2 bought');
  });

  it('SummaryPanel without a budget offers to set one', () => {
    const html = render(h(SummaryPanel, { list: list([item({})], { budget: undefined }), onSetBudget: async () => {} }));
    expect(html).toContain('Set a budget');
    expect(html).toContain('No budget set.');
  });

  it('PrintableList prints aisle groups and staples but not pantry items, escaping the title', () => {
    const items = [item({ name: 'Onion' }), item({ name: 'Salt', unquantified: true, aisle: 'Spices & Masalas' }), item({ name: 'Rice', inPantry: true, aisle: 'Grains & Pulses' })];
    const html = render(h(PrintableList, { list: list(items) }));
    expect(html).toContain('id="sl-print"');
    expect(html).toContain('Onion');
    expect(html).toContain('Check your staples');
    expect(html).not.toContain('Rice');
    expect(html).toContain('&lt;b&gt;stuff');
    expect(html).toContain('@media print');
  });

  it('ListSkeleton is an accessible busy region', () => {
    expect(render(h(ListSkeleton))).toContain('aria-busy="true"');
  });
});
