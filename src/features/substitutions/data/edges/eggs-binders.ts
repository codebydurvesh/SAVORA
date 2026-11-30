import type { EdgeRow } from '../dsl';

/**
 * Egg is a counted ingredient, so every egg edge carries an explicit `per` (replacement for ONE egg).
 * `ratio` on per-edges is the approximate MASS ratio (used for nutrition/cost deltas), not the displayed amount.
 */
export const EGG_EDGES: EdgeRow[] = [
  ['egg', 'flax-egg', 1, 'B', 1, 1, 0.8, 'Binder, not a leavener; denser crumb. Best in muffins, cookies, pancakes', { per: '1 tbsp ground flaxseed + 3 tbsp water' }],
  ['egg', 'chia-egg', 1, 'B', 1, 1, 0.75, 'Binder with a slightly gelled texture; tiny seeds may show', { per: '1 tbsp chia seeds + 3 tbsp water' }],
  ['egg', 'aquafaba', 1, 'BR', 0, 1, 0.85, 'Whips into foam and meringues; weak binder in dense bakes', { per: '3 tbsp aquafaba' }],
  ['egg', 'applesauce', 1, 'B', 1, 2, 0.7, 'Moisture plus light binding; use in cakes and muffins', { per: '1/4 cup unsweetened applesauce' }],
  ['egg', 'banana', 1, 'B', 2, 2, 0.65, 'Adds banana flavour and sweetness; moist, dense result', { per: '1/4 cup mashed ripe banana' }],
  ['egg', 'silken-tofu', 1, 'BC', 0, 1, 0.75, 'Neutral; blend until completely smooth', { per: '1/4 cup blended silken tofu' }],
  ['egg', 'besan-batter', 1, 'C', 1, 1, 0.7, 'Omelette or cheela style; add a pinch of turmeric and black salt', { per: '3 tbsp gram flour + 3 tbsp water' }],
  ['egg', 'egg-replacer', 1, 'B', 0, 1, 0.8, 'Starch-based powder; follows pack directions', { per: '1 1/2 tsp egg replacer powder + 2 tbsp water' }],
  ['egg', 'tofu', 1, 'C', 1, 2, 0.7, 'Crumbled firm tofu scramble; add turmeric and black salt', { per: '1/4 cup crumbled firm tofu' }],
  ['egg', 'yogurt', 1, 'B', 1, 1, 0.65, 'Adds moisture and tang; slightly denser', { per: '1/4 cup plain yogurt' }],
  ['applesauce', 'banana', 1, 'B', 1, 1, 0.85, 'Sweeter; adds banana flavour', { per: '1/3 cup mashed ripe banana' }],
  ['banana', 'applesauce', 1, 'B', 1, 1, 0.8, 'Less sweet; no banana flavour', { per: '1/3 cup unsweetened applesauce' }],
  ['vegetable-oil', 'applesauce', 1, 'B', 1, 2, 0.7, '1:1 for oil in muffins and quick breads; moister, less browning'],
  ['silken-tofu', 'tofu', 1, 'BC', 0, 1, 0.75, 'Firmer tofu: blend with a splash of water until smooth'],
  ['tofu', 'silken-tofu', 1, 'BR', 0, 1, 0.7, 'Softer; best blended into creamy dishes'],
];
