import { packSpecFor } from '../data/packSizes';
import { aggregate } from './aggregate';
import { normalizeAisle } from './aisles';
import { canonicalName, titleCase } from './normalize';
import { planPurchase } from './packs';
import { subtractPantry, unknownAmountWarnings, type PantryResult, type PantryStock } from './pantry';
import { priceQty } from './pricing';
import { candidateFor, matchStoreItem, storePurchase, type StoreEntry } from './storeMatch';
import type { AddedBy, BaseUnit, BuiltItem, EngineEnv, Requirement, StoredItem } from './types';
import { preferredUnit, round2, toBase } from './units';

export interface BuildCtx {
  env: EngineEnv;
  pantry?: PantryStock | null;
  store?: StoreEntry[] | null;
}

/** need under 1% of the requirement (or < 1 g/ml) counts as "covered by the pantry". */
function isCovered(need: number, gross: number, unit: BaseUnit): boolean {
  if (gross <= 0) return false;
  const tol = unit === 'piece' ? 0.01 : Math.max(1, gross * 0.01);
  return need <= tol;
}

/**
 * Requirement + pantry result -> a complete list item: pack plan, price (store price when matched), aisle.
 * `covered` is how much of the requirement the pantry supplies.
 */
export function finalizeItem(req: Requirement, pantry: PantryResult, ctx: BuildCtx, addedBy: AddedBy = 'auto'): BuiltItem {
  const { env } = ctx;
  const food = req.foodId ? env.getFoodById(req.foodId) : null;
  const base: BuiltItem = {
    key: req.key,
    name: req.name,
    foodId: req.foodId,
    quantity: 0,
    unit: req.unit,
    aisle: normalizeAisle(food),
    estimatedCost: 0,
    checked: false,
    inPantry: false,
    addedBy,
    grossQty: req.gross,
    pantryQty: 0,
    pantryValue: 0,
    pantryUse: [],
    priceSource: 'none',
    estimated: req.estimated,
    unquantified: req.unquantified,
    optional: req.optional,
    sources: req.sources,
    prep: req.prep,
    movedToPantry: false,
  };

  if (req.unquantified) return { ...base, inPantry: pantry.present };

  const covered = Math.min(req.gross, pantry.covered);
  const need = round2(Math.max(0, req.gross - covered));
  const pantryValue = priceQty(food, covered, req.unit, env).cost;

  if (isCovered(need, req.gross, req.unit)) {
    return { ...base, inPantry: true, quantity: req.gross, pantryQty: req.gross, pantryValue, pantryUse: pantry.uses };
  }

  const out: BuiltItem = { ...base, quantity: need, pantryQty: round2(covered), pantryValue, pantryUse: pantry.uses };

  const cand = ctx.store ? matchStoreItem({ name: req.name, foodId: req.foodId, unit: req.unit }, ctx.store, env) : null;
  if (cand) {
    out.storeMatch = { score: cand.score, confidence: cand.confidence, unit: cand.entry.doc.unit, price: cand.entry.doc.pricePerUnit };
  }
  if (cand && cand.confidence !== 'low') {
    const sp = storePurchase(need, cand);
    out.pack = sp.pack;
    out.estimatedCost = sp.cost;
    out.priceSource = 'store';
    out.storeIngredient = cand.entry.doc._id;
    return out;
  }
  const plan = planPurchase(need, req.unit, food, env);
  out.pack = plan.pack;
  out.estimatedCost = plan.cost;
  out.priceSource = plan.priced ? 'estimate' : 'none';
  out.estimated = req.estimated || plan.estimated;
  return out;
}

/** Aggregated requirements -> items (pantry subtraction, packs, prices) + warnings. O(N log P). */
export function buildItems(reqs: Requirement[], ctx: BuildCtx): { items: BuiltItem[]; warnings: string[] } {
  const merged = aggregate(reqs);
  const items = merged.map((r) => finalizeItem(r, subtractPantry(r, ctx.pantry, ctx.env), ctx));
  const warnings = [...(ctx.pantry?.warnings ?? []), ...unknownAmountWarnings(merged, ctx.pantry)];
  return { items, warnings };
}

export function itemToRequirement(item: StoredItem): Requirement {
  return {
    key: item.key,
    name: item.name,
    foodId: item.foodId,
    unit: item.unit,
    gross: item.grossQty,
    sources: item.sources.map((s) => ({ ...s })),
    prep: [...item.prep],
    optional: item.optional,
    unquantified: item.unquantified,
    estimated: item.estimated,
  };
}

