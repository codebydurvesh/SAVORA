import { MAX_RETRY_WAIT_SEC } from './config';
import { CONTRACT } from './contract';
import { assertSyntheticEmail } from './guard';
import { CookieJar, type HttpClient, type HttpResult, type RequestSpec } from './http';
import { generatePassword, syntheticEmail, syntheticName } from './secrets';
import { addAccount, removeAccount, writeState, type SimState, type StoredAccount } from './state';

/**
 * Synthetic identities. Every account is created through the PUBLIC register endpoint as `label-<random>@savora.test`
 * (reserved TLD: it can never receive mail), is recorded in `.sim-state.json` and is deleted again through the
 * app's own `DELETE /api/auth/me`. Real users, the seeded demo user and the admin are never touched.
 */

export type AccountRole = 'victim' | 'bystander' | 'enum-probe' | 'sess-probe' | 'vis-bystander' | 'vis-victim' | 'vis-legit' | 'extra';

export class Account {
  /** Owner jar: the account's own session cookies AND its trusted-device cookie (savora_did). */
  jar = new CookieJar();
  id: string | null = null;
  userRole: string | null = null;
  registered = false;
  deleted = false;
  /** Evidence of the registration (also the positive control for mass assignment). */
  registerResult: HttpResult | null = null;

  constructor(
    readonly role: AccountRole | string,
    readonly email: string,
    readonly name: string,
    readonly password: string
  ) {}

  /** Credentials as a login body. */
  credentials(): { email: string; password: string } {
    return { email: this.email, password: this.password };
  }
}

export interface StateStore {
  file: string;
  state: SimState;
}

export interface AccountDeps {
  http: HttpClient;
  store: StateStore;
  runId: string;
  log: (line: string) => void;
  /** Sleep function (injectable for tests). */
  sleep?: (ms: number) => Promise<void>;
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class AccountManager {
  readonly accounts: Account[] = [];
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly deps: AccountDeps) {
    this.sleep = deps.sleep ?? realSleep;
  }

  /** Builds an account object without registering it (used by attacks that register on their own). */
  create(role: AccountRole | string): Account {
    const email = syntheticEmail(role);
    const name = syntheticName(role);
    const local = email.split('@')[0] ?? '';
    return new Account(role, email, name, generatePassword([local, ...local.split('-')]));
  }

  private persist(account: Account): void {
    const stored: StoredAccount = {
      email: account.email,
      password: account.password,
      name: account.name,
      role: String(account.role),
      runId: this.deps.runId,
      createdAt: new Date().toISOString(),
    };
    this.deps.store.state = addAccount(this.deps.store.state, stored);
    writeState(this.deps.store.file, this.deps.store.state);
  }

  private unpersist(account: Account): void {
    this.deps.store.state = removeAccount(this.deps.store.state, account.email);
    writeState(this.deps.store.file, this.deps.store.state);
  }

  /** Registers the account through the public endpoint. Honours Retry-After (<= 150 s) once, as the plan requires. */
  async register(role: AccountRole | string): Promise<Account> {
    const account = this.create(role);
    this.persist(account); // before the request: a crash right now must still be cleanable
    let res = await this.postRegister(account);
    if (res.status === 429 && res.retryAfterSec !== null && res.retryAfterSec <= MAX_RETRY_WAIT_SEC) {
      this.deps.log(`  register hit the rate limit; waiting ${res.retryAfterSec}s (the shield doing its job)...`);
      await this.sleep((res.retryAfterSec + 1) * 1000);
      res = await this.postRegister(account);
    }
    account.registerResult = res;
    const user = userOf(res.json);
    if ((res.status === 201 || res.status === 200) && user) {
      account.registered = true;
      account.id = user.id;
      account.userRole = user.role;
    } else {
      this.unpersist(account);
    }
    this.accounts.push(account);
    return account;
  }

  /**
   * An account created OUTSIDE the HTTP client (typed into the real signup form by the visual mode): record it so the
   * clean-up deletes it. Its session lives in the browser; the clean-up logs in through the API with these credentials.
   */
  track(role: string, creds: { name: string; email: string; password: string }): Account {
    const account = new Account(role, creds.email, creds.name, creds.password);
    account.registered = true;
    this.persist(account);
    this.accounts.push(account);
    return account;
  }

  /**
   * A register call made by an attack (e.g. a hostile name) unexpectedly CREATED an account: adopt it, so the
   * clean-up deletes it again. Returns the adopted account (or null when the response carried no user).
   */
  adopt(role: string, res: HttpResult, creds: { name: string; email: string; password: string }, jar: CookieJar): Account | null {
    const user = userOf(res.json);
    if (!user || (res.status !== 201 && res.status !== 200)) return null;
    const account = new Account(role, creds.email, creds.name, creds.password);
    account.jar = jar;
    account.registered = true;
    account.id = user.id;
    account.userRole = user.role;
    account.registerResult = res;
    this.persist(account);
    this.accounts.push(account);
    return account;
  }

