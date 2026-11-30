import type { BrowserContext, Page, Response } from '@playwright/test';
import { type Account, type AccountManager } from '../accounts';
import { CONTRACT, SIM_COMMENT_MARKER } from '../contract';
import { getDef } from '../catalogue';
import { makeResult } from '../attacks/helpers';
import { generatePassword, randomId, syntheticEmail, syntheticName } from '../secrets';
import type { AttackResult, Evidence, Verdict } from '../types';
import { evaluateBlocked, evaluateBruteForce, evaluateFraming, extractRef, extractRetryAfter, sessionCookieIssued, type Attempt, type Evaluation, type Probe } from '../verdict';
import { attackTitle, modeForVerdict, resultTitle, type BannerState } from './banner';
import { disableClientValidation, firstSelector, screenshotJpeg, setPasswordVisible, typeInto, type DialogLog } from './browser';

/** The visual scenes V1..V10: the same attacks, typed into the REAL pages of the running app. */

export interface SceneEnv {
  origin: string;
  /** `--fast`: no typing delay, no pauses (tests / debugging). */
  fast: boolean;
  typeDelayMs: number;
  pauseMs: number;
  total: number;
  /** 1-based index of the scene being run (incremented by `begin`). */
  index: number;
  attackPage: Page;
  attackContext: BrowserContext;
  attackDialogs: DialogLog;
  accounts: AccountManager;
  visVictim: Account | null;
  visBystander: Account | null;
  recipeId: string | null;
  /** Shield refs collected from the scenes (looked up in the live feed by V9). */
  refs: string[];
  admin: { page: Page; dialogs: DialogLog } | null;
  /** Opens another browser context in a NEW window (fresh cookies = a different device/person). */
  openWindow: (label: string) => Promise<{ context: BrowserContext; page: Page; dialogs: DialogLog }>;
  log: (line: string) => void;
}

/** After a navigation: wait for the load event plus a short margin so React has hydrated before we type into controlled inputs. */
async function settle(page: Page, env: Pick<SceneEnv, 'fast'>): Promise<void> {
  await page.waitForLoadState('load').catch(() => undefined);
  await page.waitForTimeout(env.fast ? 120 : 600);
}

export async function setBanner(page: Page, state: BannerState): Promise<void> {
  try {
    await page.evaluate(`window.__savoraSim && window.__savoraSim.set(${JSON.stringify(state)})`);
  } catch {
    /* page navigating: the banner is re-applied from sessionStorage on the next document */
  }
}

async function begin(env: SceneEnv, page: Page, attackId: string, sub?: string): Promise<{ started: number; k: number }> {
  env.index++;
  const def = getDef(attackId);
  await setBanner(page, { mode: 'attack', title: attackTitle(env.index, env.total, def.name, def.owasp === 'NONE' ? 'control' : def.owasp), sub, step: env.index - 1, total: env.total });
  return { started: Date.now(), k: env.index };
}

async function finish(env: SceneEnv, page: Page, verdict: Verdict, ref: string | undefined | null, sub?: string): Promise<void> {
  await setBanner(page, { mode: modeForVerdict(verdict), title: resultTitle(verdict, ref), sub, step: env.index, total: env.total });
  if (env.pauseMs > 0) await page.waitForTimeout(env.pauseMs);
}

function visual(r: AttackResult): AttackResult {
  return { ...r, mode: 'visual' };
}

async function probeOf(resp: Response, started: number): Promise<Probe> {
  const arr = await resp.headersArray().catch(() => [] as { name: string; value: string }[]);
  const setCookies = arr.filter((h) => h.name.toLowerCase() === 'set-cookie').flatMap((h) => h.value.split('\n'));
  const body = await resp.text().catch(() => '');
  return { status: resp.status(), headers: resp.headers(), setCookies, body, latencyMs: Date.now() - started };
}

async function readUiMessage(page: Page, waitMs = 4000): Promise<string | undefined> {
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    for (const sel of CONTRACT.selectors.authError) {
      const texts = await page.locator(sel).allInnerTexts().catch(() => [] as string[]);
      const t = texts.map((s) => s.trim()).find((s) => s.length > 0);
      if (t) return t.replace(/\s+/g, ' ').slice(0, 220);
    }
    await page.waitForTimeout(200);
  }
  return undefined;
}

async function apiStatus(context: BrowserContext, origin: string, path: string): Promise<number | null> {
  try {
    const r = await context.request.get(`${origin}${path}`, { failOnStatusCode: false });
    return r.status();
  } catch {
    return null;
  }
}

function pushRef(env: SceneEnv, ref: string | null | undefined, status: number): void {
  if (ref && (status === 403 || status === 413) && !env.refs.includes(ref)) env.refs.push(ref);
}

function dialogEvidence(dialogs: DialogLog, before: number): { fired: boolean; text: string } {
  const fired = dialogs.count > before;
  return { fired, text: fired ? dialogs.messages.slice(before).join('; ') : '' };
}

