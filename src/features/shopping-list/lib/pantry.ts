import { canonicalName } from './normalize';
import type { BaseUnit, EngineEnv, PantryUse, Requirement } from './types';
import { convertBase, round2 } from './units';

/**
 * Pantry stock model (contract C06 with the pantry feature):
 *  - stock grams = quantity * unitGrams when `unitGrams` is defined
 *  - else g -> quantity, ml -> quantity * density, piece / bunch -> quantity * food.gramsPerUnit[unit]
 *  - `pack` (or anything else) without `unitGrams` = "owned, amount unknown": never subtracted, but reported
 *  - expired items (expiresAt <= now) never count
 *  - match `foodId` first, then the normalised name
 */
export interface PantryRow {
  _id: string;
  name: string;
  foodId?: string;
  quantity: number;
  unit: string;
  unitGrams?: number;
  expiresAt: Date | string;
  status?: string;
}

interface StockEntry {
  id: string;
  name: string;
  qty: number;
  unit: BaseUnit;
  expiresAt: Date;
}

export interface PantryStock {
  byKey: Map<string, StockEntry[]>;
  /** keys of items owned with an unknown amount */
  unknownAmount: Map<string, string>;
  warnings: string[];
}

function rowKey(row: PantryRow, env: EngineEnv): { key: string; foodId?: string } {
  if (row.foodId && env.getFoodById(row.foodId)) return { key: row.foodId, foodId: row.foodId };
  const food = env.findFood(row.name);
  if (food) return { key: food.id, foodId: food.id };
  return { key: canonicalName(row.name) || row.name.toLowerCase() };
}

function toEntry(row: PantryRow, foodId: string | undefined, env: EngineEnv): { qty: number; unit: BaseUnit } | null {
  const q = Number(row.quantity);
  if (!Number.isFinite(q) || q <= 0) return null;
  const food = foodId ? env.getFoodById(foodId) : null;
  const unit = String(row.unit ?? '').toLowerCase();
  if (row.unitGrams && row.unitGrams > 0) return { qty: q * row.unitGrams, unit: 'g' };
  if (unit === 'g' || unit === 'gram' || unit === 'grams') return { qty: q, unit: 'g' };
  if (unit === 'kg') return { qty: q * 1000, unit: 'g' };
  if (unit === 'ml') return { qty: q, unit: 'ml' };
  if (unit === 'l') return { qty: q * 1000, unit: 'ml' };
  if (unit === 'piece' || unit === 'pieces') return { qty: q, unit: 'piece' };
  if (unit === 'bunch') {
    const per = food?.gramsPerUnit?.bunch ?? (food ? 100 : null);
    return per ? { qty: q * per, unit: 'g' } : null;
  }
  return null; // pack / unknown unit without unitGrams
}

export function buildPantryStock(rows: PantryRow[], env: EngineEnv, now: Date = new Date()): PantryStock {
  const stock: PantryStock = { byKey: new Map(), unknownAmount: new Map(), warnings: [] };
  const expiredWarned = new Set<string>();
  for (const row of rows) {
    if (row.status && row.status !== 'active') continue;
    const expiresAt = new Date(row.expiresAt);
    const { key, foodId } = rowKey(row, env);
    if (Number.isFinite(expiresAt.getTime()) && expiresAt.getTime() <= now.getTime()) {
      if (!expiredWarned.has(key)) {
        expiredWarned.add(key);
        stock.warnings.push(`Your pantry ${row.name} has expired, so it is not counted - buying fresh.`);
      }
      continue;
    }
    const e = toEntry(row, foodId, env);
    if (!e) {
      stock.unknownAmount.set(key, row.name);
      continue;
    }
    const list = stock.byKey.get(key) ?? [];
    list.push({ id: String(row._id), name: row.name, qty: e.qty, unit: e.unit, expiresAt });
    stock.byKey.set(key, list);
  }
  // first-expiring-first-out
  for (const list of stock.byKey.values()) list.sort((a, b) => a.expiresAt.getTime() - b.expiresAt.getTime());
  return stock;
}

export interface PantryResult {
  /** amount (requirement unit) covered by the pantry */
  covered: number;
  uses: PantryUse[];
  /** the user owns this food but the amount is unknown (or it is a "to taste" staple they have) */
  present: boolean;
}

/** How much of `req` the pantry covers (first-expiring batches are consumed first). O(entries of that key). */
export function subtractPantry(req: Requirement, stock: PantryStock | null | undefined, env: EngineEnv): PantryResult {
  const none: PantryResult = { covered: 0, uses: [], present: false };
  if (!stock) return none;
  const lookup = [req.key, req.key.split('|')[0]];
  const entries = lookup.map((k) => stock.byKey.get(k)).find((e) => e && e.length) ?? [];
  const unknownName = lookup.map((k) => stock.unknownAmount.get(k)).find(Boolean);
  const food = req.foodId ? env.getFoodById(req.foodId) : null;

  let remaining = req.gross;
  let covered = 0;
  const uses: PantryUse[] = [];
  for (const e of entries) {
    if (req.unquantified || remaining <= 0) break;
    const avail = convertBase(e.qty, e.unit, req.unit, food);
    if (avail == null || avail <= 0) continue;
    const take = Math.min(avail, remaining);
    covered += take;
    remaining -= take;
    if (uses.length < 3) uses.push({ item: e.id, name: e.name, qty: round2(take), expiresAt: e.expiresAt });
  }
  if (req.unquantified) {
    return entries.length || unknownName ? { covered: 0, uses: [], present: true } : none;
  }
  return { covered: round2(covered), uses, present: entries.length > 0 || !!unknownName };
}

/** Warnings for foods the user owns in an unknown amount (they could not be subtracted). */
export function unknownAmountWarnings(reqs: Requirement[], stock: PantryStock | null | undefined): string[] {
  if (!stock) return [];
  const out: string[] = [];
  for (const r of reqs) {
    if (r.unquantified) continue;
    const name = stock.unknownAmount.get(r.key) ?? stock.unknownAmount.get(r.key.split('|')[0]);
    if (name && !(stock.byKey.get(r.key)?.length)) out.push(`You have ${name} in the pantry, but the amount is unknown - check before buying.`);
  }
  return out;
}

