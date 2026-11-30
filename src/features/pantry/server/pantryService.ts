/**
 * Pantry persistence + business rules (server only). Every query is scoped by `user`; ids are validated by the routes.
 *
 * Public surface other code may import: `getActivePantry`, `getExpiringItems` (read-only helpers).
 */
import { Types, type FilterQuery } from 'mongoose';
import { findFood, getFoodById, type FoodItem } from '@/lib/food';
import { ApiError, escapeRegex } from '@/lib/api';
import { PantryItem, type IPantryItem } from '@/models/PantryItem';
import { DAY_MS, MAX_ACTIVE_ITEMS, type Loc } from '../data/constants';
import { addDays, daysLeftOf, endOfDayIST, freshnessScore, remainingDays, tierOf } from '../lib/freshness';
import { computeImpact, formatQty, gramsOf, unitGramsFor, valueOf } from '../lib/quantity';
import { categoryOf, defaultLocation, predictExpiry, relocate } from '../lib/shelfLife';
import type { CreateItemInput, ListQuery, ResolveInput, UpdateItemInput } from '../schemas';
import type { ImpactSnapshot, PantryItemDTO, Prediction } from '../types';

type Lean = IPantryItem;

const iso = (d?: Date | null) => (d ? new Date(d).toISOString() : undefined);
const round2 = (n: number) => Math.round(n * 100) / 100;

export function toDTO(doc: Lean, now: Date = new Date()): PantryItemDTO {
  const food = doc.foodId ? getFoodById(doc.foodId) : null;
  const expiresAt = new Date(doc.expiresAt);
  const daysLeft = daysLeftOf(expiresAt, now);
  const total = doc.shelfLifeDays ?? Math.max(1, Math.ceil((expiresAt.getTime() - new Date(doc.purchasedAt).getTime()) / DAY_MS));
  const freshness = freshnessScore(remainingDays(expiresAt, now), total, doc.cooked ? 'cooked' : categoryOf(food, doc.category));
  return {
    _id: String(doc._id),
    user: String(doc.user),
    name: doc.name,
    foodId: doc.foodId,
    quantity: doc.quantity,
    originalQuantity: doc.originalQuantity ?? doc.quantity,
    unit: doc.unit,
    unitGrams: doc.unitGrams ?? undefined,
    category: doc.category,
    location: doc.location,
    purchasedAt: iso(doc.purchasedAt)!,
    expiresAt: expiresAt.toISOString(),
    opened: !!doc.opened,
    openedAt: iso(doc.openedAt),
    cooked: !!doc.cooked,
    status: doc.status,
    price: doc.price ?? undefined,
    notes: doc.notes ?? undefined,
    shelfLifeDays: doc.shelfLifeDays ?? undefined,
    expirySource: doc.expirySource ?? 'predicted',
    prediction: doc.prediction ? { confidence: doc.prediction.confidence, basis: doc.prediction.basis, baseDays: doc.prediction.baseDays } : undefined,
    source: doc.source ?? 'manual',
    consumedAt: iso(doc.consumedAt),
    wastedAt: iso(doc.wastedAt),
    wasteReason: doc.wasteReason ?? undefined,
    resolvedAt: iso(doc.resolvedAt),
    impact: doc.impact ? { ...doc.impact } : undefined,
    createdAt: iso(doc.createdAt),
    updatedAt: iso(doc.updatedAt),
    daysLeft,
    freshness,
    tier: tierOf(daysLeft),
    qtyLabel: formatQty(doc.quantity, doc.unit),
    grams: gramsOf(doc),
    valueInr: valueOf(doc, food).valueInr,
    storageTip: food?.storageTip,
  };
}

// ------------------------------------------------------------------------------------------------
// Reads
// ------------------------------------------------------------------------------------------------