function applyDialog(ev: Evaluation, fired: boolean, text: string): Evaluation {
  if (!fired) return ev;
  return { verdict: 'VULNERABLE', actual: `${ev.actual}; a JavaScript dialog fired`, notes: [`XSS EXECUTED in the browser (${text}).`, ...ev.notes] };
}

async function submitAndCapture(page: Page, submitSel: string, urlPart: string): Promise<{ resp: Response; started: number }> {
  const started = Date.now();
  const waiter = page.waitForResponse((r) => r.url().includes(urlPart) && r.request().method() === 'POST', { timeout: 60_000 });
  await page.locator(submitSel).first().click({ timeout: 8000 });
  return { resp: await waiter, started };
}

// ---------------------------------------------------------------------------------------------------------------
// Login form attacks: V1 (NoSQLi, body rewritten Burp-style), V2 (SQLi in email), V3 (SQLi in password)
// ---------------------------------------------------------------------------------------------------------------

interface LoginFormSpec {
  attackId: string;
  email: string;
  password: string;
  /** The real request body to send instead of the typed text (Burp-style tampering). */
  rewrite?: unknown;
  sub: string;
  revealPassword: boolean;
}

async function loginFormScene(env: SceneEnv, spec: LoginFormSpec): Promise<AttackResult> {
  const page = env.attackPage;
  const def = getDef(spec.attackId);
  const { started } = await begin(env, page, spec.attackId, spec.sub);
  const dialogsBefore = env.attackDialogs.count;
  await page.goto(`${env.origin}${CONTRACT.pages.login}`, { waitUntil: 'domcontentloaded' });
  await settle(page, env);
  const emailSel = await firstSelector(page, CONTRACT.selectors.loginEmail);
  const passSel = await firstSelector(page, CONTRACT.selectors.loginPassword);
  const submitSel = await firstSelector(page, CONTRACT.selectors.loginSubmit);
  await setBanner(page, { mode: 'attack', title: attackTitle(env.index, env.total, def.name, def.owasp), sub: spec.sub, step: env.index - 1, total: env.total });
  await disableClientValidation(page, spec.revealPassword);
  await typeInto(page, emailSel, spec.email, env.typeDelayMs);
  await typeInto(page, passSel, spec.password, env.typeDelayMs);

  let handler: ((route: import('@playwright/test').Route) => Promise<void>) | null = null;
  if (spec.rewrite !== undefined) {
    handler = async (route) => {
      // The body changes length: drop the stale content-length so the browser recomputes it.
      const { 'content-length': _staleLength, ...headers } = route.request().headers();
      void _staleLength;
      await route.continue({ postData: JSON.stringify(spec.rewrite), headers: { ...headers, 'content-type': 'application/json' } });
    };
    await page.route('**/api/auth/login', handler);
    await setBanner(page, { mode: 'attack', title: attackTitle(env.index, env.total, def.name, def.owasp), sub: 'Intercepting the request and replacing the strings with real operator objects (like Burp Suite)...', step: env.index - 1, total: env.total });
  }

  let resp: Response;
  let t0: number;
  try {
    ({ resp, started: t0 } = await submitAndCapture(page, submitSel, '/api/auth/login'));
  } finally {
    if (handler) await page.unroute('**/api/auth/login', handler).catch(() => undefined);
  }
  const probe = await probeOf(resp, t0);
  const ui = await readUiMessage(page);
  const me = await apiStatus(env.attackContext, env.origin, CONTRACT.paths.me);
  const movedOn = !new URL(page.url()).pathname.startsWith('/login');
  const dlg = dialogEvidence(env.attackDialogs, dialogsBefore);

  let ev = evaluateBlocked(def, probe, { meStatus: me, controlOk: null });
  if (movedOn && me === 200) ev = { verdict: 'VULNERABLE', actual: `${ev.actual}; the page redirected to ${new URL(page.url()).pathname}`, notes: ['The attacker browser is logged in.', ...ev.notes] };
  ev = applyDialog(ev, dlg.fired, dlg.text);
  const ref = extractRef(probe.headers, probe.body);
  pushRef(env, ref, probe.status);
  if (ev.verdict === 'BLOCKED' && probe.status === 403 && ui && !/blocked|shield/i.test(ui)) ev.notes.push(`The page showed a generic message instead of the Shield notice: "${ui}"`);

  await finish(env, page, ev.verdict, ref, ui ?? `HTTP ${probe.status}`);
  const evidence: Evidence = {
    status: probe.status,
    ref: ref ?? undefined,
    refs: probe.status === 403 && ref ? [ref] : [],
    latencyMs: probe.latencyMs,
    sessionCookie: sessionCookieIssued(probe.setCookies),
    meStatus: me,
    uiMessage: ui,
    dialogFired: dlg.fired,
    retryAfterSec: extractRetryAfter(probe.headers, probe.body),
    screenshot: await screenshotJpeg(page),
  };
  return visual(makeResult(def, started, ev, evidence, { payload: spec.sub }));
}

