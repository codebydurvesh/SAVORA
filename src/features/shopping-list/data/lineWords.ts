/** Words stripped when building a canonical ingredient name (they never change WHAT you buy). */
export const STRIP_WORDS = new Set([
  'fresh', 'freshly', 'ripe', 'large', 'medium', 'small', 'big', 'extra', 'whole', 'raw', 'organic', 'good', 'quality',
  'chopped', 'diced', 'minced', 'sliced', 'grated', 'shredded', 'crushed', 'ground', 'melted', 'softened', 'beaten', 'mashed',
  'peeled', 'cubed', 'finely', 'roughly', 'thinly', 'coarsely', 'cooked', 'boiled', 'drained', 'rinsed', 'toasted', 'roasted',
  'halved', 'quartered', 'torn', 'trimmed', 'sifted', 'washed', 'deseeded', 'seeded', 'julienned', 'thawed', 'blanched',
  'steamed', 'fried', 'packed', 'pitted', 'cored', 'florets', 'floret', 'leaves', 'leaf', 'cloves', 'clove', 'pieces', 'piece',
  'slices', 'slice', 'cubes', 'cube', 'strips', 'strip', 'of', 'the', 'a', 'an', 'and', 'or', 'with', 'for', 'to', 'taste',
  'optional', 'mixed', 'colors', 'colours', 'colored', 'coloured', 'handful', 'bunch', 'pinch', 'sprig', 'sprigs', 'head',
]);

/** Common-staple words shown in "Check your staples" even when quantified lines exist elsewhere. */
export const STAPLE_CATEGORIES = new Set(['spice_herb', 'condiment', 'oil_fat', 'sweetener']);
