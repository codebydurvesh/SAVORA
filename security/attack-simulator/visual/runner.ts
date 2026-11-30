import type { Browser, BrowserContext, Page } from '@playwright/test';
import type { AccountManager } from '../accounts';
import { isSelected, type CliArgs } from '../args';
import { dim, gray, red, yellow } from '../ansi';
import { makeResult } from '../attacks/helpers';
import { getDef, VISUAL_SCENES } from '../catalogue';
import { CONTRACT } from '../contract';
import type { AdminCreds } from '../env';
import type { Allowlist } from '../guard';
import type { HttpClient } from '../http';
import { progressLine } from '../report/console';
import type { AttackResult } from '../types';
import { applyUpstreamImpact, countResponse, emptyTraffic, notRunResult, trafficSince, upstreamRefusal, type TrafficStats, type UpstreamGuard } from '../upstream';
import { setBanner, signUpBystander, v1, v10, v2, v3, v4, v5, v6, v7, v8, v9, type SceneEnv } from './scenes';
import { firstSelector, launchBrowser, newGuardedContext, placeWindow, screenSize, screenshotJpeg, typeInto, watchDialogs, type DialogLog } from './browser';

/** Visual mode orchestration: headed browser, three/four windows, ten scenes, a CSP console watch and a clean-up. */

export interface VisualInput {
  http: HttpClient;
  accounts: AccountManager;
  args: CliArgs;
  target: URL;
  allowlist: Allowlist;
  adminCreds: AdminCreds | null;
  log: (line: string) => void;
  isAborted?: () => boolean;
  /** Hosting-platform firewall pauses (upstream.ts). */
  upstream?: UpstreamGuard | null;
}

export interface VisualOutput {
  results: AttackResult[];
  fatal?: string;
  browserLabel?: string;
  blockedRequests: string[];
  /** Browser documents/fetches the hosting platform refused (the API client counts its own). */
  upstreamRefusals: number;
}

interface Win {
  context: BrowserContext;
  page: Page;
  dialogs: DialogLog;
}

export function selectedScenes(args: Pick<CliArgs, 'only' | 'skip'>) {
  return VISUAL_SCENES.filter((s) => isSelected(args, s.attackId, getDef(s.attackId).suite));
}