export async function listItems(userId: string, q: ListQuery, now: Date = new Date()): Promise<PantryItemDTO[]> {
  const filter: FilterQuery<IPantryItem> = { user: new Types.ObjectId(userId) };
  if (q.status !== 'all') filter.status = q.status;
  if (q.location) filter.location = q.location;
  if (q.category) filter.category = q.category;
  if (q.q) filter.name = { $regex: escapeRegex(q.q), $options: 'i' };
  if (q.expiringWithinDays != null) filter.expiresAt = { $lte: endOfDayIST(addDays(now, q.expiringWithinDays)) };

  const sort: Record<string, 1 | -1> =
    q.sort === 'name' ? { name: 1 } : q.sort === 'added' ? { createdAt: -1 } : { expiresAt: 1 };
  const docs = await PantryItem.find(filter).sort(sort).limit(q.limit).lean<Lean[]>();
  const items = docs.map((d) => toDTO(d, now));
  if (q.sort === 'freshness') items.sort((a, b) => a.freshness - b.freshness || a.daysLeft - b.daysLeft);
  return items;
}

/** All active stock for a user (includes expired-but-unresolved items; callers filter on `expiresAt`). */
export async function getActivePantry(userId: string): Promise<Lean[]> {
  return PantryItem.find({ user: new Types.ObjectId(userId), status: 'active' }).sort({ expiresAt: 1 }).lean<Lean[]>();
}

/** Active, not-yet-expired items whose expiry day is within `withinDays` (most urgent first). */
export async function getExpiringItems(userId: string, withinDays = 3, now: Date = new Date()): Promise<PantryItemDTO[]> {
  const docs = await PantryItem.find({
    user: new Types.ObjectId(userId),
    status: 'active',
    expiresAt: { $gte: now, $lte: endOfDayIST(addDays(now, withinDays)) },
  })
    .sort({ expiresAt: 1 })
    .lean<Lean[]>();
  return docs.map((d) => toDTO(d, now));
}

/** Prediction preview for the add form (no DB access). */
export function predictFor(
  input: { name: string; location?: Loc; opened?: boolean; cooked?: boolean; purchasedAt?: Date },
  now: Date = new Date()
): Prediction {
  const food = findFood(input.name);
  const location = input.location ?? (input.cooked ? 'fridge' : defaultLocation(food));
  const purchasedAt = input.purchasedAt && input.purchasedAt.getTime() <= now.getTime() ? input.purchasedAt : now;
  const p = predictExpiry({ food, category: food?.category, location, purchasedAt, opened: input.opened, cooked: input.cooked }, now);
  return {
    foodId: food?.id,
    name: input.name,
    category: food?.category ?? 'other',
    location,
    expiresAt: p.expiresAt.toISOString(),
    shelfLifeDays: p.totalDays,
    confidence: p.confidence,
    basis: p.basis,
    baseDays: p.baseDays,
    storageTip: food?.storageTip,
  };
}

// ------------------------------------------------------------------------------------------------
// Create
// ------------------------------------------------------------------------------------------------

export async function createItems(userId: string, inputs: CreateItemInput[], now: Date = new Date()): Promise<PantryItemDTO[]> {
  const user = new Types.ObjectId(userId);
  const active = await PantryItem.countDocuments({ user, status: 'active' });
  if (active + inputs.length > MAX_ACTIVE_ITEMS) {
    throw new ApiError(409, `Your pantry is full (${MAX_ACTIVE_ITEMS} active items). Use or remove some items first.`);
  }
  const docs = inputs.map((input) => {
    const food = findFood(input.name);
    const category = input.category || food?.category || 'other';
    const cooked = !!input.cooked;
    const location: Loc = input.location ?? (cooked ? 'fridge' : defaultLocation(food));
    const purchasedAt = input.purchasedAt && input.purchasedAt.getTime() <= now.getTime() ? input.purchasedAt : now;
    const opened = !!input.opened;
    const pred = predictExpiry({ food, category, location, purchasedAt, opened, openedAt: opened ? now : undefined, cooked }, now);
    const manual = input.expiresAt != null;
    const expiresAt = manual ? endOfDayIST(input.expiresAt!) : pred.expiresAt;
    return {
      user,
      name: input.name,
      foodId: food?.id,
      quantity: input.quantity,
      originalQuantity: input.quantity,
      unit: input.unit,
      unitGrams: input.unitGrams ?? unitGramsFor(input.unit, food),
      category,
      location,
      purchasedAt,
      expiresAt,
      opened,
      openedAt: opened ? now : undefined,
      cooked,
      price: input.price,
      notes: input.notes,
      shelfLifeDays: Math.max(1, Math.ceil((expiresAt.getTime() - purchasedAt.getTime()) / DAY_MS)),
      expirySource: manual ? 'manual' : 'predicted',
      prediction: manual ? undefined : { confidence: pred.confidence, basis: pred.basis, baseDays: pred.baseDays },
      source: input.source ?? 'manual',
      status: 'active' as const,
    };
  });
  const created = await PantryItem.insertMany(docs);
  return created.map((d) => toDTO(d.toObject() as Lean, now));
}