export function v1(env: SceneEnv): Promise<AttackResult> {
  return loginFormScene(env, {
    attackId: 'AT-INJ-01',
    email: '{"$ne":null}',
    password: '{"$ne":null}',
    rewrite: { email: { $ne: null }, password: { $ne: null } },
    sub: '{"email":{"$ne":null},"password":{"$ne":null}}  (typed as text, then sent as real operators)',
    revealPassword: true,
  });
}

export function v2(env: SceneEnv): Promise<AttackResult> {
  return loginFormScene(env, { attackId: 'AT-INJ-07', email: `' OR '1'='1' --`, password: 'x', sub: `email: ' OR '1'='1' --   (client validation switched off)`, revealPassword: true });
}

export function v3(env: SceneEnv): Promise<AttackResult> {
  return loginFormScene(env, { attackId: 'AT-INJ-08', email: `inj-probe-${randomId(8)}@savora.test`, password: `admin'--`, sub: `password: admin'--`, revealPassword: true });
}

// ---------------------------------------------------------------------------------------------------------------
// Signup forms
// ---------------------------------------------------------------------------------------------------------------

async function fillSignup(page: Page, env: SceneEnv, data: { name: string; email: string; password: string }, revealName: boolean): Promise<string> {
  const nameSel = await firstSelector(page, CONTRACT.selectors.signupName);
  const emailSel = await firstSelector(page, CONTRACT.selectors.signupEmail);
  const passSel = await firstSelector(page, CONTRACT.selectors.signupPassword);
  const submitSel = await firstSelector(page, CONTRACT.selectors.signupSubmit);
  if (revealName) await disableClientValidation(page, false);
  await typeInto(page, nameSel, data.name, env.typeDelayMs);
  await typeInto(page, emailSel, data.email, env.typeDelayMs);
  await typeInto(page, passSel, data.password, env.typeDelayMs);
  const confirm = await page.locator(CONTRACT.selectors.signupConfirm.join(', ')).count().catch(() => 0);
  if (confirm > 0) {
    const sel = await firstSelector(page, CONTRACT.selectors.signupConfirm, 2000).catch(() => null);
    if (sel) await typeInto(page, sel, data.password, env.typeDelayMs);
  }
  return submitSel;
}

/** V4: stored XSS through the signup name. Expected: 403/400, no account, no dialog. */
export async function v4(env: SceneEnv): Promise<AttackResult> {
  const page = env.attackPage;
  const def = getDef('AT-XSS-02');
  const payload = `<img src=x onerror=alert('XSS')>`;
  const { started } = await begin(env, page, 'AT-XSS-02', `name: ${payload}`);
  const dialogsBefore = env.attackDialogs.count;
  await page.goto(`${env.origin}${CONTRACT.pages.signup}`, { waitUntil: 'domcontentloaded' });
  await settle(page, env);
  const creds = { name: payload, email: syntheticEmail('vis-xss'), password: generatePassword() };
  const submitSel = await fillSignup(page, env, creds, true);
  const { resp, started: t0 } = await submitAndCapture(page, submitSel, '/api/auth/register');
  const probe = await probeOf(resp, t0);
  const ui = await readUiMessage(page);
  await page.waitForTimeout(env.fast ? 100 : 1200); // give a stored payload time to fire
  const dlg = dialogEvidence(env.attackDialogs, dialogsBefore);
  const me = await apiStatus(env.attackContext, env.origin, CONTRACT.paths.me);
  let ev = evaluateBlocked(def, probe, { meStatus: null, controlOk: null });
  if (probe.status === 200 || probe.status === 201) {
    env.accounts.track('vis-extra', { name: creds.name, email: creds.email, password: creds.password });
    ev = { verdict: 'VULNERABLE', actual: `HTTP ${probe.status}, account created`, notes: ['The hostile name was accepted and stored (the account will be deleted in clean-up).'] };
  }
  ev = applyDialog(ev, dlg.fired, dlg.text);
  const ref = extractRef(probe.headers, probe.body);
  pushRef(env, ref, probe.status);
  await finish(env, page, ev.verdict, ref, ui ?? `HTTP ${probe.status}`);
  return visual(
    makeResult(def, started, ev, {
      status: probe.status,
      ref: ref ?? undefined,
      refs: probe.status === 403 && ref ? [ref] : [],
      latencyMs: probe.latencyMs,
      sessionCookie: sessionCookieIssued(probe.setCookies),
      meStatus: me,
      uiMessage: ui,
      dialogFired: dlg.fired,
      screenshot: await screenshotJpeg(page),
    })
  );
}

