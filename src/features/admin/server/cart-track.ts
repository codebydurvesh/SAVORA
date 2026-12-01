import { Types } from 'mongoose';
import { z } from 'zod';
import { objectIdSchema } from '@/lib/api';
import { GST_RATE } from '@/lib/constants';
import { CART_ACTIONS } from '@/features/admin/types';
import { CartEvent } from '@/models/CartEvent';
import { CartSnapshot } from '@/models/CartSnapshot';
import { Ingredient } from '@/models/Ingredient';

/**
 * Storage side of `POST /api/cart/track` (shared by the route and the tests).
 *
 * The body (`CartTrackBody` in the admin contract) carries NO price and any extra field a client adds is stripped by zod:
 * the unit price is always read from the Ingredient collection, so a tampered request cannot skew the analytics.
 */

const quantity = z.number().int().min(1).max(999);

export const cartTrackSchema = z.object({
  events: z
    .array(z.object({ ingredientId: objectIdSchema, action: z.enum(CART_ACTIONS), quantity }))
    .max(50, 'At most 50 events per request'),
  cart: z.array(z.object({ ingredientId: objectIdSchema, quantity })).max(100, 'At most 100 cart lines'),
});

export type CartTrackInput = z.infer<typeof cartTrackSchema>;

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Units, subtotal and subtotal + GST (INR, 2 decimals) of a priced cart. Also used by the demo seed. */
export function cartTotals(items: ReadonlyArray<{ unitPrice: number; quantity: number }>): { itemCount: number; subtotal: number; total: number } {
  const subtotal = round2(items.reduce((sum, i) => sum + i.unitPrice * i.quantity, 0));
  return {
    itemCount: items.reduce((sum, i) => sum + i.quantity, 0),
    subtotal,
    total: round2(subtotal * (1 + GST_RATE)),
  };
}

/**
 * Records the events (unknown ingredient ids are dropped silently) and REPLACES the user's cart snapshot with the
 * submitted cart (an empty cart deletes it). Returns the number of events stored.
 */
export async function recordCartTrack(userId: string, input: CartTrackInput): Promise<{ recorded: number }> {
  const user = new Types.ObjectId(userId);

  // One query for every ingredient the request mentions.
  const ids = [...new Set([...input.events.map((e) => e.ingredientId), ...input.cart.map((l) => l.ingredientId)])];
  const found = ids.length
    ? await Ingredient.find({ _id: { $in: ids } }).select('name category image.url pricePerUnit').lean()
    : [];
  const catalogue = new Map(found.map((i) => [String(i._id), i]));

  const now = new Date();
  const docs = input.events.flatMap((e) => {
    const ing = catalogue.get(e.ingredientId);
    if (!ing) return [];
    return [
      {
        user,
        ingredient: ing._id,
        name: ing.name,
        category: ing.category ?? 'Other',
        imageUrl: ing.image?.url ?? '',
        action: e.action,
        quantity: e.quantity,
        unitPrice: ing.pricePerUnit,
        createdAt: now,
      },
    ];
  });
  if (docs.length > 0) await CartEvent.insertMany(docs, { ordered: false });

  await replaceSnapshot(user, input.cart, catalogue);
  return { recorded: docs.length };
}

type CatalogueEntry = { _id: Types.ObjectId; name: string; pricePerUnit: number };

async function replaceSnapshot(user: Types.ObjectId, cart: CartTrackInput['cart'], catalogue: Map<string, CatalogueEntry>): Promise<void> {
  // Same ingredient twice -> one line; unknown ingredients are not part of the snapshot.
  const merged = new Map<string, number>();
  for (const line of cart) {
    if (catalogue.has(line.ingredientId)) merged.set(line.ingredientId, Math.min(999, (merged.get(line.ingredientId) ?? 0) + line.quantity));
  }
  if (merged.size === 0) {
    await CartSnapshot.deleteOne({ user });
    return;
  }

  const items = [...merged].map(([id, qty]) => {
    const ing = catalogue.get(id)!;
    return { ingredient: ing._id, name: ing.name, quantity: qty, unitPrice: ing.pricePerUnit };
  });
  const set = { items, ...cartTotals(items), updatedAt: new Date() };

  // Upsert; two tabs syncing at the same instant can both try to insert -> the loser retries as a plain update.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await CartSnapshot.findOneAndUpdate({ user }, { $set: set }, { upsert: true });
      return;
    } catch (err) {
      if ((err as { code?: number }).code !== 11000 || attempt === 1) throw err;
    }
  }
}
