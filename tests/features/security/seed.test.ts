import { describe, expect, it } from 'vitest';
import { securitySeedModule } from '@/lib/seed/modules/security';
import { runSeedModules } from '@/lib/seed/runner';
import { newEventId } from '@/lib/security/ids';
import { SecurityEvent } from '@/models/SecurityEvent';
import { setupTestDB } from '../../helpers';

setupTestDB();

describe('security seed module', () => {
  it('is registered as order 90 with the name `security`', () => {
    expect(securitySeedModule.name).toBe('security');
    expect(securitySeedModule.order).toBe(90);
  });

  it('inserts ~70 synthetic events over the last 24 h, flagged seed:true, from documentation addresses only', async () => {
    const logs: string[] = [];
    const results = await runSeedModules([securitySeedModule], { force: false, log: (m) => logs.push(m) });
    expect(results[0].error).toBeUndefined();
    expect(results[0].summary).toMatch(/70 synthetic security events/);

    const events = await SecurityEvent.find({ seed: true }).lean();
    expect(events).toHaveLength(70);
    const now = Date.now();
    for (const e of events) {
      expect(e.ip).toMatch(/^(203\.0\.113|198\.51\.100)\./);
      expect(now - e.createdAt.getTime()).toBeLessThan(25 * 3_600_000);
      expect(e.createdAt.getTime()).toBeLessThanOrEqual(now);
      expect(e.eventId).toMatch(/^EVT-/);
    }
    expect(new Set(events.map((e) => e.type)).size).toBeGreaterThanOrEqual(8);
    expect(events.some((e) => e.severity === 'critical')).toBe(true);
    expect(events.some((e) => !e.blocked)).toBe(true);
    // payloads are inert strings stored as text
    expect(events.some((e) => e.payload?.includes('$ne'))).toBe(true);
  });

  it('is idempotent: running it twice leaves exactly one set and never touches real events', async () => {
    const real = newEventId();
    await SecurityEvent.create({ eventId: real, type: 'sqli', severity: 'high', owasp: 'A03', blocked: true, ip: '127.0.0.1', path: '/api/auth/login' });
    await runSeedModules([securitySeedModule], { force: false, log: () => undefined });
    await runSeedModules([securitySeedModule], { force: true, log: () => undefined });
    expect(await SecurityEvent.countDocuments({ seed: true })).toBe(70);
    expect(await SecurityEvent.countDocuments({ eventId: real })).toBe(1);
  });

  it('ensures the TTL / unique indexes exist on all five security collections', async () => {
    await runSeedModules([securitySeedModule], { force: false, log: () => undefined });
    const { RateLimit } = await import('@/models/RateLimit');
    const { AuthThrottle } = await import('@/models/AuthThrottle');
    const { RefreshSession } = await import('@/models/RefreshSession');
    const { TrustedDevice } = await import('@/models/TrustedDevice');
    for (const model of [RateLimit, AuthThrottle, RefreshSession, TrustedDevice]) {
      const indexes = await model.collection.indexes();
      expect(indexes.some((i) => i.key.expireAt === 1 && i.expireAfterSeconds === 0), model.modelName).toBe(true);
    }
    const events = await SecurityEvent.collection.indexes();
    expect(events.some((i) => i.key.createdAt === 1 && typeof i.expireAfterSeconds === 'number')).toBe(true);
  });

  it('uses the same deterministic demo data on every run (stable screenshots)', async () => {
    await runSeedModules([securitySeedModule], { force: false, log: () => undefined });
    const first = (await SecurityEvent.find({ seed: true }).lean()).map((e) => `${e.type}|${e.ip}|${e.path}`).sort();
    await runSeedModules([securitySeedModule], { force: false, log: () => undefined });
    const second = (await SecurityEvent.find({ seed: true }).lean()).map((e) => `${e.type}|${e.ip}|${e.path}`).sort();
    expect(second).toEqual(first);
  });
});