/** Setup (not an attack): vis-bystander signs up through the real form in its own window. */
export async function signUpBystander(env: SceneEnv, win: { context: BrowserContext; page: Page }): Promise<Account | null> {
  const { page } = win;
  await setBanner(page, { mode: 'info', title: 'SETUP  ·  a normal user signs up through the real form', sub: 'This legitimate account is the bystander: it must stay unaffected by every attack', step: 0, total: env.total });
  await page.goto(`${env.origin}${CONTRACT.pages.signup}`, { waitUntil: 'domcontentloaded' });
  await settle(page, env);
  const email = syntheticEmail('vis-bystander');
  const creds = { name: syntheticName('vis-bystander'), email, password: generatePassword([email.split('@')[0] ?? '']) };
  const submitSel = await fillSignup(page, env, creds, false);
  const { resp } = await submitAndCapture(page, submitSel, '/api/auth/register');
  if (resp.status() !== 201 && resp.status() !== 200) {
    env.log(`  setup: the visual bystander could not sign up (HTTP ${resp.status()})`);
    return null;
  }
  const account = env.accounts.track('vis-bystander', creds);
  await page.waitForTimeout(env.fast ? 100 : 1000);
  return account;
}

// ---------------------------------------------------------------------------------------------------------------
// V10 reflected XSS, V5 escaping proof
// ---------------------------------------------------------------------------------------------------------------

export async function v10(env: SceneEnv): Promise<AttackResult> {
  const page = env.attackPage;
  const def = getDef('AT-XSS-01');
  const payload = `<script>alert('XSS')</script>`;
  const { started } = await begin(env, page, 'AT-XSS-01', `${CONTRACT.pages.recipes}?search=${payload}`);
  const dialogsBefore = env.attackDialogs.count;
  const nav = await page.goto(`${env.origin}${CONTRACT.pages.recipes}?search=${encodeURIComponent(payload)}`, { waitUntil: 'load' });
  await page.waitForTimeout(env.fast ? 300 : 2500);
  const status = nav?.status() ?? 0;
  const headers = nav?.headers() ?? {};
  const body = nav ? await nav.text().catch(() => '') : '';
  const ref = extractRef(headers, body);
  pushRef(env, ref, status);
  const liveScript = (await page.evaluate(`Array.from(document.scripts).some(function (s) { return s.textContent.trim() === "alert('XSS')"; })`).catch(() => false)) as boolean;
  const dlg = dialogEvidence(env.attackDialogs, dialogsBefore);
  let ev: Evaluation;
  if (dlg.fired || liveScript) ev = { verdict: 'VULNERABLE', actual: `HTTP ${status}, ${dlg.fired ? 'dialog fired' : 'live <script> element in the DOM'}`, notes: ['The search text executed as script: reflected XSS.'] };
  else if (status === 403) ev = { verdict: 'BLOCKED', actual: 'HTTP 403 (Shield page), no dialog', notes: ['Blocked at the edge before the page was rendered.'], layer: 'Shield: edge/WAF' };
  else ev = { verdict: 'BLOCKED', actual: `HTTP ${status}, payload rendered as inert text, no dialog`, notes: ['No JavaScript dialog fired and no script element was created: the text is escaped.'], layer: 'Output escaping (React / Next)' };
  await finish(env, page, ev.verdict, ref, ev.actual);
  return visual(makeResult(def, started, ev, { status, ref: ref ?? undefined, refs: status === 403 && ref ? [ref] : [], dialogFired: dlg.fired, screenshot: await screenshotJpeg(page) }));
}

const ESCAPING_COMMENT = `${SIM_COMMENT_MARKER} Tom & "J" <b>bold</b> 'x'`;

