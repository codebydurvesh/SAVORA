import { Types } from 'mongoose';
import { z } from 'zod';
import { ApiError, escapeRegex, isValidObjectId, type SessionUser } from '@/lib/api';
import { SYSTEM_USER_EMAIL } from '@/lib/constants';
import { deleteUserData } from '@/lib/security/account-delete';
import { logSecurityEvent } from '@/lib/security/audit';
import { Recipe } from '@/models/Recipe';
import { RefreshSession } from '@/models/RefreshSession';
import { User } from '@/models/User';
import type { AdminUserList, AdminUserRow } from '@/features/admin/types';
import { paginationOf, toAdminUserRow, type UserRowSource } from './serialize';
import type { userListQuerySchema } from './schemas';

const ROW_FIELDS = 'name email role blocked blockedAt createdAt security.lastLoginAt';

export interface AdminActionContext {
  actor: SessionUser;
  ip: string;
  requestId?: string;
}

/**
 * Users for one page + their recipe counts. Counts come from ONE aggregate over the page's ids (no N+1). Password and
 * refresh hashes are `select: false` AND not in `ROW_FIELDS`; the serializer copies fields by hand anyway.
 */
export async function findUserRows(filter: Record<string, unknown>, opts: { skip?: number; limit: number }): Promise<AdminUserRow[]> {
  const docs = (await User.find(filter)
    .select(ROW_FIELDS)
    .sort({ createdAt: -1, _id: -1 }) // _id tie-break keeps pages stable for users created in the same millisecond
    .skip(opts.skip ?? 0)
    .limit(opts.limit)
    .lean()) as unknown as Array<UserRowSource & { _id: Types.ObjectId }>;
  if (!docs.length) return [];

  const counts = await Recipe.aggregate<{ _id: Types.ObjectId; count: number }>([
    { $match: { author: { $in: docs.map((d) => d._id) } } }, // aggregate does not cast: these must be ObjectIds
    { $group: { _id: '$author', count: { $sum: 1 } } },
  ]);
  const byAuthor = new Map(counts.map((c) => [String(c._id), c.count]));
  return docs.map((d) => toAdminUserRow(d, byAuthor.get(String(d._id)) ?? 0));
}

/** GET /api/admin/users */
export async function listAdminUsers(q: z.infer<typeof userListQuerySchema>): Promise<AdminUserList> {
  const filter: Record<string, unknown> = {};
  // legacy documents have no `blocked` field: "not blocked" is `$ne: true`, never `false`
  if (q.status === 'blocked') filter.blocked = true;
  if (q.status === 'active') filter.blocked = { $ne: true };
  if (q.search) {
    const rx = { $regex: escapeRegex(q.search), $options: 'i' };
    filter.$or = [{ name: rx }, { email: rx }];
  }

  const [items, total] = await Promise.all([
    findUserRows(filter, { skip: (q.page - 1) * q.limit, limit: q.limit }),
    User.countDocuments(filter),
  ]);
  return { items, pagination: paginationOf(total, q.page, q.limit) };
}

type Target = UserRowSource & { _id: Types.ObjectId; email: string; role?: string };

async function loadTarget(id: string): Promise<Target> {
  if (!isValidObjectId(id)) throw new ApiError(400, 'Invalid user ID format');
  const target = (await User.findById(id).select(ROW_FIELDS).lean()) as unknown as Target | null;
  if (!target) throw new ApiError(404, 'User not found');
  return target;
}

/**
 * Who an administrator may block / delete. Order matters: the caller is an admin too, so "yourself" is tested before
 * "another admin" to give the more specific message.
 */
function assertModeratable(actor: SessionUser, target: Target, verb: 'block' | 'delete'): void {
  const done = verb === 'block' ? 'blocked' : 'deleted';
  if (String(target._id) === actor.id) throw new ApiError(400, `You cannot ${verb} your own account`);
  if (target.role === 'admin') throw new ApiError(403, `Administrator accounts cannot be ${done}`);
  if (target.email === SYSTEM_USER_EMAIL) throw new ApiError(403, `The system account cannot be ${done}`);
}

async function audit(ctx: AdminActionContext, target: Target, action: string, path: string, method: string, extra: Record<string, unknown> = {}) {
  await logSecurityEvent({
    type: 'admin_action',
    severity: 'low',
    ip: ctx.ip,
    path,
    method,
    userId: ctx.actor.id,
    email: target.email,
    blocked: false,
    requestId: ctx.requestId,
    details: { action, actorId: ctx.actor.id, targetId: String(target._id), ...extra },
  });
}

/** PATCH /api/admin/users/:id { blocked } */
export async function setUserBlocked(ctx: AdminActionContext, id: string, blocked: boolean): Promise<AdminUserRow> {
  const target = await loadTarget(id);
  const path = `/api/admin/users/${id}`;

  if (blocked) {
    assertModeratable(ctx.actor, target, 'block');
    const now = new Date();
    // Only the first block records who/when; a repeat is a no-op on those fields but still (re)revokes every session.
    // The tokenVersion bump kills every issued access + refresh token at once, the sessions are revoked on top
    // (same recipe as /api/auth/logout-all), and `getSessionUser` / login / refresh each refuse a blocked user themselves.
    await User.updateOne(
      { _id: target._id, blocked: { $ne: true } },
      { $set: { blocked: true, blockedAt: now, blockedBy: new Types.ObjectId(ctx.actor.id) }, $inc: { tokenVersion: 1 }, $unset: { refreshTokenHash: 1 } }
    );
    await RefreshSession.updateMany(
      { user: target._id, revokedAt: { $exists: false } },
      { $set: { revokedAt: now, revokedReason: 'logout_all' } }
    );
    if (target.blocked !== true) await audit(ctx, target, 'user_blocked', path, 'PATCH');
  } else {
    await User.updateOne({ _id: target._id }, { $set: { blocked: false }, $unset: { blockedAt: 1, blockedBy: 1 } });
    if (target.blocked === true) await audit(ctx, target, 'user_unblocked', path, 'PATCH');
  }

  const [row] = await findUserRows({ _id: target._id }, { limit: 1 });
  if (!row) throw new ApiError(404, 'User not found');
  return row;
}

/** DELETE /api/admin/users/:id - the same cascade as "delete my account" (recipes + images, comments, likes, plans, sessions ...). */
export async function deleteAdminUser(ctx: AdminActionContext, id: string): Promise<void> {
  const target = await loadTarget(id);
  assertModeratable(ctx.actor, target, 'delete');
  const summary = await deleteUserData(String(target._id));
  await audit(ctx, target, 'user_deleted', `/api/admin/users/${id}`, 'DELETE', { recipes: summary.recipes });
}
