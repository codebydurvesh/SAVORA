/**
 * Regressions found by the live QA pass against the real app: false-positive fuzzy matches, a dried herb mistaken for the
 * fresh one, and a per-piece weight that was off by 3x.
 */
import { describe, expect, it } from 'vitest';
import { findFood, getFoodById, parseIngredientLine } from '@/lib/food';

const id = (name: string) => findFood(name)?.id ?? null;

describe('fuzzy lookup does not invent matches (QA: "Haldiram bhujia" -> sweet corn)', () => {
  it('resolves bhujia / sev / namkeen to the snack, never to sweet corn', () => {
    for (const n of ['Haldiram bhujia', 'bhujia', 'Aloo Bhujia', 'Haldiram sev', 'bhujia sev', 'namkeen']) {
      expect(id(n), n).toBe('namkeen');
    }
    expect(id('Haldiram bhujia')).not.toBe('sweet_corn');
  });

  it('tags the snack conservatively (peanuts + gluten) and files it under snacks', () => {
    const f = getFoodById('namkeen')!;
    expect(f.allergens).toEqual(expect.arrayContaining(['peanuts', 'gluten']));
    expect(f.containsGluten).toBe(true);
    expect(f.aisle).toBe('Snacks & Beverages');
  });

  it('a 6-letter unknown word that is 2 edits from a catalogue word is a miss, not a fuzzy hit', () => {
    // "bhuija" is 2 substitutions from "bhutta" (sweet corn): was a hit before the edit budget was tightened
    expect(id('bhuija')).toBeNull();
  });

  it('still corrects genuine one-edit typos and longer two-edit typos', () => {
    expect(id('panner')).toBe('paneer');
    expect(id('brocoli')).toBe('broccoli');
    expect(id('cinamon')).toBe('cinnamon');
    expect(id('tomatoe')).toBe('tomato');
  });
});

describe('kasuri methi is the DRIED herb, not fresh fenugreek (QA)', () => {
  it('maps both spellings of dried fenugreek leaves to its own item', () => {
    expect(id('kasuri methi')).toBe('kasuri_methi');
    expect(id('Kasoori Methi')).toBe('kasuri_methi');
    expect(id('dried fenugreek leaves')).toBe('kasuri_methi');
  });

  it('keeps fresh methi on the fresh-leaf item', () => {
    expect(id('methi')).toBe('fenugreek_leaves');
    expect(id('fresh methi leaves')).toBe('fenugreek_leaves');
  });

  it('is a spice-aisle item with a light spoon weight and a long pantry life', () => {
    const k = getFoodById('kasuri_methi')!;
    expect(k.category).toBe('spice_herb');
    expect(k.aisle).toBe('Spices & Masalas');
    expect(k.gramsPerUnit?.tbsp).toBeGreaterThanOrEqual(1);
    expect(k.gramsPerUnit?.tbsp).toBeLessThanOrEqual(2);
    expect(k.shelfLifeDays.pantry).toBeGreaterThanOrEqual(365);
    // dried leaves are far denser than the fresh vegetable
    expect(k.per100g.calories).toBeGreaterThan(getFoodById('fenugreek_leaves')!.per100g.calories * 3);
    expect(parseIngredientLine('1 tbsp kasuri methi').grams).toBeCloseTo(1.5, 1);
  });
});

describe('piece weights multiply by the amount (QA: "3 medjool dates" -> 24 g)', () => {
  it('3 medjool dates weigh about 72 g (24 g each)', () => {
    const p = parseIngredientLine('3 medjool dates');
    expect(p.food?.id).toBe('medjool_dates');
    expect(p.grams).toBe(72);
    expect(parseIngredientLine('1 medjool date').grams).toBe(24);
  });

  it('everyday dates stay at ~8 g each and scale with the count', () => {
    expect(parseIngredientLine('5 dates').grams).toBe(40);
    expect(parseIngredientLine('10 khajoor').grams).toBe(80);
  });
});
