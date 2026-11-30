import {
  estimateCost,
  findFood,
  getFoodById,
  getShelfLifeDays,
  parseIngredientLine,
  parseQuantityDetail,
  parseRecipeIngredient,
} from '@/lib/food';
import type { FoodItem } from '@/lib/food';
import type { EngineEnv } from './types';

/** The only engine file that imports the food library: wires the real implementation into {@link EngineEnv}. */
export function createDefaultEnv(): EngineEnv {
  return {
    findFood,
    getFoodById,
    parseRecipeIngredient,
    parseLine: parseIngredientLine,
    rangeFactor(quantity: string): number {
      try {
        const d = parseQuantityDetail(quantity);
        if (!d.range) return 1;
        const mid = (d.range[0] + d.range[1]) / 2;
        return mid > 0 ? d.range[1] / mid : 1;
      } catch {
        return 1;
      }
    },
    unitPrice(food: FoodItem | null, grams: number) {
      const r = estimateCost([{ raw: '', name: food?.name ?? 'item', amount: grams, unit: 'g', grams, food }]);
      const row = r.perItem[0];
      return { cost: row?.cost ?? 0, estimated: row?.estimated ?? true };
    },
    shelfLifeDays: getShelfLifeDays,
  };
}

export const defaultEnv: EngineEnv = createDefaultEnv();
