import { createHash } from 'node:crypto';
import { AuthThrottle, type IAuthThrottle } from '@/models/AuthThrottle';
import { maskEmail } from './sanitize';

/**
 * SMART LOCKOUT (cf. Microsoft Smart Lockout) - the whole point is that an attacker can NOT lock the real owner out.
 *
 *  pair    (IP, account): 5 failures lock only that pair for 30 s x 2^(strikes-1), cap 1 h; strikes decay after 24 h.
 *          Unknown e-mails lock identically, so a lock reveals nothing about which accounts exist.
 *  ip      distinct failing accounts from one IP: 20 within 5 min -> 120 s cooldown (credential stuffing), UNFAMILIAR clients only.
 *  device  a trusted-device cookie (valid for that very account) bypasses pair/ip locks; its own failures lock it after
 *          10 in 15 min for 5 min.
 *  account distinct IPs failing on one account is DETECTED (event) but never enforced - a global lock would be an
 *          attacker-controlled denial of service against every user.
 */
export const PAIR_MAX_FAILS = 5;
export const LOCK_BASE_SEC = 30;
export const LOCK_CAP_SEC = 3600;
export const STRIKE_MEMORY_SEC = 24 * 3600;
export const PAIR_WINDOW_SEC = 15 * 60;
export const IP_DISTINCT_BUDGET = 20;
export const IP_WINDOW_SEC = 5 * 60;
export const IP_COOLDOWN_SEC = 120;
export const DEVICE_MAX_FAILS = 10;
export const DEVICE_WINDOW_SEC = 15 * 60;
export const DEVICE_LOCK_SEC = 5 * 60;
export const DISTRIBUTED_MIN_FAILS = 15;
export const DISTRIBUTED_MIN_IPS = 4;
export const DISTRIBUTED_WINDOW_SEC = 15 * 60;

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
export const pairKey = (ip: string, email: string) => `p:${sha(`${ip}|${email}`).slice(0, 32)}`;
export const ipKey = (ip: string) => `i:${sha(ip).slice(0, 32)}`;
export const deviceKey = (tokenHash: string) => `d:${tokenHash.slice(0, 32)}`;
export const accountKey = (email: string) => `a:${sha(email).slice(0, 32)}`;

/** Lock length after the n-th strike: 30 s, 60 s, 120 s ... capped at 1 h. */
export function lockSecForStrike(strikes: number): number {
  return Math.min(LOCK_BASE_SEC * 2 ** Math.max(0, strikes - 1), LOCK_CAP_SEC);
}

export interface LoginCtx {
  ip: string;
  /** normalised (lower-case) e-mail, whether or not the account exists */
  email: string;
  /** sha256 of a trusted-device token that belongs to THIS account, when the client presented one */
  familiarDeviceHash?: string | null;
}

export interface LockStatus {
  blocked: boolean;
  retryAfterSec: number;
  scope?: 'pair' | 'ip' | 'device';
}

const secUntil = (d: Date | undefined, now: number) => (d ? Math.max(0, Math.ceil((d.getTime() - now) / 1000)) : 0);

/** Called BEFORE the password is checked. Pure reads: it never changes any state. */
export async function checkLoginAllowed(ctx: LoginCtx, now = Date.now()): Promise<LockStatus> {
  if (ctx.familiarDeviceHash) {
    const d = await AuthThrottle.findOne({ key: deviceKey(ctx.familiarDeviceHash) }).select('lockUntil').lean();
    const wait = secUntil(d?.lockUntil, now);
    return wait > 0 ? { blocked: true, retryAfterSec: wait, scope: 'device' } : { blocked: false, retryAfterSec: 0 };
  }
  const [pair, ip] = await Promise.all([
    AuthThrottle.findOne({ key: pairKey(ctx.ip, ctx.email) }).select('lockUntil').lean(),
    AuthThrottle.findOne({ key: ipKey(ctx.ip) }).select('lockUntil').lean(),
  ]);
  const pairWait = secUntil(pair?.lockUntil, now);
  if (pairWait > 0) return { blocked: true, retryAfterSec: pairWait, scope: 'pair' };
  const ipWait = secUntil(ip?.lockUntil, now);
  if (ipWait > 0) return { blocked: true, retryAfterSec: ipWait, scope: 'ip' };
  return { blocked: false, retryAfterSec: 0 };
}

