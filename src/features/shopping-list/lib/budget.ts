export type BudgetState = 'none' | 'under' | 'near' | 'over';

export interface BudgetStatus {
  state: BudgetState;
  budget: number;
  remaining: number;
  /** 0..n (can exceed 1 when over budget) */
  used: number;
}

/** under < 90% of the budget, near 90-100%, over > 100%. */
export function budgetStatus(total: number, budget: number | null | undefined): BudgetStatus {
  if (!budget || budget <= 0) return { state: 'none', budget: 0, remaining: 0, used: 0 };
  const used = total / budget;
  return { state: used > 1 ? 'over' : used >= 0.9 ? 'near' : 'under', budget, remaining: Math.round((budget - total) * 100) / 100, used };
}

/** Pareto drivers: the fewest items that make up `share` (default 80%) of the bill, biggest first. */
export function paretoDrivers<T extends { name: string; estimatedCost: number }>(items: T[], share = 0.8): { items: T[]; coverage: number } {
  const priced = items.filter((i) => i.estimatedCost > 0).sort((a, b) => b.estimatedCost - a.estimatedCost);
  const total = priced.reduce((s, i) => s + i.estimatedCost, 0);
  if (total <= 0) return { items: [], coverage: 0 };
  const out: T[] = [];
  let acc = 0;
  for (const i of priced) {
    out.push(i);
    acc += i.estimatedCost;
    if (acc / total >= share) break;
  }
  return { items: out, coverage: acc / total };
}

export function costPerServing(total: number, servings: number): number {
  return servings > 0 ? Math.round((total / servings) * 100) / 100 : 0;
}
