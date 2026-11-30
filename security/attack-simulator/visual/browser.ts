import type { Browser, BrowserContext, Page } from '@playwright/test';
import { isUrlAllowed, type Allowlist } from '../guard';
import { BANNER_SOURCE } from './banner';

/** Browser plumbing for the visual mode: launch with fallbacks, no-pivoting route guard, window placement, dialog watch. */

export interface LaunchedBrowser {
  browser: Browser;
  /** "Google Chrome", "Microsoft Edge" or "bundled Chromium" */
  label: string;
  headless: boolean;
}

export interface LaunchOptions {
  headless: boolean;
  slowMo: number;
}

const WINDOW_ARGS = ['--window-size=1280,880', '--window-position=0,0', '--disable-features=Translate', '--no-first-run', '--no-default-browser-check', '--disable-infobars'];

/** Tries installed Chrome first, then Edge, then the Playwright-bundled Chromium (`npx playwright install chromium`). */
export async function launchBrowser(opts: LaunchOptions, log: (line: string) => void): Promise<LaunchedBrowser> {
  const { chromium } = await import('@playwright/test');
  const attempts: { label: string; channel?: 'chrome' | 'msedge' }[] = [
    { label: 'Google Chrome', channel: 'chrome' },
    { label: 'Microsoft Edge', channel: 'msedge' },
    { label: 'bundled Chromium' },
  ];
  const errors: string[] = [];
  for (const a of attempts) {
    try {
      const browser = await chromium.launch({ headless: opts.headless, slowMo: opts.slowMo, channel: a.channel, args: WINDOW_ARGS });
      log(`  browser: ${a.label}${opts.headless ? ' (headless)' : ''}`);
      return { browser, label: a.label, headless: opts.headless };
    } catch (err) {
      errors.push(`${a.label}: ${(err as Error).message.split('\n')[0]}`);
    }
  }
  throw new Error(`No browser could be launched. Run "npx playwright install chromium". Details: ${errors.join(' | ')}`);
}

export interface ContextOptions {
  allowlist: Allowlist;
  headless: boolean;
  /** Called for every request the guard aborted. */
  onBlocked?: (url: string) => void;
}

/**
 * New context with the safety rails of threat model 9.2: every non-GET request or navigation to a host outside the
 * allow-list is ABORTED (passive images/fonts/styles may load so pages render). `bypassCSP` is never set.
 */
export async function newGuardedContext(browser: Browser, opts: ContextOptions): Promise<BrowserContext> {
  const context = await browser.newContext({
    viewport: opts.headless ? { width: 1280, height: 800 } : null,
    ignoreHTTPSErrors: false,
    acceptDownloads: false,
    locale: 'en-US',
  });
  context.setDefaultTimeout(25_000);
  context.setDefaultNavigationTimeout(90_000);
  await context.addInitScript({ content: BANNER_SOURCE });
  await context.route('**/*', async (route) => {
    const req = route.request();
    const url = req.url();
    if (/^(data|blob|about|chrome-error|chrome):/i.test(url) || isUrlAllowed(url, opts.allowlist)) {
      await route.fallback();
      return;
    }
    const passive = req.method() === 'GET' && ['image', 'font', 'media', 'stylesheet'].includes(req.resourceType());
    if (passive) {
      await route.fallback();
      return;
    }
    opts.onBlocked?.(url);
    await route.abort('blockedbyclient');
  });
  return context;
}

export interface DialogLog {
  count: number;
  messages: string[];
}

/** Any JavaScript dialog means an XSS payload executed: record it and DISMISS it (an open dialog freezes the page). */
export function watchDialogs(page: Page): DialogLog {
  const log: DialogLog = { count: 0, messages: [] };
  page.on('dialog', (dialog) => {
    log.count++;
    log.messages.push(`${dialog.type()}: ${dialog.message().slice(0, 80)}`);
    dialog.dismiss().catch(() => undefined);
  });
  return log;
}

