import type { EdgeSpec } from '../../types';
import { expandEdges } from '../dsl';
import { DAIRY_EDGES } from './dairy';
import { EGG_EDGES } from './eggs-binders';
import { FAT_SWEETENER_EDGES } from './fats-sweeteners';
import { FLOUR_GRAIN_EDGES } from './flours-grains';
import { PANTRY_EDGES } from './pantry-condiments';
import { PRODUCE_EDGES } from './produce-herbs-spices';
import { PROTEIN_EDGES } from './proteins';

/** All directed edges (rows marked '<>' already expanded into both directions). */
export const EDGES: EdgeSpec[] = expandEdges([
  ...DAIRY_EDGES,
  ...EGG_EDGES,
  ...FLOUR_GRAIN_EDGES,
  ...FAT_SWEETENER_EDGES,
  ...PROTEIN_EDGES,
  ...PRODUCE_EDGES,
  ...PANTRY_EDGES,
]);
