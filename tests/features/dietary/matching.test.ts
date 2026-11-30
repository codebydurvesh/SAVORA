import { describe, expect, it } from 'vitest';
import { LEXICON } from '@/features/dietary/data/allergen-lexicon';
import { BKTree, PhraseTrie, containsRun, escapeRegExp, normalize, osaDistance, phraseStems, stem, tokenize } from '@/features/dietary/lib/matching';

describe('normalize / stem / tokenize', () => {
  it('normalises case, diacritics, apostrophes and punctuation', () => {
    expect(normalize("Crème  Fraîche & Kellogg's")).toBe('creme fraiche and kelloggs');
    expect(normalize('Gluten-free (certified)!')).toBe('gluten free certified');
  });

  it.each([
    ['eggs', 'egg'],
    ['berries', 'berry'],
    ['tomatoes', 'tomato'],
    ['peaches', 'peach'],
    ['noodles', 'noodle'],
    ['hummus', 'hummus'],
    ['asparagus', 'asparagus'],
    ['pea', 'pea'],
    ['oats', 'oat'],
  ])('stem(%s) = %s', (word, expected) => {
    expect(stem(word)).toBe(expected);
  });

  it('unifies cookie / cookies and anchovy / anchovies', () => {
    expect(stem('cookies')).toBe(stem('cookie'));
    expect(stem('anchovies')).toBe(stem('anchovy'));
  });

  it('drops quantities and unit words but keeps "of"', () => {
    expect(tokenize('2 cups chopped onions').map((t) => t.raw)).toEqual(['chopped', 'onions']);
    expect(tokenize('1/2 tsp cream of tartar').map((t) => t.stem)).toEqual(['cream', 'of', 'tartar']);
    expect(tokenize('200g paneer').map((t) => t.raw)).toEqual(['paneer']);
  });
});

describe('PhraseTrie (leftmost-longest, consuming)', () => {
  const trie = new PhraseTrie<string>();
  trie.insert(phraseStems('butter'), 'milk');
  trie.insert(phraseStems('peanut butter'), 'peanuts');
  trie.insert(phraseStems('butter bean'), 'none');

  it('takes the longest phrase and consumes its tokens', () => {
    const stems = tokenize('creamy peanut butter').map((t) => t.stem);
    const m = trie.scan(stems);
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ start: 1, len: 2, payload: 'peanuts' });
  });

  it('butter beans never reach the generic butter entry', () => {
    expect(trie.scan(tokenize('butter beans').map((t) => t.stem))).toEqual([{ start: 0, len: 2, payload: 'none' }]);
  });

  it('finds several phrases in one pass and nothing in plain text', () => {
    expect(trie.scan(tokenize('butter and peanut butter').map((t) => t.stem)).map((x) => x.payload)).toEqual(['milk', 'peanuts']);
    expect(trie.scan(tokenize('rice and lentils').map((t) => t.stem))).toEqual([]);
  });
});

describe('osaDistance', () => {
  it('counts a transposition as one edit', () => {
    expect(osaDistance('paenut', 'peanut')).toBe(1);
    expect(osaDistance('peanut', 'peanut')).toBe(0);
    expect(osaDistance('peenut', 'peanut')).toBe(1);
    expect(osaDistance('kitten', 'sitting')).toBe(3);
  });

  it('exits early and reports max + 1 beyond the bound', () => {
    expect(osaDistance('abcdefgh', 'zzzzzzzz', 2)).toBe(3);
    expect(osaDistance('short', 'muchlongerword', 2)).toBe(3);
  });
});

describe('BKTree', () => {
  const vocab = Array.from(new Set(LEXICON.flatMap((g) => g.terms.flatMap((t) => phraseStems(t)).filter((w) => w.length >= 5))));
  const tree = new BKTree();
  for (const w of vocab) tree.add(w);

  it('returns exactly what a brute-force scan returns (radius 1 and 2)', () => {
    for (const probe of ['peenut', 'parmesean', 'shrmp', 'mozarela', 'tahinni', 'semolna', 'sesamee', 'zzzzzz']) {
      for (const r of [1, 2]) {
        const brute = vocab.filter((w) => osaDistance(probe, w, r) <= r).sort();
        expect(tree.query(probe, r).map((x) => x.word).sort()).toEqual(brute);
      }
    }
  });

  it('visits far fewer nodes than the vocabulary for a radius-1 query', () => {
    tree.query('peenut', 1);
    expect(tree.size).toBeGreaterThan(150);
    expect(tree.lastVisited).toBeLessThan(tree.size * 0.8);
  });
});

describe('containsRun / escapeRegExp', () => {
  it('matches contiguous runs only', () => {
    expect(containsRun(['bitter', 'gourd', 'curry'], ['bitter', 'gourd'])).toBe(true);
    expect(containsRun(['bitter', 'curry', 'gourd'], ['bitter', 'gourd'])).toBe(false);
    expect(containsRun([], ['a'])).toBe(false);
  });

  it('escapes regex metacharacters', () => {
    const re = new RegExp(escapeRegExp('c++ (x) $'));
    expect(re.test('c++ (x) $')).toBe(true);
    expect(escapeRegExp('a.b')).toBe('a\\.b');
  });
});