export async function runVisualMode(input: VisualInput): Promise<VisualOutput> {
  const { args, log } = input;
  const scenes = selectedScenes(args);
  const wantCsp = isSelected(args, 'AT-CFG-01', 'config');
  const out: VisualOutput = { results: [], blockedRequests: [], upstreamRefusals: 0 };
  if (scenes.length === 0 && !wantCsp) return out;

  const origin = input.target.origin;
  const fast = args.fast;
  let browser: Browser | null = null;
  const windows: Win[] = [];
  const guard = input.upstream ?? null;

  // Hosting-platform refusals seen by the browser itself (pages and fetches; static assets are ignored).
  const browserTraffic: TrafficStats = emptyTraffic();
  const snapshot = (): { http: TrafficStats; browser: TrafficStats } => ({ http: input.http.stats, browser: { ...browserTraffic } });
  const correct = (result: AttackResult, since: ReturnType<typeof snapshot>): AttackResult => {
    const a = trafficSince(input.http.stats, since.http);
    const b = trafficSince(browserTraffic, since.browser);
    return applyUpstreamImpact(result, { refused: a.upstream + b.upstream, of: a.responses + b.responses, source: b.source ?? a.source ?? 'hosting platform' });
  };

  try {
    const launched = await launchBrowser({ headless: args.headless, slowMo: args.slowMo ?? (fast || args.headless ? 0 : 90) }, log);
    browser = launched.browser;
    out.browserLabel = launched.label;
    const b = browser;

    const openWindow = async (label: string): Promise<Win> => {
      const context = await newGuardedContext(b, { allowlist: input.allowlist, headless: args.headless, onBlocked: (u) => out.blockedRequests.push(u) });
      context.on('response', (res) => {
        try {
          const type = res.request().resourceType();
          if (type !== 'document' && type !== 'fetch' && type !== 'xhr') return;
          countResponse(browserTraffic, res.status(), upstreamRefusal({ status: res.status(), headers: res.headers() }));
        } catch {
          /* response of a page that is already closed */
        }
      });
      const page = await context.newPage();
      const dialogs = watchDialogs(page);
      const win = { context, page, dialogs };
      windows.push(win);
      if (args.verbose) log(gray(`  opened browser window: ${label}`));
      return win;
    };
    const closeWindow = async (w: Win | null): Promise<void> => {
      if (!w) return;
      await w.context.close().catch(() => undefined);
      const i = windows.indexOf(w);
      if (i >= 0) windows.splice(i, 1);
    };

    // Warm the dev server (first compile of a route takes seconds) and find a recipe for the comment scenes.
    log(dim('  warming up the pages the browser will open...'));
    for (const p of ['/login', '/signup', '/security', '/discover', '/pantry', '/recipes', '/']) await input.http.get(p).catch(() => undefined);
    const rec = await input.http.get(`${CONTRACT.paths.recipes}?limit=1`).catch(() => null);
    const recipeId = (rec?.json as { data?: { recipes?: { _id?: string }[] } } | null)?.data?.recipes?.[0]?._id ?? null;
    if (recipeId) await input.http.get(`${CONTRACT.pages.recipes}/${recipeId}`).catch(() => undefined);

    // Visual victim (brute force target) via the API; the bystander signs up through the real form below.
    const needsVictim = scenes.some((s) => s.id === 'V6');
    const visVictim = needsVictim ? await input.accounts.register('vis-victim') : null;
    if (needsVictim && !visVictim?.registered) log(yellow('  vis-victim could not be created: the brute-force scene will be skipped'));

    // Windows: the attacker browser on the left half, the Security Center on the right half.
    const attack = await openWindow('attacker');
    await attack.page.goto('about:blank');
    const screen = await screenSize(attack.page);
    const half = Math.floor(screen.w / 2);
    await placeWindow(attack.page, { left: 0, top: 0, width: half, height: screen.h });

    // On-page disclaimer (consent) before anything is attacked.
    await attack.page.goto(`${origin}${CONTRACT.pages.login}`, { waitUntil: 'domcontentloaded' });
    await attack.page.waitForTimeout(fast ? 300 : 1600);
    await setBanner(attack.page, {
      mode: 'info',
      title: 'ETHICAL SECURITY SIMULATION  ·  own system only  ·  synthetic *@savora.test accounts  ·  everything is cleaned up',
      sub: 'a controlled test of SAVORA’s own defences: watch each attack get blocked',
      step: 0,
      total: scenes.length,
    });
    await attack.page.waitForTimeout(fast ? 200 : 3200);

    let admin: Win | null = null;
    const adminWanted = scenes.some((s) => s.id === 'V9') && !!input.adminCreds && !args.noAdmin;
    if (adminWanted && input.adminCreds) {
      admin = await openWindow('security center (admin)');
      await placeWindow(admin.page, { left: half, top: 0, width: screen.w - half, height: screen.h });
      const ok = await adminSignIn(admin.page, origin, input.adminCreds, fast);
      if (!ok) {
        log(yellow('  admin sign-in through the form failed: the Security Center scene will be skipped'));
        await closeWindow(admin);
        admin = null;
      } else {
        await setBanner(admin.page, { mode: 'admin', title: 'SECURITY CENTER  ·  waiting for the attacks to arrive...', sub: 'this is the administrator’s live view of the same attack', step: 0, total: scenes.length });
        await attack.page.bringToFront().catch(() => undefined);
      }
    }

    const env: SceneEnv = {
      origin,
      fast,
      typeDelayMs: fast || args.headless ? 0 : 35,
      pauseMs: fast ? 0 : 2300,
      total: scenes.length,
      index: 0,
      attackPage: attack.page,
      attackContext: attack.context,
      attackDialogs: attack.dialogs,
      accounts: input.accounts,
      visVictim: visVictim?.registered ? visVictim : null,
      visBystander: null,
      recipeId,
      refs: [],
      admin: admin ? { page: admin.page, dialogs: admin.dialogs } : null,
      openWindow: async (label) => openWindow(label),
      log,
    };

    // CSP console watch on the four public pages (reported under AT-CFG-01).
    if (wantCsp) {
      const since = snapshot();
      out.results.push(correct(await cspWatch(env, getDef('AT-CFG-01')), since));
    }

    // The bystander signs up through the real form in its own window (setup, not an attack).
    let bystanderWin: Win | null = null;
    if (scenes.some((s) => s.id === 'V5' || s.id === 'V8')) {
      bystanderWin = await openWindow('bystander');
      env.visBystander = await signUpBystander(env, bystanderWin);
      await attack.page.bringToFront().catch(() => undefined);
    }

    let n = 0;
    /** The previous scene was refused by the platform: check (one health probe) before the next scene. */
    let suspect = (browserTraffic.upstream > 0 || input.http.stats.upstream > 0) && !!guard;
    for (let i = 0; i < scenes.length; i++) {
      const scene = scenes[i];
      if (input.isAborted?.()) {
        log(yellow('  aborted by the operator: skipping the remaining scenes...'));
        break;
      }
      if (suspect && guard) {
        suspect = false;
        if ((await guard.ensureClear('attacks')) === 'stuck') {
          const source = guard.lastStuckSource ?? 'hosting platform';
          for (const rest of scenes.slice(i)) out.results.push(notRunResult(getDef(rest.attackId), 'visual', source, guard.waitedSec));
          log(yellow(`  ${scenes.length - i} remaining scene(s) not run: the hosting platform is still blocking this IP.`));
          break;
        }
      }
      n++;
      let result: AttackResult;
      const since = snapshot();
      try {
        result = await runScene(scene.id, env, bystanderWin, closeWindow);
      } catch (err) {
        const def = getDef(scene.attackId);
        const shot = await screenshotJpeg(attack.page).catch(() => undefined);
        result = { ...makeResult(def, Date.now(), { verdict: 'INCONCLUSIVE', actual: 'scene failed', notes: [`Visual scene ${scene.id} failed: ${(err as Error).message.split('\n')[0]}`] }, { screenshot: shot }), mode: 'visual' };
        if (args.verbose) log(gray((err as Error).stack ?? ''));
      }
      result = correct(result, since);
      suspect = !!result.evidence.upstream;
      out.results.push(result);
      log(progressLine(n, scenes.length, result));
      if (args.verbose) for (const note of result.notes) log(gray(`        note: ${note}`));
    }
  } catch (err) {
    out.fatal = (err as Error).message;
  } finally {
    for (const w of [...windows]) await w.context.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }

  out.upstreamRefusals = browserTraffic.upstream;

  // Clean-up of everything the visual phase created (vis-victim, vis-bystander and any accepted hostile signup).
  // If the platform blocked this IP during the scenes, wait for the block to lift first so nothing is left behind.
  const pending = input.accounts.accounts.some((a) => a.registered && !a.deleted);
  if (pending && guard && (browserTraffic.upstream > 0 || input.http.stats.upstream > 0)) await guard.ensureClear('clean-up').catch(() => 'stuck');
  const { failed } = await input.accounts.cleanupAll();
  if (failed.length > 0) log(red(`  visual clean-up incomplete: ${failed.join('; ')}`));
  if (out.blockedRequests.length > 0) log(gray(`  the browser guard aborted ${out.blockedRequests.length} request(s) to hosts outside the allow-list`));
  return out;
}

