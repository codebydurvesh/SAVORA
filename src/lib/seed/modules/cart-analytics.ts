import { Types } from 'mongoose';
import { cartTotals } from '@/features/admin/server/cart-track';
import type { CartAction } from '@/features/admin/types';
import { CartEvent } from '@/models/CartEvent';
import { CartSnapshot } from '@/models/CartSnapshot';
import { Ingredient } from '@/models/Ingredient';
import type { SeedContext, SeedModule } from '../types';

/**
 * Cart-analytics demo data (order 95, after the core store ingredients): ~300 cart events of the seeded demo and admin
 * users spread over the last 30 days (flagged `seeded: true`) plus a current cart snapshot for the demo user, so the admin
 * "Shopping cart analytics" page has something to show on a fresh database. No user is ever invented.
 *
 * Shape of the data: shoppers fill a cart with 2-6 staples (tomatoes, onions, rice, milk ... weighted towards what Indian
 * kitchens buy most), take a few things out again, and only some sessions end in a purchase - so in units
 * add > remove > purchase, and per user and ingredient purchased + removed <= added.
 * Idempotent: an existing seed is kept unless `--force`, then only the `seeded` events are rebuilt.
 */

/** [ingredient name in the store catalogue, popularity weight]. Names missing from the catalogue are skipped. */
const STAPLES: Array<[string, number]> = [
  ['Tomatoes', 10],
  ['Onions', 10],
  ['Paneer', 8],
  ['Basmati Rice', 8],
  ['Potatoes', 7],
  ['Milk', 7],
  ['Spinach', 5],
  ['Yogurt', 5],
  ['Garlic', 4],
  ['Carrots', 4],
  ['Butter', 3],
  ['Cheese', 3],
  ['Cumin', 3],
  ['Turmeric', 3],
  ['Lemon', 3],
  ['Bell Peppers', 3],
  ['Banana', 3],
  ['Pasta', 3],
  ['Eggs', 3],
  ['Chicken Breast', 3],
  ['Cauliflower', 2],
  ['Cucumber', 2],
  ['Oats', 2],
  ['Mango', 2],
  ['Olive Oil', 2],
  ['Black Pepper', 2],
  ['Honey', 1],
  ['Quinoa', 1],
  ['Salmon', 1],
];

const MINUTE = 60_000;
const DAY = 86_400_000;
const WINDOW_DAYS = 30;
/** share of items that are taken out of the cart again / of sessions that end in a purchase */
const REMOVE_RATE = 0.32;
const PURCHASE_RATE = 0.3;

export interface SeedCatalogueItem {
  _id: Types.ObjectId;
  name: string;
  category: string;
  imageUrl: string;
  pricePerUnit: number;
}

export interface SeedCartUser {
  id: Types.ObjectId;
  /** no meat / seafood / eggs */
  vegetarian: boolean;
  /** shopping sessions to generate */
  sessions: number;
  /** the user's newest session is left open: its items are the current cart */
  keepOpenCart: boolean;
}

export interface SeedCartEvent {
  user: Types.ObjectId;
  ingredient: Types.ObjectId;
  name: string;
  category: string;
  imageUrl: string;
  action: CartAction;
  quantity: number;
  unitPrice: number;
  seeded: true;
  createdAt: Date;
}

