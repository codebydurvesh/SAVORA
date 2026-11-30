import { SYNTHETIC_DOMAIN } from './contract';

/**
 * Ethics guard (threat model section 9, T29): the simulator may only ever talk to the project's own system.
 *  - exact parsed-hostname allow-list: localhost, 127.0.0.1, ::1 + ATTACK_SIM_ALLOWED_HOSTS
 *  - a non-loopback host additionally needs ATTACK_SIM_CONFIRM_REMOTE=YES-I-OWN-THIS
 *  - credentials in the URL, non-http(s) schemes, look-alike hosts (localhost.evil.com, 127.0.0.1.nip.io) are refused
 *  - loopback names must RESOLVE to loopback (DNS-rebinding check), remote names are pinned to the resolved addresses
 *  - only synthetic *@savora.test identities may be registered, logged in or deleted
 * Everything here is pure (the DNS resolver is injected) so it is unit tested without a network.
 */

export const LOOPBACK_HOSTS: readonly string[] = ['localhost', '127.0.0.1', '::1'];
export const CONFIRM_PHRASE = 'YES-I-OWN-THIS';

export interface GuardEnv {
  ATTACK_SIM_ALLOWED_HOSTS?: string;
  ATTACK_SIM_CONFIRM_REMOTE?: string;
}

export interface Allowlist {
  hosts: ReadonlySet<string>;
  remoteConfirmed: boolean;
}

/** Lower-cases, strips IPv6 brackets and a trailing dot. `new URL('http://[::1]:3000').hostname` is `[::1]`. */
export function normaliseHostname(hostname: string): string {
  let h = hostname.trim().toLowerCase();
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  if (h.endsWith('.')) h = h.slice(0, -1);
  return h;
}

/** Parses the comma separated env list. Entries may carry a port; wildcards and paths are ignored (never allow patterns). */
export function parseAllowedHosts(value: string | undefined): string[] {
  if (!value) return [];
  const out: string[] = [];
  for (const rawEntry of value.split(',')) {
    let entry = rawEntry.trim().toLowerCase();
    if (!entry) continue;
    entry = entry.replace(/^[a-z]+:\/\//, '');
    if (entry.includes('/') || entry.includes('*') || entry.includes('@') || entry.includes(' ')) continue;
    // strip :port (but keep bare IPv6 such as ::1 or [::1])
    if (entry.startsWith('[')) {
      const end = entry.indexOf(']');
      entry = end > 0 ? entry.slice(0, end + 1) : entry;
    } else if ((entry.match(/:/g) ?? []).length === 1) {
      entry = entry.split(':')[0];
    }
    const h = normaliseHostname(entry);
    if (h) out.push(h);
  }
  return out;
}

export function buildAllowlist(env: GuardEnv): Allowlist {
  const hosts = new Set<string>(LOOPBACK_HOSTS);
  for (const h of parseAllowedHosts(env.ATTACK_SIM_ALLOWED_HOSTS)) hosts.add(h);
  return { hosts, remoteConfirmed: env.ATTACK_SIM_CONFIRM_REMOTE === CONFIRM_PHRASE };
}

export function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK_HOSTS.includes(normaliseHostname(hostname));
}

export function isHostAllowed(hostname: string, allow: Allowlist): boolean {
  return allow.hosts.has(normaliseHostname(hostname));
}

/** 127.0.0.0/8, ::1 and IPv4-mapped IPv6 loopback. */
export function isLoopbackAddress(address: string): boolean {
  const a = address.trim().toLowerCase();
  if (a === '::1' || a === '0:0:0:0:0:0:0:1') return true;
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(a)) return true;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(a);
  return mapped ? isLoopbackAddress(mapped[1]) : false;
}

/**
 * Redirect / navigation pinning: may the simulator follow or load this absolute URL?
 * (The HTTP client never follows redirects automatically; the browser route handler uses the same predicate.)
 */