// ------------------------------------------------------------------------------------------------
// Update / delete
// ------------------------------------------------------------------------------------------------

export async function updateItem(userId: string, id: string, patch: UpdateItemInput, now: Date = new Date()): Promise<PantryItemDTO> {
  const doc = await PantryItem.findOne({ _id: id, user: new Types.ObjectId(userId), status: 'active' });
  if (!doc) throw new ApiError(404, 'Pantry item not found');

  let food: FoodItem | null = doc.foodId ? getFoodById(doc.foodId) : null;
  if (patch.name !== undefined && patch.name !== doc.name) {
    doc.name = patch.name;
    food = findFood(patch.name);
    doc.foodId = food?.id;
    if (patch.category === undefined) doc.category = food?.category ?? doc.category;
  }
  if (patch.category !== undefined) doc.category = patch.category || 'other';
  if (patch.unit !== undefined && patch.unit !== doc.unit) {
    doc.unit = patch.unit;
    doc.unitGrams = unitGramsFor(patch.unit, food);
  }
  if (patch.quantity !== undefined) {
    doc.quantity = patch.quantity;
    doc.originalQuantity = Math.max(doc.originalQuantity ?? 0, patch.quantity);
  }
  if (patch.price !== undefined) doc.price = patch.price ?? undefined;
  if (patch.notes !== undefined) doc.notes = patch.notes ?? undefined;

  const prevLocation = doc.location;
  const predicted = doc.expirySource !== 'manual';
  if (patch.location !== undefined && patch.location !== prevLocation) {
    doc.location = patch.location;
    if (predicted && patch.expiresAt === undefined) {
      const r = relocate(
        { food, category: doc.category, from: prevLocation, to: patch.location, purchasedAt: doc.purchasedAt, expiresAt: doc.expiresAt, shelfLifeDays: doc.shelfLifeDays, cooked: doc.cooked },
        now
      );
      doc.expiresAt = r.expiresAt;
      doc.shelfLifeDays = r.totalDays;
      doc.prediction = { confidence: r.confidence, basis: r.basis, baseDays: r.baseDays };
    }
  }
  if (patch.opened !== undefined && patch.opened !== doc.opened) {
    doc.opened = patch.opened;
    doc.openedAt = patch.opened ? now : undefined;
    if (patch.opened && predicted && patch.expiresAt === undefined) {
      // opening can only shorten the remaining life
      const p = predictExpiry(
        { food, category: doc.category, location: doc.location, purchasedAt: doc.purchasedAt, opened: true, openedAt: now, cooked: doc.cooked },
        now
      );
      if (p.expiresAt.getTime() < doc.expiresAt.getTime()) {
        doc.expiresAt = p.expiresAt;
        doc.shelfLifeDays = Math.max(1, Math.ceil((p.expiresAt.getTime() - doc.purchasedAt.getTime()) / DAY_MS));
      }
    }
  }
  if (patch.expiresAt !== undefined) {
    doc.expiresAt = endOfDayIST(patch.expiresAt);
    doc.expirySource = 'manual';
    doc.prediction = undefined;
    doc.shelfLifeDays = Math.max(1, Math.ceil((doc.expiresAt.getTime() - doc.purchasedAt.getTime()) / DAY_MS));
  }
  await doc.save();
  return toDTO(doc.toObject() as Lean, now);
}

