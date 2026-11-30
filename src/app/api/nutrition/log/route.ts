import { ApiError, apiHandler, ok, parseBody, parseQuery } from '@/lib/api';
import { buildEntryFields, dayView, MAX_ENTRIES_PER_DAY, toLogEntry } from '@/features/nutrition/lib/server/log-service';
import { dayQuery, logCreate } from '@/features/nutrition/lib/schemas';
import { NutritionLog } from '@/models/NutritionLog';

export const runtime = 'nodejs';

/** GET /api/nutrition/log?date=YYYY-MM-DD - one day: entries, totals, per-meal totals and the user's targets. */
export const GET = apiHandler(
  async (req, { user }) => {
    const { date } = parseQuery(req, dayQuery);
    return dayView(user!.id, date);
  },
  { auth: 'required', rateLimit: { key: 'nutrition:log', limit: 120, windowSec: 60 } }
);

/** POST /api/nutrition/log - add a recipe / food / custom entry (snapshot of the nutrients at logging time). */
export const POST = apiHandler(
  async (req, { user }) => {
    const input = await parseBody(req, logCreate);
    const count = await NutritionLog.countDocuments({ user: user!.id, date: input.date });
    if (count >= MAX_ENTRIES_PER_DAY) throw new ApiError(409, `You can log up to ${MAX_ENTRIES_PER_DAY} entries per day.`);

    const fields = await buildEntryFields(input);
    const doc = await NutritionLog.create({ ...fields, user: user!.id, date: input.date, meal: input.meal, loggedAt: new Date() });
    return ok(toLogEntry(doc.toObject()), { status: 201 });
  },
  { auth: 'required', rateLimit: { key: 'nutrition:logw', limit: 60, windowSec: 60 } }
);