export interface ApplyResult {
  items: StoredItem[];
  /** keys that changed or were added */
  touched: string[];
  warnings: string[];
}

/**
 * Merge new requirements into an existing list (add-recipes / manual add). Only touched keys are rebuilt;
 * identity (_id), checked state, notes and `addedBy` of existing items survive. An item that was already
 * ticked off but now needs more than was bought is un-ticked and annotated.
 */
export function applyRequirements(prev: StoredItem[], incoming: Requirement[], ctx: BuildCtx, addedBy: AddedBy = 'auto'): ApplyResult {
  const items = prev.map((i) => ({ ...i }));
  const index = new Map(items.map((i, n) => [i.key, n]));
  const touched: string[] = [];
  const warnings: string[] = [...(ctx.pantry?.warnings ?? [])];

  for (const r of aggregate(incoming)) {
    const at = index.get(r.key);
    const existing = at === undefined ? null : items[at];
    const merged = existing ? aggregate([itemToRequirement(existing), r])[0] : r;
    const built = finalizeItem(merged, subtractPantry(merged, ctx.pantry, ctx.env), ctx, existing ? existing.addedBy : addedBy);
    touched.push(r.key);
    if (existing && at !== undefined) {
      let checked = existing.checked;
      let notes = existing.notes;
      if (checked && !built.inPantry && built.pack && existing.pack && built.quantity > existing.pack.bought) {
        checked = false;
        notes = [notes, '+ more needed'].filter(Boolean).join(' · ').slice(0, 300);
      }
      items[at] = { ...built, _id: existing._id, checked, notes, pantryItem: existing.pantryItem, purchasedAt: existing.purchasedAt, movedToPantry: existing.movedToPantry };
    } else {
      index.set(r.key, items.length);
      items.push({ ...built });
    }
  }
  return { items, touched, warnings };
}

/** Recompute pack / price of an item whose quantity the user edited (pantry share stays as it was). */
export function repriceItem(item: StoredItem, newQuantity: number, ctx: BuildCtx): StoredItem {
  const req = itemToRequirement(item);
  req.gross = round2(newQuantity + item.pantryQty);
  req.unquantified = false;
  const built = finalizeItem(req, { covered: item.pantryQty, uses: item.pantryUse, present: false }, ctx, item.addedBy);
  return {
    ...built,
    _id: item._id,
    checked: item.checked,
    notes: item.notes,
    pantryItem: item.pantryItem,
    purchasedAt: item.purchasedAt,
    movedToPantry: item.movedToPantry,
  };
}

/** A typed item ("2 kg onions", "milk", "tissue") -> a requirement. No amount -> assume the smallest pack. */
export function manualRequirement(line: string, env: EngineEnv): Requirement | null {
  const text = String(line ?? '').trim();
  if (!text) return null;
  const p = env.parseLine(text);
  const food = p.food;
  let base = toBase(p);
  let estimated = false;
  if (!base) {
    const unit = preferredUnit(food);
    const spec = packSpecFor(food, unit, 0);
    base = { qty: spec.sizes[0] ?? (unit === 'piece' ? 1 : 250), unit };
    estimated = true;
  }
  const canon = canonicalName(p.name || text) || text.toLowerCase();
  const key = food ? (base.unit === preferredUnit(food) ? food.id : `${food.id}|${base.unit}`) : `${canon}|${base.unit}`;
  return {
    key,
    name: food ? food.name : titleCase((p.name || text).replace(/\s+/g, ' ').slice(0, 80)),
    foodId: food?.id,
    unit: base.unit,
    gross: round2(base.qty),
    sources: [],
    prep: p.preparation ? p.preparation.split(',').map((s) => s.trim()).filter(Boolean) : [],
    optional: false,
    unquantified: false,
    estimated,
  };
}


/**
 * The user picked a store product for an item: re-price and re-pack from that product.
 * Returns null when the product's unit cannot bridge to the item's unit.
 */
export function relinkStore(item: StoredItem, entry: StoreEntry, ctx: BuildCtx): StoredItem | null {
  const cand = candidateFor({ name: item.name, foodId: item.foodId, unit: item.unit }, entry, ctx.env, 1, 'high');
  if (!cand) return null;
  const sp = storePurchase(item.quantity, cand);
  return {
    ...item,
    pack: sp.pack,
    estimatedCost: sp.cost,
    priceSource: 'store',
    storeIngredient: entry.doc._id,
    storeMatch: { score: 1, confidence: 'high', unit: entry.doc.unit, price: entry.doc.pricePerUnit },
  };
}