export async function deleteItem(userId: string, id: string): Promise<void> {
  const res = await PantryItem.findOneAndDelete({ _id: id, user: new Types.ObjectId(userId) });
  if (!res) throw new ApiError(404, 'Pantry item not found');
}

// ------------------------------------------------------------------------------------------------
// Resolve (consume / waste / donate) with split-on-partial
// ------------------------------------------------------------------------------------------------

export interface ResolveResult {
  resolved: PantryItemDTO;
  remaining: PantryItemDTO | null;
  impact: ImpactSnapshot;
}

/**
 * Atomic without transactions. Full resolve: one conditional `findOneAndUpdate` (status:'active') - a concurrent double
 * resolve has exactly one winner (the loser gets 409). Partial resolve SPLITS the document: decrement the original with a
 * guard (`status:'active'`, `quantity >= q`), then insert the resolved clone; if the insert fails a compensating `$inc` restores
 * the stock.
 */
export async function resolveItem(userId: string, id: string, input: ResolveInput, now: Date = new Date()): Promise<ResolveResult> {
  const user = new Types.ObjectId(userId);
  const item = await PantryItem.findOne({ _id: id, user }).lean<Lean>();
  if (!item) throw new ApiError(404, 'Pantry item not found');
  if (item.status !== 'active') throw new ApiError(409, 'This item has already been resolved');

  const q = input.quantity ?? item.quantity;
  if (q > item.quantity + 1e-9) throw new ApiError(400, `You only have ${formatQty(item.quantity, item.unit)} of this item`, { quantity: ['More than you have'] });

  const food = item.foodId ? getFoodById(item.foodId) : null;
  const impact = computeImpact(item, food, q, input.outcome, daysLeftOf(item.expiresAt, now));
  const marks: Partial<IPantryItem> = {
    status: input.outcome,
    resolvedAt: now,
    impact,
    ...(input.outcome === 'consumed' ? { consumedAt: now } : {}),
    ...(input.outcome === 'wasted' ? { wastedAt: now, wasteReason: input.reason } : {}),
    ...(input.note ? { notes: input.note } : {}),
  };

  if (q >= item.quantity - 1e-9) {
    const done = await PantryItem.findOneAndUpdate({ _id: id, user, status: 'active' }, { $set: { ...marks, quantity: q } }, { new: true }).lean<Lean>();
    if (!done) throw new ApiError(409, 'This item has already been resolved');
    return { resolved: toDTO(done, now), remaining: null, impact };
  }

  const left = await PantryItem.findOneAndUpdate(
    { _id: id, user, status: 'active', quantity: { $gte: q } },
    { $inc: { quantity: -q } },
    { new: true }
  ).lean<Lean>();
  if (!left) throw new ApiError(409, 'The quantity changed, please try again');

  const orig = item.originalQuantity > 0 ? item.originalQuantity : item.quantity;
  try {
    const clone = await PantryItem.create({
      user,
      name: item.name,
      foodId: item.foodId,
      quantity: q,
      originalQuantity: q,
      unit: item.unit,
      unitGrams: item.unitGrams,
      category: item.category,
      location: item.location,
      purchasedAt: item.purchasedAt,
      expiresAt: item.expiresAt,
      opened: item.opened,
      openedAt: item.openedAt,
      cooked: item.cooked,
      shelfLifeDays: item.shelfLifeDays,
      expirySource: item.expirySource,
      prediction: item.prediction,
      source: item.source,
      price: item.price != null ? round2((item.price * q) / orig) : undefined,
      ...marks,
    });
    return { resolved: toDTO(clone.toObject() as Lean, now), remaining: toDTO(left, now), impact };
  } catch (err) {
    await PantryItem.updateOne({ _id: id, user }, { $inc: { quantity: q } });
    throw err;
  }
}