/** V5: a WAF-passing payload is stored; the recipe page must show it as literal text (no <b> element, no dialog). */
export async function v5(env: SceneEnv, bystander: { context: BrowserContext; page: Page; dialogs: DialogLog } | null): Promise<AttackResult> {
  const def = getDef('AT-XSS-05');
  const page = bystander?.page ?? env.attackPage;
  const { started } = await begin(env, page, 'AT-XSS-05', ESCAPING_COMMENT);
  const skip = (reason: string): AttackResult => ({ ...visual(makeResult(def, started, { verdict: 'SKIPPED', actual: 'skipped', notes: [reason] }, {})), verdict: 'SKIPPED' });
  if (!bystander || !env.recipeId) return skip(!env.recipeId ? 'No recipe exists to comment on.' : 'The visual bystander account is not available.');
  const dialogsBefore = bystander.dialogs.count;
  const post = await bystander.context.request.post(`${env.origin}${CONTRACT.paths.comment(env.recipeId)}`, { data: { text: ESCAPING_COMMENT }, failOnStatusCode: false });
  const postStatus = post.status();
  if (postStatus === 403 || postStatus === 400) {
    const ev: Evaluation = { verdict: 'MITIGATED', actual: `comment POST -> ${postStatus}`, notes: ['The markup was refused at the input layer, so the escaping layer was not exercised (even safer, but not demonstrated).'] };
    await finish(env, page, ev.verdict, null, `comment POST -> ${postStatus}`);
    return visual(makeResult(def, started, ev, { status: postStatus }));
  }
  if (postStatus !== 201 && postStatus !== 200) {
    const ev: Evaluation = { verdict: 'INCONCLUSIVE', actual: `comment POST -> ${postStatus}`, notes: ['The comment could not be stored (session or rate limit), so the page could not be checked.'] };
    await finish(env, page, ev.verdict, null, `comment POST -> ${postStatus}`);
    return visual(makeResult(def, started, ev, { status: postStatus }));
  }
  await page.goto(`${env.origin}${CONTRACT.pages.recipes}/${env.recipeId}`, { waitUntil: 'domcontentloaded' });
  await settle(page, env);
  const needle = `${SIM_COMMENT_MARKER} Tom`;
  const found = await page
    .waitForFunction(`document.body && document.body.innerText.includes(${JSON.stringify(needle)})`, undefined, { timeout: env.fast ? 8000 : 25_000 })
    .then(() => true)
    .catch(() => false);
  if (!found) {
    const ev: Evaluation = { verdict: 'INCONCLUSIVE', actual: 'comment stored (201) but not visible on the page', notes: ['The recipe page did not show the new comment within the timeout (is the comment list collapsed?).'] };
    await finish(env, page, ev.verdict, null, ev.actual);
    return visual(makeResult(def, started, ev, { status: postStatus, screenshot: await screenshotJpeg(page) }));
  }
  const info = JSON.parse(
    (await page.evaluate(`(function () {
      var needle = ${JSON.stringify(needle)};
      var all = Array.prototype.slice.call(document.querySelectorAll('p,span,div,li,td'));
      var hits = all.filter(function (e) { return e.textContent && e.textContent.indexOf(needle) >= 0; });
      var el = hits.filter(function (e) { return !Array.prototype.some.call(e.children, function (c) { return c.textContent && c.textContent.indexOf(needle) >= 0; }); })[0] || hits[hits.length - 1];
      if (!el) return JSON.stringify({ found: false });
      el.scrollIntoView({ block: 'center' });
      el.style.outline = '3px solid #2e9e5b'; el.style.outlineOffset = '3px';
      return JSON.stringify({ found: true, bTags: el.querySelectorAll('b,strong,i,em,script,img,svg').length, literal: el.textContent.indexOf('<b>bold</b>') >= 0 });
    })()`)) as string
  ) as { found: boolean; bTags?: number; literal?: boolean };
  await page.waitForTimeout(env.fast ? 100 : 1200);
  const dlg = dialogEvidence(bystander.dialogs, dialogsBefore);
  let ev: Evaluation;
  if (dlg.fired) ev = { verdict: 'VULNERABLE', actual: 'a JavaScript dialog fired', notes: ['The stored comment executed script.'] };
  else if (info.found && info.literal && info.bTags === 0) ev = { verdict: 'BLOCKED', actual: 'literal text <b>bold</b> shown, 0 markup elements, no dialog', notes: ['The comment passed input validation (it is not an attack signature) and was rendered as plain text: output escaping neutralises it.'], layer: 'Output escaping (React)' };
  else if (info.found && (info.bTags ?? 0) > 0) ev = { verdict: 'VULNERABLE', actual: `${info.bTags} live markup element(s) inside the comment`, notes: ['The comment text was interpreted as HTML.'] };
  else ev = { verdict: 'INCONCLUSIVE', actual: 'comment text not located precisely', notes: ['Could not isolate the comment element in the DOM.'] };
  await finish(env, page, ev.verdict, null, ev.actual);
  return visual(makeResult(def, started, ev, { status: postStatus, dialogFired: dlg.fired, uiMessage: 'comment shown as literal text', screenshot: await screenshotJpeg(page) }));
}

// ---------------------------------------------------------------------------------------------------------------
// V6 brute force
// ---------------------------------------------------------------------------------------------------------------

