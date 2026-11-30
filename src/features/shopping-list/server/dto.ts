import type { Types } from 'mongoose';
import type { IShoppingItem, IShoppingList } from '@/models/ShoppingList';
import { aisleRank } from '../lib/aisles';
import { canonicalName } from '../lib/normalize';
import type { BaseUnit, StoredItem } from '../lib/types';
import type { ListSummaryDTO, ShoppingItemDTO, ShoppingListDTO } from '../types';

type Id = Types.ObjectId | string;
const s = (v: Id | undefined | null): string | undefined => (v == null ? undefined : String(v));
const iso = (d: Date | string | undefined): string | undefined => (d ? new Date(d).toISOString() : undefined);

export function toItemDTO(it: IShoppingItem): ShoppingItemDTO {
  return {
    _id: String(it._id),
    key: it.key ?? canonicalName(it.name),
    name: it.name,
    foodId: it.foodId ?? undefined,
    quantity: it.quantity,
    unit: it.unit as BaseUnit,
    aisle: it.aisle,
    estimatedCost: it.estimatedCost ?? 0,
    checked: !!it.checked,
    inPantry: !!it.inPantry,
    storeIngredient: s(it.storeIngredient),
    notes: it.notes ?? undefined,
    addedBy: it.addedBy,
    grossQty: it.grossQty ?? it.quantity,
    pantryQty: it.pantryQty ?? 0,
    pantryValue: it.pantryValue ?? 0,
    pantryUse: (it.pantryUse ?? []).map((u) => ({ item: String(u.item), name: u.name, qty: u.qty, expiresAt: iso(u.expiresAt) })),
    pack: it.pack ? { label: it.pack.label, size: it.pack.size, count: it.pack.count, loose: it.pack.loose, bought: it.pack.bought, leftover: it.pack.leftover } : undefined,
    priceSource: it.priceSource ?? 'none',
    estimated: !!it.estimated,
    unquantified: !!it.unquantified,
    optional: !!it.optional,
    storeMatch: it.storeMatch ? { score: it.storeMatch.score, confidence: it.storeMatch.confidence, unit: it.storeMatch.unit, price: it.storeMatch.price } : undefined,
    sources: (it.sources ?? []).map((x) => ({ recipe: s(x.recipe), title: x.title, qty: x.qty })),
    prep: it.prep ?? [],
    movedToPantry: !!it.movedToPantry,
  };
}

/** checked, unbought items only: pantry items are never "to buy" */
export const checkedCount = (items: { checked: boolean; inPantry: boolean }[]): number => items.filter((i) => i.checked && !i.inPantry).length;

/** Lean list document -> DTO. Items are sorted in store-walk order; `checkedCount` is derived, never stored. */
export function toListDTO(doc: IShoppingList): ShoppingListDTO {
  const items = (doc.items ?? [])
    .map(toItemDTO)
    .sort((a, b) => aisleRank(a.aisle) - aisleRank(b.aisle) || Number(a.checked) - Number(b.checked) || a.name.localeCompare(b.name));
  const t = doc.totals ?? ({} as IShoppingList['totals']);
  return {
    _id: String(doc._id),
    name: doc.name,
    source: { type: doc.source?.type ?? 'manual', mealPlan: s(doc.source?.mealPlan), recipes: doc.source?.recipes?.map(String) },
    items,
    totals: {
      estimatedCost: t.estimatedCost ?? 0,
      itemCount: t.itemCount ?? 0,
      checkedCount: checkedCount(items),
      neededCost: t.neededCost ?? 0,
      pantrySavings: t.pantrySavings ?? 0,
      wasteCost: t.wasteCost ?? 0,
      unpricedCount: t.unpricedCount ?? 0,
    },
    status: doc.status,
    budget: doc.budget ?? undefined,
    servings: (doc.servings ?? []).map((x) => ({ recipe: String(x.recipe), title: x.title, servings: x.servings })),
    generation: doc.generation
      ? {
          engine: doc.generation.engine,
          at: iso(doc.generation.at) as string,
          applyPantry: doc.generation.applyPantry,
          warnings: doc.generation.warnings ?? [],
          skippedMeals: doc.generation.skippedMeals ?? 0,
          unparsed: doc.generation.unparsed ?? [],
        }
      : undefined,
    actualTotal: doc.actualTotal ?? undefined,
    completedAt: iso(doc.completedAt),
    createdAt: iso(doc.createdAt) as string,
    updatedAt: iso(doc.updatedAt) as string,
  };
}

export function toSummaryDTO(doc: IShoppingList): ListSummaryDTO {
  const items = doc.items ?? [];
  return {
    _id: String(doc._id),
    name: doc.name,
    status: doc.status,
    sourceType: doc.source?.type ?? 'manual',
    itemCount: doc.totals?.itemCount ?? items.filter((i) => !i.inPantry).length,
    checkedCount: checkedCount(items),
    estimatedCost: doc.totals?.estimatedCost ?? 0,
    budget: doc.budget ?? undefined,
    actualTotal: doc.actualTotal ?? undefined,
    updatedAt: iso(doc.updatedAt) as string,
  };
}

/** Lean item -> engine item (string ids, plain objects) for the pure merge code. */
export function toStoredItem(it: IShoppingItem): StoredItem {
  const dto = toItemDTO(it);
  return {
    ...dto,
    _id: dto._id,
    unit: dto.unit,
    pack: dto.pack,
    pantryUse: dto.pantryUse.map((u) => ({ ...u, expiresAt: u.expiresAt ?? new Date(0).toISOString() })),
    pantryItem: s(it.pantryItem),
    purchasedAt: it.purchasedAt ? new Date(it.purchasedAt) : undefined,
  };
}