export interface FailureOutcome {
  /** this failure engaged a pair / device lock */
  lockedNow: boolean;
  lockSec?: number;
  /** this failure tripped the IP credential-stuffing budget */
  ipCooldownNow: boolean;
  /** this failure completed the "many IPs against one account" pattern (detection only) */
  distributed: boolean;
}

/** Called after a WRONG password (or an unknown e-mail). */
export async function recordLoginFailure(ctx: LoginCtx, now = Date.now()): Promise<FailureOutcome> {
  const out: FailureOutcome = { lockedNow: false, ipCooldownNow: false, distributed: false };
  const at = new Date(now);

  // ---- familiar device: only its own bucket counts
  if (ctx.familiarDeviceHash) {
    const key = deviceKey(ctx.familiarDeviceHash);
    await AuthThrottle.updateOne(
      { key, lastFailAt: { $lt: new Date(now - DEVICE_WINDOW_SEC * 1000) } },
      { $set: { fails: 0 } }
    );
    const doc = await AuthThrottle.findOneAndUpdate(
      { key },
      {
        $inc: { fails: 1 },
        $set: { kind: 'device', lastFailAt: at, expireAt: new Date(now + (DEVICE_WINDOW_SEC + DEVICE_LOCK_SEC) * 1000) },
        $setOnInsert: { windowStart: at, strikes: 0, distinct: [] },
      },
      { upsert: true, new: true }
    ).lean();
    if (doc && doc.fails >= DEVICE_MAX_FAILS) {
      const res = await AuthThrottle.updateOne(
        { key, fails: doc.fails },
        { $set: { fails: 0, lockUntil: new Date(now + DEVICE_LOCK_SEC * 1000) } }
      );
      if (res.modifiedCount) {
        out.lockedNow = true;
        out.lockSec = DEVICE_LOCK_SEC;
      }
    }
    return out;
  }

  // ---- unfamiliar client: (IP, account) pair
  const pk = pairKey(ctx.ip, ctx.email);
  await AuthThrottle.updateOne(
    {
      key: pk,
      lastFailAt: { $lt: new Date(now - PAIR_WINDOW_SEC * 1000) },
      $or: [{ lockUntil: { $exists: false } }, { lockUntil: { $lt: at } }],
    },
    { $set: { fails: 0 } }
  );
  const pair = await AuthThrottle.findOneAndUpdate(
    { key: pk },
    {
      $inc: { fails: 1 },
      $set: {
        kind: 'pair',
        lastFailAt: at,
        emailMasked: maskEmail(ctx.email),
        ip: ctx.ip,
        expireAt: new Date(now + STRIKE_MEMORY_SEC * 1000),
      },
      $setOnInsert: { windowStart: at, strikes: 0, distinct: [] },
    },
    { upsert: true, new: true }
  ).lean();
  if (pair && pair.fails >= PAIR_MAX_FAILS) {
    const strikes = pair.strikes + 1;
    const lockSec = lockSecForStrike(strikes);
    const res = await AuthThrottle.updateOne(
      { key: pk, fails: pair.fails },
      { $set: { fails: 0, strikes, lockUntil: new Date(now + lockSec * 1000), expireAt: new Date(now + (lockSec + STRIKE_MEMORY_SEC) * 1000) } }
    );
    if (res.modifiedCount) {
      out.lockedNow = true;
      out.lockSec = lockSec;
    }
  }

  // ---- IP: distinct failing accounts (credential stuffing)
  const ik = ipKey(ctx.ip);
  const acct = sha(ctx.email).slice(0, 12);
  await AuthThrottle.updateOne(
    { key: ik, windowStart: { $lt: new Date(now - IP_WINDOW_SEC * 1000) }, $or: [{ lockUntil: { $exists: false } }, { lockUntil: { $lt: at } }] },
    { $set: { fails: 0, distinct: [], windowStart: at } }
  );
  const ip = await AuthThrottle.findOneAndUpdate(
    { key: ik },
    {
      $inc: { fails: 1 },
      $addToSet: { distinct: acct },
      $set: { kind: 'ip', ip: ctx.ip, lastFailAt: at, expireAt: new Date(now + (IP_WINDOW_SEC + IP_COOLDOWN_SEC) * 1000) },
      $setOnInsert: { windowStart: at, strikes: 0 },
    },
    { upsert: true, new: true }
  ).lean();
  const ipLocked = !!ip?.lockUntil && ip.lockUntil.getTime() > now;
  if (ip && !ipLocked && ip.distinct.length >= IP_DISTINCT_BUDGET) {
    const res = await AuthThrottle.updateOne(
      { key: ik, $or: [{ lockUntil: { $exists: false } }, { lockUntil: { $lt: at } }] },
      { $set: { lockUntil: new Date(now + IP_COOLDOWN_SEC * 1000), distinct: [], fails: 0, windowStart: at }, $inc: { strikes: 1 } }
    );
    if (res.modifiedCount) out.ipCooldownNow = true;
  }

  // ---- account: many IPs against one account -> detect only
  const ak = accountKey(ctx.email);
  await AuthThrottle.updateOne(
    { key: ak, windowStart: { $lt: new Date(now - DISTRIBUTED_WINDOW_SEC * 1000) } },
    { $set: { fails: 0, distinct: [], strikes: 0, windowStart: at } }
  );
  const account = await AuthThrottle.findOneAndUpdate(
    { key: ak },
    {
      $inc: { fails: 1 },
      $addToSet: { distinct: sha(ctx.ip).slice(0, 12) },
      $set: { kind: 'account', emailMasked: maskEmail(ctx.email), lastFailAt: at, expireAt: new Date(now + DISTRIBUTED_WINDOW_SEC * 1000) },
      $setOnInsert: { windowStart: at, strikes: 0 },
    },
    { upsert: true, new: true }
  ).lean();
  if (account && account.strikes === 0 && account.fails >= DISTRIBUTED_MIN_FAILS && account.distinct.length >= DISTRIBUTED_MIN_IPS) {
    const res = await AuthThrottle.updateOne({ key: ak, strikes: 0 }, { $set: { strikes: 1 } });
    if (res.modifiedCount) out.distributed = true;
  }
  return out;
}