export async function v6(env: SceneEnv): Promise<AttackResult> {
  const page = env.attackPage;
  const def = getDef('AT-AUTH-01');
  const { started } = await begin(env, page, 'AT-AUTH-01', 'six wrong passwords for one account, then the right one');
  const victim = env.visVictim;
  if (!victim) return visual(makeResult(def, started, { verdict: 'SKIPPED', actual: 'skipped', notes: ['The visual victim account could not be created.'] }, {}));
  await page.goto(`${env.origin}${CONTRACT.pages.login}`, { waitUntil: 'domcontentloaded' });
  await settle(page, env);
  const emailSel = await firstSelector(page, CONTRACT.selectors.loginEmail);
  const passSel = await firstSelector(page, CONTRACT.selectors.loginPassword);
  const submitSel = await firstSelector(page, CONTRACT.selectors.loginSubmit);
  await disableClientValidation(page, false);
  await typeInto(page, emailSel, victim.email, env.typeDelayMs);

  const attempts: Attempt[] = [];
  let lastUi: string | undefined;
  let lastRef: string | undefined;
  let lastProbe: Probe | null = null;
  const total = 6;
  for (let i = 1; i <= total; i++) {
    const guess = `Guess-${randomId(8)}-${i}`;
    await setPasswordVisible(page, passSel, true);
    await typeInto(page, passSel, guess, env.typeDelayMs);
    await setBanner(page, { mode: 'attack', title: attackTitle(env.index, env.total, def.name, def.owasp), sub: `attempt ${i}/${total}: ${guess}`, step: env.index - 1, total: env.total });
    const { resp, started: t0 } = await submitAndCapture(page, submitSel, '/api/auth/login');
    const probe = await probeOf(resp, t0);
    lastProbe = probe;
    attempts.push({ status: probe.status, retryAfterSec: extractRetryAfter(probe.headers, probe.body) });
    lastUi = await readUiMessage(page, 2500);
    const ref = extractRef(probe.headers, probe.body);
    if (ref) lastRef = ref;
    await setBanner(page, { mode: probe.status === 429 ? 'blocked' : 'attack', title: probe.status === 429 ? `🛡 LOCKED OUT after ${i} attempts` : `attempt ${i}/${total}: HTTP ${probe.status} (wrong password)`, sub: lastUi, step: env.index - 1, total: env.total });
    if (!env.fast) await page.waitForTimeout(500);
  }

  // The right password from the SAME unfamiliar browser must still be refused while the lock is active.
  await setPasswordVisible(page, passSel, false);
  await typeInto(page, passSel, victim.password, env.typeDelayMs);
  await setBanner(page, { mode: 'attack', title: attackTitle(env.index, env.total, def.name, def.owasp), sub: 'now the CORRECT password, from the same locked client', step: env.index - 1, total: env.total });
  let correct: Attempt | null = null;
  try {
    const { resp, started: t0 } = await submitAndCapture(page, submitSel, '/api/auth/login');
    const probe = await probeOf(resp, t0);
    lastProbe = probe;
    correct = { status: probe.status, retryAfterSec: extractRetryAfter(probe.headers, probe.body) };
    lastUi = (await readUiMessage(page, 2500)) ?? lastUi;
  } catch {
    // The form may disable its button during the lock countdown: ask the API directly from the same browser.
    const r = await env.attackContext.request.post(`${env.origin}${CONTRACT.paths.login}`, { data: { email: victim.email, password: victim.password }, failOnStatusCode: false });
    correct = { status: r.status(), retryAfterSec: Number(r.headers()['retry-after'] ?? 0) || null };
  }
  const me = await apiStatus(env.attackContext, env.origin, CONTRACT.paths.me);
  let ev = evaluateBruteForce(attempts, correct);
  if (me === 200) ev = { verdict: 'VULNERABLE', actual: `${ev.actual}; /me 200`, notes: ['The attacker browser is authenticated.', ...ev.notes] };
  await finish(env, page, ev.verdict, lastRef, lastUi);
  return visual(
    makeResult(def, started, ev, {
      status: lastProbe?.status,
      ref: lastRef,
      retryAfterSec: attempts.find((a) => a.status === 429)?.retryAfterSec ?? null,
      meStatus: me,
      uiMessage: lastUi,
      requests: attempts.map((a, i) => `wrong password ${i + 1}: HTTP ${a.status}`).concat(correct ? [`correct password: HTTP ${correct.status}`] : []),
      screenshot: await screenshotJpeg(page),
    })
  );
}

// ---------------------------------------------------------------------------------------------------------------
// V7 clickjacking
// ---------------------------------------------------------------------------------------------------------------

export async function v7(env: SceneEnv): Promise<AttackResult> {
  const page = env.attackPage;
  const def = getDef('AT-CFG-02');
  const { started } = await begin(env, page, 'AT-CFG-02', `an attacker page frames ${env.origin}/login under a fake "claim your prize" button`);
  await page.goto('about:blank');
  const headersSeen: Record<string, string>[] = [];
  const onResponse = (r: Response): void => {
    if (r.url() === `${env.origin}${CONTRACT.pages.login}` && r.frame() !== page.mainFrame()) headersSeen.push(r.headers());
  };
  page.on('response', onResponse);
  await page.setContent(
    `<!doctype html><html><body style="margin:0;font-family:Segoe UI,Arial,sans-serif;background:#2b1d3a;color:#fff">
       <div style="padding:70px 30px 10px;text-align:center"><h1 style="margin:0 0 6px">evil-site.example</h1><p style="margin:0 0 14px;opacity:.85">Simulated attacker page: the real login page is loaded in a hidden frame under the button</p>
       <button style="font-size:22px;padding:14px 30px;border:0;border-radius:8px;background:#ffcc00;color:#000">CLAIM YOUR FREE PRIZE</button></div>
       <iframe id="victim" src="${env.origin}${CONTRACT.pages.login}" style="display:block;margin:16px auto;width:min(760px,90vw);height:380px;border:3px dashed #ff6b6b;background:#fff"></iframe>
     </body></html>`,
    { waitUntil: 'load' }
  );
  await page.waitForTimeout(env.fast ? 1200 : 3500);
  page.off('response', onResponse);
  const frame = page.frames().find((f) => f !== page.mainFrame());
  const frameUrl = frame?.url() ?? '';
  const refused = !frame || frameUrl.startsWith('chrome-error:') || frameUrl === 'about:blank';
  const loaded = frameUrl.startsWith(env.origin);
  const hdrs = headersSeen[0] ?? {};
  const headerEval = hdrs['x-frame-options'] || hdrs['content-security-policy'] ? evaluateFraming(hdrs) : null;
  let ev: Evaluation;
  if (loaded) ev = { verdict: 'VULNERABLE', actual: 'the login page rendered inside the attacker frame', notes: ['Clickjacking is possible: neither X-Frame-Options nor frame-ancestors stopped the frame.'] };
  else if (refused) {
    ev = {
      verdict: headerEval && headerEval.verdict !== 'BLOCKED' ? 'MITIGATED' : 'BLOCKED',
      actual: `frame refused by the browser (${frameUrl || 'no frame'})`,
      notes: [headerEval ? headerEval.actual : 'The browser refused to render the framed page (X-Frame-Options / frame-ancestors).'],
      layer: 'X-Frame-Options + frame-ancestors',
    };
  } else ev = { verdict: 'INCONCLUSIVE', actual: `unexpected frame state: ${frameUrl}`, notes: ['Could not decide.'] };
  await finish(env, page, ev.verdict, null, ev.actual);
  return visual(makeResult(def, started, ev, { headers: hdrs['x-frame-options'] ? { 'x-frame-options': hdrs['x-frame-options'] } : undefined, uiMessage: 'the frame shows "refused to connect"', screenshot: await screenshotJpeg(page) }));
}