export function isUrlAllowed(url: string | URL, allow: Allowlist): boolean {
  let u: URL;
  try {
    u = typeof url === 'string' ? new URL(url) : url;
  } catch {
    return false;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  if (u.username || u.password) return false;
  return isHostAllowed(u.hostname, allow);
}

export type TargetCheck =
  | { ok: true; url: URL; origin: string; hostname: string; loopback: boolean; allowlist: Allowlist }
  | { ok: false; reason: string };

/** Validates `--target`. Returns the origin only (any path/query in the input is dropped). */
export function checkTarget(raw: string, env: GuardEnv): TargetCheck {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: `"${raw}" is not a valid URL` };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, reason: `scheme "${url.protocol}" is not allowed (http or https only)` };
  }
  if (url.username || url.password) {
    return { ok: false, reason: 'URLs with embedded credentials are refused' };
  }
  const allowlist = buildAllowlist(env);
  const hostname = normaliseHostname(url.hostname);
  if (!hostname) return { ok: false, reason: 'empty hostname' };
  if (!isHostAllowed(hostname, allowlist)) {
    return {
      ok: false,
      reason: `host "${hostname}" is not on the allow-list (localhost, 127.0.0.1, ::1 or ATTACK_SIM_ALLOWED_HOSTS). The simulator only ever attacks the project's own system`,
    };
  }
  const loopback = isLoopbackHost(hostname);
  if (!loopback && !allowlist.remoteConfirmed) {
    return {
      ok: false,
      reason: `host "${hostname}" is not loopback: also set ATTACK_SIM_CONFIRM_REMOTE=${CONFIRM_PHRASE} to confirm you own it`,
    };
  }
  return { ok: true, url: new URL(url.origin), origin: url.origin, hostname, loopback, allowlist };
}

export interface ResolvedAddress {
  address: string;
  family: number;
}
export type Resolver = (hostname: string) => Promise<ResolvedAddress[]>;

/** Default resolver (OS resolver). Imported lazily so the pure parts of this module stay trivially testable. */
export const defaultResolver: Resolver = async (hostname) => {
  const dns = await import('node:dns/promises');
  const list = await dns.lookup(hostname, { all: true });
  return list.map((a) => ({ address: a.address, family: a.family }));
};

export type ResolutionCheck = { ok: true; addresses: ResolvedAddress[] } | { ok: false; reason: string };

/**
 * DNS-rebinding defence: a loopback NAME must resolve only to loopback addresses (a poisoned hosts file or a
 * rebinding trick would otherwise point "localhost" at somebody else's machine). Literal IPs need no lookup.
 * The returned addresses are what the HTTP client pins its connections to.
 */
export async function verifyResolution(target: { hostname: string; loopback: boolean }, resolver: Resolver = defaultResolver): Promise<ResolutionCheck> {
  const host = target.hostname;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return { ok: true, addresses: [{ address: host, family: 4 }] };
  if (host.includes(':')) return { ok: true, addresses: [{ address: host, family: 6 }] };
  let addresses: ResolvedAddress[];
  try {
    addresses = await resolver(host);
  } catch (err) {
    return { ok: false, reason: `could not resolve "${host}": ${(err as Error).message}` };
  }
  if (addresses.length === 0) return { ok: false, reason: `"${host}" resolved to no addresses` };
  if (target.loopback) {
    const bad = addresses.find((a) => !isLoopbackAddress(a.address));
    if (bad) return { ok: false, reason: `"${host}" resolves to ${bad.address}, which is not loopback (DNS rebinding check failed)` };
  }
  return { ok: true, addresses };
}

// ---------------------------------------------------------------------------------------------------------------
// Synthetic identities
// ---------------------------------------------------------------------------------------------------------------

const SYNTHETIC_EMAIL_RE = new RegExp(`^[a-z0-9]+(?:-[a-z0-9]+)*-[a-z0-9]{6,12}@${SYNTHETIC_DOMAIN.replace('.', '\\.')}$`);

/** `label-<random>@savora.test`: the only account shape the simulator will register, log in as or delete. */
export function isSyntheticEmail(email: unknown): email is string {
  return typeof email === 'string' && email.length <= 80 && SYNTHETIC_EMAIL_RE.test(email);
}

export function assertSyntheticEmail(email: unknown, what = 'account'): asserts email is string {
  if (!isSyntheticEmail(email)) {
    throw new GuardError(`refusing to use a non-synthetic ${what} (only *@${SYNTHETIC_DOMAIN} is allowed)`);
  }
}

const PLAIN_EMAIL_RE = /^[^\s@'"<>{}$]+@[^\s@'"<>{}$]+\.[^\s@'"<>{}$]+$/;

/**
 * For ATTACK payloads in an `email` field. The payload may be an operator object or an inert string, but it must never be a
 * plain-looking real address that is not synthetic (that would be an attack on a real person).
 */
export function assertAttackEmailIsInert(value: unknown): void {
  if (typeof value === 'string' && PLAIN_EMAIL_RE.test(value) && !isSyntheticEmail(value)) {
    throw new GuardError(`refusing to send an attack against a real-looking address "${value}"`);
  }
}

export class GuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GuardError';
  }
}

/** The admin evidence login has its own, explicit path: it is only allowed for the configured SEED_ADMIN_EMAIL. */
export function isAdminEvidenceEmail(email: string, configuredAdminEmail: string | undefined): boolean {
  return !!configuredAdminEmail && email.trim().toLowerCase() === configuredAdminEmail.trim().toLowerCase();
}