async function runScene(id: string, env: SceneEnv, bystander: Win | null, closeWindow: (w: Win | null) => Promise<void>): Promise<AttackResult> {
  switch (id) {
    case 'V1':
      return v1(env);
    case 'V2':
      return v2(env);
    case 'V3':
      return v3(env);
    case 'V4':
      return v4(env);
    case 'V10':
      return v10(env);
    case 'V5': {
      const r = await v5(env, bystander);
      return r;
    }
    case 'V6':
      return v6(env);
    case 'V7':
      return v7(env);
    case 'V8': {
      // A completely fresh browser context: a different person on a different device.
      await closeWindow(bystander);
      const win = await env.openWindow('legitimate user (fresh browser)');
      try {
        return await v8(env, win);
      } finally {
        await closeWindow(win);
        await env.attackPage.bringToFront().catch(() => undefined);
      }
    }
    case 'V9':
      return v9(env);
    default:
      throw new Error(`unknown scene ${id}`);
  }
}

async function adminSignIn(page: Page, origin: string, creds: AdminCreds, fast: boolean): Promise<boolean> {
  try {
    await page.goto(`${origin}${CONTRACT.pages.login}?next=%2Fsecurity`, { waitUntil: 'domcontentloaded' });
    const emailSel = await firstSelector(page, CONTRACT.selectors.loginEmail);
    const passSel = await firstSelector(page, CONTRACT.selectors.loginPassword);
    const submitSel = await firstSelector(page, CONTRACT.selectors.loginSubmit);
    await setBanner(page, { mode: 'admin', title: 'SECURITY CENTER  ·  the administrator signs in', step: 0, total: 0 });
    await typeInto(page, emailSel, creds.email, fast ? 0 : 20);
    await typeInto(page, passSel, creds.password, 0); // masked, never revealed
    await page.locator(submitSel).first().click();
    await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 45_000 });
    // The (auth) layout normally forwards to ?next=; make sure the window ends up on the Security Center either way.
    if (!new URL(page.url()).pathname.startsWith('/security')) await page.goto(`${origin}${CONTRACT.pages.security}`, { waitUntil: 'domcontentloaded' });
    return true;
  } catch {
    return false;
  }
}

async function cspWatch(env: SceneEnv, def: ReturnType<typeof getDef>): Promise<AttackResult> {
  const started = Date.now();
  const page = env.attackPage;
  const found: { page: string; d: string; b: string }[] = [];
  for (const p of ['/', '/recipes', '/login', '/signup']) {
    try {
      await page.goto(`${env.origin}${p}`, { waitUntil: 'load' });
      await page.waitForTimeout(env.fast ? 200 : 1400);
      const list = (await page.evaluate('window.__cspv || []')) as { d: string; b: string }[];
      for (const v of list) found.push({ page: p, d: v.d, b: v.b });
    } catch {
      /* a page that fails to load is reported by the other checks */
    }
  }
  const ev =
    found.length === 0
      ? { verdict: 'BLOCKED' as const, actual: 'no CSP violations on /, /recipes, /login, /signup', notes: ['Normal browsing triggers no Content-Security-Policy violation (nothing legitimate is broken by the policy).'], layer: 'CSP' }
      : { verdict: 'MITIGATED' as const, actual: `${found.length} CSP violation(s)`, notes: found.slice(0, 6).map((v) => `${v.page}: ${v.d} blocked ${v.b || '(inline)'}`) };
  const shot = await screenshotJpeg(page);
  return { ...makeResult(def, started, ev, { facts: { violations: found.length }, screenshot: shot }, { payload: 'visit /, /recipes, /login, /signup and listen for securitypolicyviolation events', expected: 'zero CSP violations during normal browsing' }), mode: 'visual' };
}