/** Best effort (Chromium only): position the window of `page`. Failure is harmless. */
export async function placeWindow(page: Page, bounds: { left: number; top: number; width: number; height: number }): Promise<void> {
  try {
    const cdp = await page.context().newCDPSession(page);
    const { windowId } = (await cdp.send('Browser.getWindowForTarget')) as { windowId: number };
    await cdp.send('Browser.setWindowBounds', { windowId, bounds: { ...bounds, windowState: 'normal' } });
    await cdp.detach();
  } catch {
    /* headless or unsupported: ignore */
  }
}

/** Available screen size (for the side-by-side layout). */
export async function screenSize(page: Page): Promise<{ w: number; h: number }> {
  try {
    const s = (await page.evaluate('({ w: screen.availWidth, h: screen.availHeight })')) as { w: number; h: number };
    if (s.w >= 800 && s.h >= 500) return s;
  } catch {
    /* ignore */
  }
  return { w: 1920, h: 1040 };
}

/** First selector from the list that resolves to something on the page (frozen testid first, then fallbacks). */
export async function firstSelector(page: Page, selectors: readonly string[], timeoutMs = 20_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const sel of selectors) {
      if ((await page.locator(sel).count().catch(() => 0)) > 0) return sel;
    }
    await page.waitForTimeout(250);
  }
  throw new Error(`none of the selectors matched: ${selectors.join(' | ')}`);
}

/**
 * Switches off client-side validation ON CAMERA so the hostile string actually reaches the server
 * (`type=email` + `required` would stop it in the browser). Optionally reveals the password field (attack strings only).
 */
export async function disableClientValidation(page: Page, revealPassword: boolean): Promise<void> {
  await page.evaluate(`(() => {
    document.querySelectorAll('form').forEach(function (f) { f.noValidate = true; });
    document.querySelectorAll('input').forEach(function (i) {
      i.removeAttribute('required'); i.removeAttribute('pattern'); i.removeAttribute('minlength'); i.removeAttribute('maxlength');
      if (i.type === 'email') i.type = 'text';
      if (${revealPassword ? 'true' : 'false'} && i.type === 'password') i.type = 'text';
    });
  })()`);
}

/**
 * Shows or hides the password text. React resets a controlled input's `type` on every keystroke, so editing the DOM is not
 * enough: the page's own "Show password" toggle is clicked when it exists (it is visible on camera, which is the point), and the
 * DOM attribute is only the fallback.
 */
export async function setPasswordVisible(page: Page, selector: string, visible: boolean): Promise<void> {
  const current = (await page.evaluate(`(function () { var i = document.querySelector(${JSON.stringify(selector)}); return i ? i.type : ''; })()`).catch(() => '')) as string;
  if (current === (visible ? 'text' : 'password')) return;
  const toggle = page.locator(visible ? 'button[aria-label="Show password"]' : 'button[aria-label="Hide password"]');
  if ((await toggle.count().catch(() => 0)) > 0) {
    await toggle.first().click({ timeout: 3000 }).catch(() => undefined);
    return;
  }
  await page.evaluate(`(function () { var i = document.querySelector(${JSON.stringify(selector)}); if (i) i.type = ${visible ? "'text'" : "'password'"}; })()`);
}

/** Types visibly, like a person: click, clear, then one key at a time. */
export async function typeInto(page: Page, selector: string, text: string, delayMs: number): Promise<void> {
  const loc = page.locator(selector).first();
  // Verify the value stuck: a page that finishes hydrating mid-typing resets controlled inputs, so retry once or twice.
  for (let attempt = 0; attempt < 3; attempt++) {
    await loc.click();
    await loc.fill('');
    if (delayMs <= 0 || text.length > 120 || attempt > 0) await loc.fill(text);
    else await loc.pressSequentially(text, { delay: delayMs });
    if ((await loc.inputValue().catch(() => text)) === text) return;
    await page.waitForTimeout(400);
  }
}

export async function screenshotJpeg(page: Page): Promise<string | undefined> {
  try {
    const buf = await page.screenshot({ type: 'jpeg', quality: 55, timeout: 8000 });
    return buf.toString('base64');
  } catch {
    return undefined;
  }
}