/** mulberry32: tiny deterministic PRNG, so the demo data (and its test) never changes between runs. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const weightOf = (name: string) => STAPLES.find(([n]) => n === name)?.[1] ?? 1;
const isMeatEgg = (i: SeedCatalogueItem) => i.category === 'Meat' || i.category === 'Seafood' || i.name === 'Eggs';

/** Pure generator (exported for the test): the events of every user plus the open cart of the users that keep one. */
export function buildSeedCartEvents(input: {
  catalogue: SeedCatalogueItem[];
  users: SeedCartUser[];
  now?: Date;
  seed?: number;
}): { events: SeedCartEvent[]; openCarts: Map<string, Array<{ ingredient: Types.ObjectId; quantity: number }>> } {
  const now = (input.now ?? new Date()).getTime();
  const rand = prng(input.seed ?? 20240601);
  const events: SeedCartEvent[] = [];
  const openCarts = new Map<string, Array<{ ingredient: Types.ObjectId; quantity: number }>>();
  const todayStart = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate());

  for (const user of input.users) {
    const pool = input.catalogue.filter((i) => !(user.vegetarian && isMeatEgg(i)));
    if (pool.length === 0) continue;

    for (let s = 0; s < user.sessions; s++) {
      const open = user.keepOpenCart && s === user.sessions - 1;

      // when: the open session is "40 minutes ago"; the others fall on a random day of the window, 07:00-22:00 UTC (never in the future)
      let base: number;
      if (open) {
        base = now - 40 * MINUTE;
      } else {
        base = todayStart - Math.floor(rand() * WINDOW_DAYS) * DAY + (7 * 60 + Math.floor(rand() * 15 * 60)) * MINUTE;
        if (base > now - 30 * MINUTE) base = now - 30 * MINUTE - Math.floor(rand() * 120) * MINUTE;
      }

      // what: 2-6 distinct items, popular ones more often
      // (the vegetarian demo profile is lactose intolerant: dairy is picked a bit less often)
      const weight = (c: SeedCatalogueItem) => weightOf(c.name) * (user.vegetarian && c.category === 'Dairy' ? 0.6 : 1);
      const candidates = [...pool];
      const lines: Array<{ item: SeedCatalogueItem; qty: number }> = [];
      const count = 2 + Math.floor(rand() * 5);
      for (let k = 0; k < count && candidates.length > 0; k++) {
        let r = rand() * candidates.reduce((sum, c) => sum + weight(c), 0);
        let idx = 0;
        for (; idx < candidates.length - 1; idx++) {
          r -= weight(candidates[idx]);
          if (r <= 0) break;
        }
        const [item] = candidates.splice(idx, 1);
        const qty = [1, 1, 1, 2, 2, 3][Math.floor(rand() * 6)] * (weightOf(item.name) >= 7 && rand() < 0.1 ? 2 : 1);
        lines.push({ item, qty });
      }

      const push = (item: SeedCatalogueItem, action: CartAction, quantity: number, at: number) =>
        events.push({
          user: user.id,
          ingredient: item._id,
          name: item.name,
          category: item.category,
          imageUrl: item.imageUrl,
          action,
          quantity,
          unitPrice: item.pricePerUnit,
          seeded: true,
          createdAt: new Date(at),
        });

      const left = new Map<string, number>();
      lines.forEach(({ item, qty }, i) => {
        push(item, 'add', qty, base + i * 45_000);
        left.set(String(item._id), qty);
      });

      if (!open) {
        let at = base + (lines.length + 4) * 45_000;
        for (const { item, qty } of lines) {
          if (rand() >= REMOVE_RATE) continue;
          const out = qty > 1 && rand() < 0.5 ? 1 : qty;
          push(item, 'remove', out, at);
          left.set(String(item._id), qty - out);
          at += 20_000;
        }
        if (rand() < PURCHASE_RATE) {
          at += 3 * MINUTE;
          for (const { item } of lines) {
            const remaining = left.get(String(item._id)) ?? 0;
            if (remaining <= 0) continue;
            push(item, 'purchase', remaining, at);
            at += 20_000;
          }
        }
      } else {
        openCarts.set(
          String(user.id),
          lines.map(({ item, qty }) => ({ ingredient: item._id, quantity: qty }))
        );
      }
    }
  }
  return { events, openCarts };
}

export const cartAnalyticsSeedModule: SeedModule = {
  name: 'cart-analytics',
  order: 95,

  async run(ctx: SeedContext): Promise<string> {
    const { demo, admin } = ctx.users;
    if (!demo && !admin) {
      ctx.log('  skipped: no demo or admin user');
      return 'skipped';
    }

    const existing = await CartEvent.countDocuments({ seeded: true });
    if (existing > 0 && !ctx.force) return `${existing} demo cart events already present`;

    const docs = await Ingredient.find({ name: { $in: STAPLES.map(([n]) => n) } })
      .select('name category image.url pricePerUnit')
      .lean();
    if (docs.length < 5) {
      ctx.log('  skipped: the store catalogue is not seeded yet (run the core seed first)');
      return 'skipped: no store ingredients';
    }
    const catalogue: SeedCatalogueItem[] = docs.map((d) => ({
      _id: d._id,
      name: d.name,
      category: d.category,
      imageUrl: d.image?.url ?? '',
      pricePerUnit: d.pricePerUnit,
    }));

    const users: SeedCartUser[] = [];
    if (demo) users.push({ id: demo._id, vegetarian: true, sessions: 34, keepOpenCart: true });
    if (admin) users.push({ id: admin._id, vegetarian: false, sessions: demo ? 22 : 56, keepOpenCart: false });
    const { events, openCarts } = buildSeedCartEvents({ catalogue, users });

    if (existing > 0) await CartEvent.deleteMany({ seeded: true });
    await CartEvent.insertMany(events, { ordered: false });

    // The demo user's current cart (the newest, still open session). A real snapshot is only replaced with --force.
    let snapshot = '';
    const open = demo ? openCarts.get(String(demo._id)) : undefined;
    if (demo && open?.length) {
      const items = open.flatMap((line) => {
        const ing = catalogue.find((c) => String(c._id) === String(line.ingredient));
        return ing ? [{ ingredient: ing._id, name: ing.name, quantity: line.quantity, unitPrice: ing.pricePerUnit }] : [];
      });
      const updatedAt = new Date(Math.max(...events.filter((e) => String(e.user) === String(demo._id)).map((e) => e.createdAt.getTime())));
      const kept = !ctx.force && (await CartSnapshot.exists({ user: demo._id }));
      if (items.length && !kept) {
        await CartSnapshot.findOneAndUpdate({ user: demo._id }, { $set: { items, ...cartTotals(items), updatedAt } }, { upsert: true });
        snapshot = `, demo cart of ${items.length} items`;
      }
    }

    return `${events.length} cart events over ${WINDOW_DAYS} days${snapshot}`;
  },
};

export default cartAnalyticsSeedModule;