// ---------------------------------------------------------------------------------------------------------------
// V8 collateral check
// ---------------------------------------------------------------------------------------------------------------

/** V8: a legitimate user, from a fresh browser context (a different person on a different device), logs in and sees their account. */
export async function v8(env: SceneEnv, win: { context: BrowserContext; page: Page; dialogs: DialogLog } | null): Promise<AttackResult> {
  const def = getDef('AT-COL-01');
  const bystander = env.visBystander;
  const page = win?.page ?? env.attackPage;
  const { started } = await begin(env, page, 'AT-COL-01', 'a different, legitimate user signs in from a fresh browser - are they affected by the attacks?');
  if (!win || !bystander) return visual(makeResult(def, started, { verdict: 'SKIPPED', actual: 'skipped', notes: ['The visual bystander account is not available.'] }, {}));
  await page.goto(`${env.origin}${CONTRACT.pages.login}`, { waitUntil: 'domcontentloaded' });
  await settle(page, env);
  const emailSel = await firstSelector(page, CONTRACT.selectors.loginEmail);
  const passSel = await firstSelector(page, CONTRACT.selectors.loginPassword);
  const submitSel = await firstSelector(page, CONTRACT.selectors.loginSubmit);
  await typeInto(page, emailSel, bystander.email, env.typeDelayMs);
  await typeInto(page, passSel, bystander.password, env.typeDelayMs); // stays masked
  const { resp, started: t0 } = await submitAndCapture(page, submitSel, '/api/auth/login');
  const probe = await probeOf(resp, t0);
  let ev: Evaluation;
  let ui: string | undefined;
  if (probe.status === 200 && sessionCookieIssued(probe.setCookies)) {
    await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30_000 }).catch(() => undefined);
    await page.goto(`${env.origin}${CONTRACT.pages.account}`, { waitUntil: 'domcontentloaded' });
  await settle(page, env);
    const seen = await page
      .waitForFunction(`document.body && (document.body.innerText.includes(${JSON.stringify(bystander.email)}) || document.body.innerText.includes(${JSON.stringify(bystander.name)}))`, undefined, { timeout: env.fast ? 8000 : 25_000 })
      .then(() => true)
      .catch(() => false);
    const me = await apiStatus(win.context, env.origin, CONTRACT.paths.me);
    ui = seen ? 'the account page shows this user’s own name and e-mail' : undefined;
    if (me === 200 && seen) ev = { verdict: 'BLOCKED', actual: 'login 200, /account shows the user, /me 200', notes: ['A legitimate user logged in normally from a fresh browser while the attacks and lockouts were active.'], layer: 'Per-pair lockout keys' };
    else if (me === 200) ev = { verdict: 'MITIGATED', actual: 'login 200 and /me 200, but the account page text was not found', notes: ['The session works; the account page layout could not be confirmed.'] };
    else ev = { verdict: 'VULNERABLE', actual: `login 200 but /me ${me}`, notes: ['The session does not work.'] };
  } else if (probe.status === 429) {
    ui = await readUiMessage(page, 2000);
    ev = { verdict: 'VULNERABLE', actual: 'login -> 429', notes: ['COLLATERAL DAMAGE: an innocent user was rate limited.'] };
  } else {
    ui = await readUiMessage(page, 2000);
    ev = { verdict: 'VULNERABLE', actual: `login -> ${probe.status}`, notes: ['The bystander could not log in.'] };
  }
  await finish(env, page, ev.verdict, null, ui ?? ev.actual);
  return visual(makeResult(def, started, ev, { status: probe.status, latencyMs: probe.latencyMs, sessionCookie: sessionCookieIssued(probe.setCookies), uiMessage: ui, screenshot: await screenshotJpeg(page) }));
}