/** Called after a SUCCESSFUL login: clears only THIS pair (or this device); nobody else's state. */
export async function recordLoginSuccess(ctx: LoginCtx): Promise<void> {
  if (ctx.familiarDeviceHash) {
    await AuthThrottle.deleteOne({ key: deviceKey(ctx.familiarDeviceHash) });
    return;
  }
  await AuthThrottle.deleteOne({ key: pairKey(ctx.ip, ctx.email) });
}

export interface LockDTO {
  id: string;
  kind: 'pair' | 'ip' | 'device';
  emailMasked?: string;
  ip?: string;
  fails: number;
  strikes: number;
  lockUntil: string;
  retryAfterSec: number;
}

function toLockDTO(d: Pick<IAuthThrottle, '_id' | 'kind' | 'emailMasked' | 'ip' | 'fails' | 'strikes' | 'lockUntil'>, now: number): LockDTO {
  return {
    id: String(d._id),
    kind: d.kind as LockDTO['kind'],
    emailMasked: d.emailMasked,
    ip: d.ip,
    fails: d.fails,
    strikes: d.strikes,
    lockUntil: d.lockUntil!.toISOString(),
    retryAfterSec: secUntil(d.lockUntil, now),
  };
}

/** Currently active locks (for the Security Center). */
export async function listActiveLocks(now = Date.now()): Promise<LockDTO[]> {
  const docs = await AuthThrottle.find({ kind: { $in: ['pair', 'ip', 'device'] }, lockUntil: { $gt: new Date(now) } })
    .sort({ lockUntil: -1 })
    .limit(100)
    .select('kind emailMasked ip fails strikes lockUntil')
    .lean();
  return docs.map((d) => toLockDTO(d, now));
}

export async function countActiveLocks(now = Date.now()): Promise<number> {
  return AuthThrottle.countDocuments({ kind: { $in: ['pair', 'ip', 'device'] }, lockUntil: { $gt: new Date(now) } });
}

/** Admin "Unlock": forgets the lock AND its strike history. */
export async function unlockById(id: string): Promise<boolean> {
  const res = await AuthThrottle.deleteOne({ _id: id, kind: { $in: ['pair', 'ip', 'device'] } });
  return res.deletedCount > 0;
}