  private postRegister(account: Account): Promise<HttpResult> {
    return this.deps.http.post(CONTRACT.paths.register, { name: account.name, email: account.email, password: account.password }, { jar: account.jar });
  }

  /** Logs in with the account's OWNER jar (trusted device). */
  login(account: Account, jar: CookieJar = account.jar): Promise<HttpResult> {
    assertSyntheticEmail(account.email);
    return this.deps.http.post(CONTRACT.paths.login, account.credentials(), { jar });
  }

  /**
   * Request with the owner jar. Access tokens live 15 minutes: on a 401 the session is refreshed once
   * (POST /api/auth/refresh), and if that fails the owner logs in again. Only for synthetic accounts.
   */
  async asOwner(account: Account, spec: RequestSpec): Promise<HttpResult> {
    const { http } = this.deps;
    const first = await http.request({ ...spec, jar: account.jar, actingAs: account.email });
    if (first.status !== 401) return first;
    const refreshed = await http.request({ method: 'POST', path: CONTRACT.paths.refresh, jar: account.jar });
    if (refreshed.status !== 200) {
      const relog = await this.login(account);
      if (relog.status !== 200) return first;
    }
    return http.request({ ...spec, jar: account.jar, actingAs: account.email });
  }

  /** `GET /api/auth/me` with the owner jar (auto refresh). */
  me(account: Account): Promise<HttpResult> {
    return this.asOwner(account, { method: 'GET', path: CONTRACT.paths.me });
  }

  /** Deletes through the app's own cascade endpoint. Returns the final DELETE response. */
  async remove(account: Account): Promise<HttpResult | null> {
    if (account.deleted) return null;
    assertSyntheticEmail(account.email);
    const res = await this.asOwner(account, { method: 'DELETE', path: CONTRACT.paths.me, json: { password: account.password } });
    if (res.status === 200) {
      account.deleted = true;
      this.unpersist(account);
    }
    return res;
  }

  /** Deletes every account of this run; returns the number that are confirmed gone. Never throws. */
  async cleanupAll(): Promise<{ deleted: number; failed: string[] }> {
    let deleted = 0;
    const failed: string[] = [];
    for (const account of this.accounts) {
      if (!account.registered || account.deleted) continue;
      try {
        const res = await this.remove(account);
        if (res?.status === 200) deleted++;
        else failed.push(`${account.email} (HTTP ${res?.status ?? 'none'})`);
      } catch (err) {
        failed.push(`${account.email} (${(err as Error).message})`);
      }
    }
    return { deleted, failed };
  }

  /** `--cleanup` and crash recovery: delete leftovers recorded in the state file (fresh login, then DELETE). */
  async cleanupStored(stored: readonly StoredAccount[]): Promise<{ deleted: number; failed: string[] }> {
    let deleted = 0;
    const failed: string[] = [];
    for (const s of stored) {
      try {
        assertSyntheticEmail(s.email);
        const account = new Account(s.role, s.email, s.name, s.password);
        account.registered = true;
        const login = await this.login(account);
        if (login.status === 429 && login.retryAfterSec !== null && login.retryAfterSec <= MAX_RETRY_WAIT_SEC) {
          await this.sleep((login.retryAfterSec + 1) * 1000);
          await this.login(account);
        }
        if (!account.jar.has(CONTRACT.cookies.access)) {
          // Account probably never got created (or was already deleted): nothing to remove.
          this.unpersist(account);
          continue;
        }
        const res = await this.remove(account);
        if (res?.status === 200) deleted++;
        else failed.push(`${s.email} (HTTP ${res?.status ?? 'none'})`);
      } catch (err) {
        failed.push(`${s.email} (${(err as Error).message})`);
      }
    }
    return { deleted, failed };
  }
}

/** Extracts `{ id, role }` from a login/register/me envelope. */
export function userOf(json: unknown): { id: string; role: string; email?: string; name?: string; favorites?: string[] } | null {
  const root = json as { data?: { user?: Record<string, unknown> }; user?: Record<string, unknown> } | null;
  const u = root?.data?.user ?? root?.user;
  if (!u || typeof u !== 'object') return null;
  const id = typeof u._id === 'string' ? u._id : typeof u.id === 'string' ? u.id : null;
  if (!id) return null;
  return {
    id,
    role: typeof u.role === 'string' ? u.role : 'user',
    email: typeof u.email === 'string' ? u.email : undefined,
    name: typeof u.name === 'string' ? u.name : undefined,
    favorites: Array.isArray(u.favorites) ? u.favorites.map(String) : undefined,
  };
}