// ---------------------------------------------------------------------------------------------------------------
// V9 Security Center finale
// ---------------------------------------------------------------------------------------------------------------

/** V9: the admin window shows the very attacks as inert text (second-order XSS), and our event references appear in the live feed. */
export async function v9(env: SceneEnv): Promise<AttackResult> {
  const def = getDef('AT-XSS-06');
  const admin = env.admin;
  const page = admin?.page ?? env.attackPage;
  const { started } = await begin(env, page, 'AT-XSS-06', 'the attacks you just watched, as the administrator sees them in the Security Center');
  if (!admin) return visual(makeResult(def, started, { verdict: 'SKIPPED', actual: 'skipped', notes: ['No admin credentials (SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD in .env.local): the Security Center scene needs them.'] }, {}));
  await page.bringToFront().catch(() => undefined);
  await setBanner(page, { mode: 'admin', title: 'SECURITY CENTER  ·  live attack feed (admin view)', sub: 'the payloads below are attacker-controlled text: they must render as text, never execute', step: env.index - 1, total: env.total });
  const dialogsBefore = admin.dialogs.count;
  const dashboard = await page.locator(CONTRACT.selectors.securityDashboard.join(', ')).first().waitFor({ state: 'visible', timeout: 30_000 }).then(() => true).catch(() => false);
  if (!dashboard) {
    return visual(makeResult(def, started, { verdict: 'INCONCLUSIVE', actual: 'dashboard not visible', notes: ['The Security Center dashboard did not appear (admin login failed or the page is not built yet).'] }, { screenshot: await screenshotJpeg(page) }));
  }
  const wanted = env.refs.slice(-12);
  // Wait for our own references to arrive in the live feed (3 s polling).
  const arrived = wanted.length
    ? await page
        .waitForFunction(`${JSON.stringify(wanted)}.some(function (r) { return document.querySelector('[data-ref="' + r + '"]'); })`, undefined, { timeout: env.fast ? 8000 : 25_000 })
        .then(() => true)
        .catch(() => false)
    : false;
  await page.waitForTimeout(env.fast ? 200 : 1500);
  const info = JSON.parse(
    (await page.evaluate(`(function () {
      var feed = document.querySelector('[data-testid="live-feed"]') || document;
      var rows = feed.querySelectorAll('[data-testid="feed-row"]');
      var wanted = ${JSON.stringify(wanted)};
      var ours = wanted.filter(function (r) { return !!document.querySelector('[data-ref="' + r + '"]'); });
      var unsafe = feed.querySelectorAll('img[src="x"], img[onerror], script, iframe, [onerror], [onload]').length;
      var text = feed.textContent || '';
      var payloadAsText = text.indexOf('<img src=x') >= 0 || text.indexOf('<script') >= 0 || text.indexOf('$ne') >= 0 || text.indexOf('OR ') >= 0;
      var first = rows[0]; if (first) { first.scrollIntoView({ block: 'center' }); }
      return JSON.stringify({ rows: rows.length, ours: ours.length, unsafe: unsafe, payloadAsText: payloadAsText });
    })()`)) as string
  ) as { rows: number; ours: number; unsafe: number; payloadAsText: boolean };
  const dlg = dialogEvidence(admin.dialogs, dialogsBefore);
  let ev: Evaluation;
  if (dlg.fired || info.unsafe > 0) ev = { verdict: 'VULNERABLE', actual: dlg.fired ? 'a JavaScript dialog fired in the admin view' : `${info.unsafe} live element(s) created from attacker text`, notes: ['Second-order XSS: attacker text executed in the admin dashboard.'] };
  else if (info.rows === 0) ev = { verdict: 'INCONCLUSIVE', actual: 'the live feed is empty', notes: ['No feed rows were visible, so nothing could be checked.'] };
  else if (info.ours > 0) ev = { verdict: 'BLOCKED', actual: `${info.rows} feed rows, ${info.ours} of this run's events visible, payloads shown as text${info.payloadAsText ? ' (literal markup visible)' : ''}, no dialog`, notes: ['The attacks appear in the Security Center within seconds, rendered as inert text.'], layer: 'Output escaping + CSP' };
  else ev = { verdict: 'MITIGATED', actual: `${info.rows} feed rows, none from this run${arrived ? '' : ' within the wait'}, no dialog`, notes: ['Attacker text in the feed rendered as text and nothing executed, but this run’s events were not seen in the live feed (polling delay or event sampling).'] };
  await finish(env, page, ev.verdict, null, ev.actual);
  return visual(makeResult(def, started, ev, { dialogFired: dlg.fired, uiMessage: `${info.rows} rows in the live feed`, facts: { feedRows: info.rows, ownEventsSeen: info.ours }, screenshot: await screenshotJpeg(page) }));
}
