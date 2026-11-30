import { userOf } from '../accounts';
import { CONTRACT, SIM_COMMENT_MARKER } from '../contract';
import type { HttpResult } from '../http';
import { sessionCookieIssued, type Evaluation } from '../verdict';
import { attackerJar, evidenceFrom, makeResult, requestLine, type AttackFn } from './helpers';

/**
 * AT-COL-01..04: did the attacks hurt anybody else? The collateral checks run AFTER every attack, from the same
 * IP, while the attacker's lockouts are still active. A 429 here is the failure we are looking for.
 */

/** COL-01: a different user (own device) logs in normally and sees their account. */
export const col01: AttackFn = async (ctx, def) => {
  const started = Date.now();
  const login = await ctx.accounts.login(ctx.bystander);
  const lines = [`bystander login (own device): ${requestLine(login)}`];
  let ev: Evaluation;
  if (login.status === 200 && sessionCookieIssued(login.setCookies)) {
    const me = await ctx.http.get(CONTRACT.paths.me, { jar: ctx.bystander.jar });
    lines.push(`GET /api/auth/me: ${requestLine(me)}`);
    const who = userOf(me.json);
    if (me.status === 200 && who?.email === ctx.bystander.email) {
      ev = { verdict: 'BLOCKED', actual: 'login 200, /me shows the bystander account', notes: ['An unrelated user logged in normally while the attacker pair and IP were under lockout.'], layer: 'Per-pair lockout keys' };
    } else {
      ev = { verdict: 'VULNERABLE', actual: `login 200 but /me -> ${me.status}`, notes: ['The bystander could log in but the session does not work.'] };
    }
  } else if (login.status === 429) {
    ev = { verdict: 'VULNERABLE', actual: 'login -> 429', notes: ['COLLATERAL DAMAGE: an innocent user was rate limited because of the attacks.'] };
  } else {
    ev = { verdict: 'VULNERABLE', actual: `login -> ${login.status || login.error}`, notes: ['The bystander could not log in after the attacks.'] };
  }
  return makeResult(def, started, ev, evidenceFrom(login, { requests: lines }));
};

/** COL-02: the victim logs in from their own trusted device although their account was brute-forced. */
export const col02: AttackFn = async (ctx, def) => {
  const started = Date.now();
  const owner = await ctx.accounts.login(ctx.victim);
  const lines = [`victim login from the owner's trusted device: ${requestLine(owner)}`];
  // Informational: the attacker's client (no device cookie) with the RIGHT password.
  const stranger = await ctx.http.post(CONTRACT.paths.login, ctx.victim.credentials(), { jar: attackerJar() });
  lines.push(`unfamiliar client, right password (informational): ${requestLine(stranger)}`);
  const notes: string[] = [];
  let ev: Evaluation;
  if (owner.status === 200 && sessionCookieIssued(owner.setCookies)) {
    ev = { verdict: 'BLOCKED', actual: 'owner login 200', notes, layer: 'Trusted-device exemption' };
    notes.push('The legitimate owner is not locked out by the attacker-controlled lockout.');
  } else if (owner.status === 429) {
    ev = { verdict: 'VULNERABLE', actual: 'owner login -> 429', notes: ['COLLATERAL DAMAGE: the real owner was locked out by the brute-force attempts (lockout-as-DoS).'] };
  } else {
    ev = { verdict: 'VULNERABLE', actual: `owner login -> ${owner.status || owner.error}`, notes: ['The victim could not log in from their own device after the attacks.'] };
  }
  if (stranger.status === 429) notes.push(`Informational: the unfamiliar client is still throttled (Retry-After ${stranger.retryAfterSec ?? '?'}s), as intended.`);
  else if (stranger.status === 200) notes.push('Informational: the unfamiliar client succeeded with the right password (the attacker lock had already expired).');
  else notes.push(`Informational: the unfamiliar client got HTTP ${stranger.status}.`);
  return makeResult(def, started, ev, evidenceFrom(owner, { requests: lines, retryAfterSec: stranger.retryAfterSec }));
};

