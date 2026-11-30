import type { AllergenId, DietId } from '@/lib/food';
import type { GoalId, NodeSpec } from '../types';

export interface GoalDef {
  id: GoalId;
  label: string;
  blurb: string;
  /** hard constraints this goal adds to the substitute filter */
  allergens: AllergenId[];
  diet: DietId | null;
  /** 'hard' = every offending ingredient must change; 'knapsack' = optimise a numeric target */
  objective: 'hard' | 'knapsack';
  /** why a graph node breaks this goal (null = fine) */
  violatesNode: (node: NodeSpec) => string | null;
}

const has = (n: NodeSpec, f: NodeSpec['flags'][number]) => n.flags.includes(f);

export const GOALS: Record<GoalId, GoalDef> = {
  vegan: {
    id: 'vegan',
    label: 'Vegan',
    blurb: 'No meat, fish, eggs, dairy or honey',
    allergens: [],
    diet: 'vegan',
    objective: 'hard',
    violatesNode: (n) => (has(n, 'animal') || has(n, 'honey') ? 'animal-derived' : null),
  },
  vegetarian: {
    id: 'vegetarian',
    label: 'Vegetarian',
    blurb: 'No meat, fish or eggs',
    allergens: [],
    diet: 'vegetarian',
    objective: 'hard',
    violatesNode: (n) => (has(n, 'meat') || has(n, 'seafood') || has(n, 'egg') ? 'contains meat, fish or egg' : null),
  },
  egg_free: {
    id: 'egg_free',
    label: 'Egg-free',
    blurb: 'Swap every egg-containing ingredient',
    allergens: ['eggs'],
    diet: null,
    objective: 'hard',
    violatesNode: (n) => (has(n, 'egg') || n.allergens.includes('eggs') ? 'contains egg' : null),
  },
  dairy_free: {
    id: 'dairy_free',
    label: 'Dairy-free',
    blurb: 'No milk, butter, cheese or cream',
    allergens: ['milk'],
    diet: 'dairy_free',
    objective: 'hard',
    violatesNode: (n) => (has(n, 'dairy') || n.allergens.includes('milk') ? 'contains dairy' : null),
  },
  gluten_free: {
    id: 'gluten_free',
    label: 'Gluten-free',
    blurb: 'No wheat, barley, rye or oats',
    allergens: ['gluten'],
    diet: 'gluten_free',
    objective: 'hard',
    violatesNode: (n) => (n.allergens.includes('gluten') ? 'contains gluten' : null),
  },
  nut_free: {
    id: 'nut_free',
    label: 'Nut-free',
    blurb: 'No tree nuts or peanuts',
    allergens: ['tree_nuts', 'peanuts'],
    diet: null,
    objective: 'hard',
    violatesNode: (n) => (n.allergens.includes('tree_nuts') || n.allergens.includes('peanuts') ? 'contains nuts' : null),
  },
  lower_calorie: {
    id: 'lower_calorie',
    label: 'Lower calorie',
    blurb: 'Lighter swaps for the heaviest ingredients',
    allergens: [],
    diet: null,
    objective: 'knapsack',
    violatesNode: () => null,
  },
};

export const GOAL_LIST: GoalDef[] = Object.values(GOALS);

/** Union of the hard constraints of several goals. */
export function goalConstraints(goals: GoalId[]): { allergens: AllergenId[]; diets: DietId[] } {
  const allergens = new Set<AllergenId>();
  const diets = new Set<DietId>();
  for (const g of goals) {
    GOALS[g].allergens.forEach((a) => allergens.add(a));
    const d = GOALS[g].diet;
    if (d) diets.add(d);
  }
  return { allergens: [...allergens], diets: [...diets] };
}
