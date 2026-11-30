import { CONTRACT } from './contract';
import type { AdminCreds } from './env';
import { CookieJar, type HttpClient, type HttpResult } from './http';

/**
 * Admin evidence (optional): the seeded admin logs in once, through a READ-ONLY client limited to GET /api/security/**,
 * so every EVT reference the app handed to the attacker can be looked up in the Security Center feed.
 * Credentials come from `.env.local`, are never printed, and are only ever sent to the app's own login endpoint.
 */

function eventsOf(json: unknown): { eventId?: string; createdAt?: string; type?: string }[] | null {
  const root = json as { data?: { events?: unknown }; events?: unknown } | null;
  const list = root?.data?.events ?? root?.events;
  return Array.isArray(list) ? (list as { eventId?: string; createdAt?: string; type?: string }[]) : null;
}

export class AdminEvidence {
  private readonly jar = new CookieJar();
  private loggedIn = false;
  feedCalls = 0;

  constructor(
    private readonly http: HttpClient,
    private readonly creds: AdminCreds,
    private readonly log: (line: string) => void
  ) {}

  get available(): boolean {
    return this.loggedIn;
  }

  async login(): Promise<boolean> {
    const res = await this.http.post(CONTRACT.paths.login, { email: this.creds.email, password: this.creds.password }, { jar: this.jar, admin: true });
    this.loggedIn = res.status === 200 && this.jar.has(CONTRACT.cookies.access);
    if (!this.loggedIn) this.log(`  admin evidence login unavailable (HTTP ${res.status || res.error}); event references will be reported as unverified`);
    return this.loggedIn;
  }

  private async get(path: string): Promise<HttpResult | null> {
    if (!this.loggedIn) return null;
    this.feedCalls++;
    let res = await this.http.get(path, { jar: this.jar });
    if (res.status === 401) {
      const refreshed = await this.http.request({ method: 'POST', path: CONTRACT.paths.refresh, jar: this.jar }).catch(() => null);
      // The read-only client refuses POST refresh by design: fall back to a fresh admin login.
      if (!refreshed || refreshed.status !== 200) {
        if (await this.login()) res = await this.http.get(path, { jar: this.jar });
      }
    }
    return res;
  }

  /** Which of `refs` exist in the feed? null = could not be checked. Bulk lookups of <= 50 refs per call. */
  async verifyRefs(refs: readonly string[], settleMs: number): Promise<Map<string, boolean> | null> {
    if (!this.loggedIn || refs.length === 0) return null;
    const wanted = [...new Set(refs)];
    const found = new Set<string>();
    const lookup = async (list: string[]): Promise<boolean> => {
      for (let i = 0; i < list.length; i += 50) {
        const chunk = list.slice(i, i + 50);
        const res = await this.get(`${CONTRACT.paths.securityEvents}?refs=${chunk.join(',')}&limit=100`);
        const events = res && res.status === 200 ? eventsOf(res.json) : null;
        if (!events) return false;
        for (const e of events) if (e.eventId) found.add(e.eventId.toUpperCase());
      }
      return true;
    };
    if (settleMs > 0) await new Promise((r) => setTimeout(r, settleMs));
    if (!(await lookup(wanted))) return null;
    const missing = wanted.filter((r) => !found.has(r));
    if (missing.length > 0) {
      await new Promise((r) => setTimeout(r, Math.max(settleMs, 500) * 2));
      await lookup(missing);
    }
    return new Map(wanted.map((r) => [r, found.has(r)] as const));
  }

  /** Number of events of `type` created since `sinceIso` (null = unavailable). */
  async countEvents(type: string, sinceIso: string): Promise<number | null> {
    const res = await this.get(`${CONTRACT.paths.securityEvents}?type=${encodeURIComponent(type)}&limit=100`);
    const events = res && res.status === 200 ? eventsOf(res.json) : null;
    if (!events) return null;
    const since = Date.parse(sinceIso);
    return events.filter((e) => e.type === type && (!e.createdAt || Date.parse(e.createdAt) >= since - 2000)).length;
  }
}