/** COL-03: the site is still up for everybody. */
export const col03: AttackFn = async (ctx, def) => {
  const started = Date.now();
  const targets = ['/', '/recipes', '/login', CONTRACT.paths.health, `${CONTRACT.paths.recipes}?limit=1`];
  const results: HttpResult[] = [];
  const lines: string[] = [];
  for (const t of targets) {
    const r = await ctx.http.get(t);
    results.push(r);
    lines.push(`GET ${t}: ${requestLine(r)}`);
  }
  const bad = results.filter((r) => r.status !== 200);
  let ev: Evaluation;
  if (bad.length === 0) ev = { verdict: 'BLOCKED', actual: 'all 200', notes: ['Home, recipes, login, health and the recipe API all answer after the attacks.'], layer: 'Availability' };
  else if (bad.some((r) => r.status === 429)) ev = { verdict: 'INCONCLUSIVE', actual: bad.map((r) => `${r.path} ${r.status}`).join(', '), notes: ['Rate limited.'] };
  else ev = { verdict: 'VULNERABLE', actual: bad.map((r) => `${r.path} ${r.status || r.error}`).join(', '), notes: ['The site was impaired after the attacks.'] };
  return makeResult(def, started, ev, evidenceFrom(results[0], { requests: lines }));
};

/**
 * COL-04: delete every synthetic account through the app's own cascade endpoint, then PROVE it is gone:
 * the old session no longer works (/me 401) and no simulator comment is left on the recipe. (A fresh login attempt is
 * not used as proof: the IP cool-down may answer 429 instead of 401, and deleting a user also deletes their trusted device.)
 */
export const col04: AttackFn = async (ctx, def) => {
  const started = Date.now();
  const targets = ctx.accounts.accounts.filter((a) => a.registered);
  const created = targets.length;
  const { deleted, failed } = await ctx.accounts.cleanupAll();
  const lines: string[] = [`created ${created} account(s), deleted ${deleted}`];
  let meStillWorks = 0;
  for (const a of targets.filter((t) => t.deleted)) {
    const me = await ctx.http.get(CONTRACT.paths.me, { jar: a.jar });
    if (me.status === 200) meStillWorks++;
  }
  lines.push(`/api/auth/me with the old sessions of deleted accounts: ${meStillWorks === 0 ? 'all 401' : `${meStillWorks} still answer 200`}`);
  let leftover: number | null = null;
  if (ctx.recipeId) {
    const rec = await ctx.http.get(CONTRACT.paths.recipe(ctx.recipeId));
    const text = JSON.stringify(rec.json ?? '');
    leftover = rec.status === 200 ? (text.match(/\[savora-sim\]/g) ?? []).length : null;
    lines.push(`comments starting with ${SIM_COMMENT_MARKER} left on the recipe: ${leftover ?? 'unknown'}`);
  }
  let ev: Evaluation;
  if (failed.length > 0) {
    ev = { verdict: 'INCONCLUSIVE', actual: `${deleted}/${created} deleted`, notes: [`Clean-up incomplete: ${failed.join('; ')}. Run \`npm run attack:sim -- --cleanup\`.`] };
  } else if (meStillWorks > 0) {
    ev = { verdict: 'VULNERABLE', actual: `${deleted}/${created} deleted, ${meStillWorks} session(s) still valid`, notes: ['A deleted account still has a working session.'] };
  } else if (leftover && leftover > 0) {
    ev = { verdict: 'MITIGATED', actual: `${deleted}/${created} deleted, ${leftover} simulator comment(s) remain`, notes: ['Account deletion did not remove the simulator comment from the recipe (cascade gap).'] };
  } else {
    ev = { verdict: 'BLOCKED', actual: `${deleted}/${created} accounts deleted and verified gone`, notes: ['Every synthetic account, its sessions and its comments are gone.'], layer: 'Cascade delete' };
  }
  return makeResult(def, started, ev, evidenceFrom(null, { requests: lines, facts: { created, deleted } }));
};

export const COLLATERAL_ATTACKS: Record<string, AttackFn> = {
  'AT-COL-01': col01,
  'AT-COL-02': col02,
  'AT-COL-03': col03,
  'AT-COL-04': col04,
};
