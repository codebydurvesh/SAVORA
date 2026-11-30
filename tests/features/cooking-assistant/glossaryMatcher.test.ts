import { describe, expect, it } from 'vitest';
import { GLOSSARY } from '@/features/cooking-assistant/data/glossary';
import { buildAutomaton, findTerms, fold, segmentText } from '@/features/cooking-assistant/lib/glossaryMatcher';

const ids = (text: string) => findTerms(text).map((m) => m.termId);

describe('glossary data', () => {
  it('has ~40 well-formed unique terms', () => {
    expect(GLOSSARY.length).toBeGreaterThanOrEqual(40);
    expect(new Set(GLOSSARY.map((g) => g.id)).size).toBe(GLOSSARY.length);
    for (const g of GLOSSARY) {
      expect(g.definition.length).toBeGreaterThan(30);
      expect(g.term).toBeTruthy();
    }
  });
});

describe('Aho-Corasick matcher', () => {
  it('folds accents 1:1', () => {
    expect(fold('Sauté')).toBe('saute');
    expect(fold('Sauté').length).toBe('Sauté'.length);
  });
  it('matches inflections and accents', () => {
    expect(ids('Sauté the onions')).toEqual(['saute']);
    expect(ids('saute the onions')).toEqual(['saute']);
    expect(ids('Once sautéed, add the rice')).toEqual(['saute']);
    expect(ids('Deglazing the pan with wine')).toEqual(['deglaze']);
    expect(ids('Simmering gently')).toEqual(['simmer']);
    expect(ids('char the aubergine until charred')).toEqual(['char']);
  });
  it('matches aliases, multi-word and hyphenated terms', () => {
    expect(ids('Prepare a tadka with cumin')).toEqual(['tadka']);
    expect(ids('Do the tempering now')).toEqual(['tadka']);
    expect(ids('Cook the pasta al dente')).toEqual(['al-dente']);
    expect(ids('Stir-fry the vegetables')).toEqual(['stir-fry']);
    expect(ids('Get your mise en place ready')).toEqual(['mise-en-place']);
  });
  it('prefers the longest match', () => {
    expect(ids('Stir-fry for 3 minutes')).toEqual(['stir-fry']);
  });
  it('respects word boundaries', () => {
    expect(ids('Add some research and forest herbs')).toEqual([]);
    expect(ids('Pour into a seasoned pan')).toEqual([]);
  });
  it('applies guards to everyday English', () => {
    expect(ids('Reduce the heat to low')).toEqual([]);
    expect(ids('Reduce the sauce until thick')).toEqual(['reduce']);
    expect(ids('Pour the rest of the batter')).toEqual([]);
    expect(ids('Let chicken rest for 5 minutes')).toEqual(['rest']);
    expect(ids('Toast the sourdough bread until golden')).toEqual([]);
    expect(ids('Add rice and toast for 2 minutes')).toEqual(['toast']);
    expect(ids('Fold in the mushrooms')).toEqual(['fold']);
  });
  it('keeps only the first occurrence of a term', () => {
    expect(ids('Simmer the sauce, then simmer again')).toEqual(['simmer']);
  });
  it('segments the ORIGINAL text without losing characters', () => {
    const text = 'Once sautéed, add the rice and simmer.';
    const segs = segmentText(text);
    expect(segs.map((s) => s.text).join('')).toBe(text);
    expect(segs.filter((s) => s.termId).map((s) => s.text)).toEqual(['sautéed', 'simmer']);
  });
  it('handles empty text and custom automata', () => {
    expect(findTerms('')).toEqual([]);
    const ac = buildAutomaton([{ id: 'x', term: 'Foo', category: 'prep', definition: 'bar' }]);
    expect(findTerms('a foo b', ac).map((m) => m.termId)).toEqual(['x']);
  });
});
