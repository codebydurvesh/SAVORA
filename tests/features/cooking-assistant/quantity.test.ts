import { describe, expect, it } from 'vitest';
import { formatNumber, parseNumberToken, scaleQuantityText, toSpeakable } from '@/features/cooking-assistant/lib/quantity';

const sc = (q: string, f: number) => scaleQuantityText(q, f).text;

describe('parseNumberToken / formatNumber', () => {
  it('parses fractions, mixed and unicode', () => {
    expect(parseNumberToken('1 1/2')).toBe(1.5);
    expect(parseNumberToken('1/4')).toBe(0.25);
    expect(parseNumberToken('½')).toBe(0.5);
    expect(parseNumberToken('2½')).toBe(2.5);
    expect(parseNumberToken('1.5')).toBe(1.5);
  });
  it('formats with unicode fractions', () => {
    expect(formatNumber(1.5)).toBe('1½');
    expect(formatNumber(0.333)).toBe('⅓');
    expect(formatNumber(0.75)).toBe('¾');
    expect(formatNumber(3)).toBe('3');
    expect(formatNumber(2.2, { half: true })).toBe('2');
    expect(formatNumber(2.3, { half: true })).toBe('2½');
    expect(formatNumber(275, { metric: true })).toBe('275');
    expect(formatNumber(52, { metric: true })).toBe('50');
  });
});

describe('scaleQuantityText', () => {
  it('scales plain amounts', () => {
    expect(sc('2 cups', 1.5)).toBe('3 cups');
    expect(sc('1 1/2 cups', 2)).toBe('3 cups');
    expect(sc('1/4 tsp', 3)).toBe('¾ tsp');
    expect(sc('1.5 cups', 2)).toBe('3 cups');
  });
  it('pluralises cups', () => {
    expect(sc('1 cup', 2)).toBe('2 cups');
    expect(sc('1/2 cup', 0.5)).toBe('¼ cup');
  });
  it('promotes units', () => {
    expect(sc('3 tsp', 2)).toBe('2 tbsp');
    expect(sc('4 tbsp', 4)).toBe('1 cup');
    expect(sc('1 tbsp', 0.5)).toBe('1½ tsp');
    expect(sc('600 g', 2)).toBe('1¼ kg');
    expect(sc('500g', 3)).toBe('1½kg');
  });
  it('keeps trailing words and attached units', () => {
    expect(sc('4 tbsp melted', 0.5)).toBe('2 tbsp melted');
    expect(sc('300g', 1.5)).toBe('450g');
    expect(sc('250g sliced', 2)).toBe('500g sliced');
  });
  it('scales ranges and discrete items', () => {
    expect(sc('2-3', 2)).toBe('4-6');
    expect(sc('2 large', 1.5)).toBe('3 large');
    expect(sc('1 large head', 3)).toBe('3 large head');
  });
  it('counts packs instead of scaling the pack size', () => {
    expect(sc('400ml can', 2)).toBe('2 × 400ml can');
  });
  it('leaves unscalable text and identity factors alone', () => {
    expect(scaleQuantityText('to taste', 3)).toEqual({ text: 'to taste', scaled: false });
    expect(scaleQuantityText('2 cups', 1)).toEqual({ text: '2 cups', scaled: false });
    expect(scaleQuantityText('', 2).scaled).toBe(false);
    expect(scaleQuantityText('2 cups', 0).scaled).toBe(false);
  });
});

describe('toSpeakable', () => {
  it('expands units and symbols', () => {
    expect(toSpeakable('Preheat to 350°F, add 2 tbsp and 200g')).toBe('Preheat to 350 degrees Fahrenheit, add 2 tablespoons and 200 grams');
    expect(toSpeakable('Use 1/2 cup')).toBe('Use 1 over 2 cup');
    expect(toSpeakable('**Bold** text')).toBe('Bold text');
  });
});
