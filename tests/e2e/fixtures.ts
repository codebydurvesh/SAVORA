import { test as base, expect, type Page } from '@playwright/test';
import { ADMIN_STATE, DEMO_STATE } from './global-setup';

export { expect };
export { ADMIN_STATE, DEMO_STATE };

/**
 * Every test gets a `page` that records, and at teardown FAILS on:
 *   - uncaught page errors (window.onerror / unhandled rejections)
 *   - React hydration errors (dev messages and the minified production codes #418 / #423 / #425)
 *   - Content-Security-Policy violations (`securitypolicyviolation` events)
 *   - broken images (HTTP >= 400 / failed image requests, plus `naturalWidth === 0` on the final page)
 *   - unexpected 5xx responses
 *   - any call to a Groq-backed endpoint when the test is not tagged @ai (default runs must be deterministic)
 * A test that legitimately expects one of these calls `tolerate(page, /regex/)` first.
 */

/** API routes that can reach Groq. The default (non-@ai) run must never touch them. */
const AI_ENDPOINTS: RegExp[] = [
  /\/api\/assistant\/(chat|transcribe)/,
  /\/api\/recommendations\/(mood|chef|explain)/,
  /\/api\/substitutions\/(ai|explain)/,
  /\/api\/nutrition\/analyze\/enhance/,
  /\/api\/pantry\/leftover-chef/, // (pantry/parse is rules-first and the specs switch its AI helper off)
  /\/api\/dietary\/(scan-label|profile\/suggest)/,
  /\/api\/shopping-lists\/[^/]+\/suggestions/,
  /\/api\/security\/(digest|prompt-check)/,
];

const HYDRATION = /hydrat|Minified React error #(418|423|425)|did not match\. (Server|Client)|text content does not match/i;

interface Bag {
  problems: string[];
  tolerated: RegExp[];
}
const bags = new WeakMap<Page, Bag>();

/** Declare that a matching problem message is expected in this test (e.g. an intentional 5xx probe). */
export function tolerate(page: Page, pattern: RegExp): void {
  bags.get(page)?.tolerated.push(pattern);
}

/** Fails if any <img> on the page finished loading with zero natural width (lazy images are scrolled into view first). */
export async function expectNoBrokenImages(page: Page): Promise<void> {
  const broken = await brokenImages(page);
  expect(broken, `broken images: ${broken.join(', ')}`).toEqual([]);
}

async function brokenImages(page: Page): Promise<string[]> {
  if (page.isClosed()) return [];
  try {
    return await page.evaluate(async () => {
      const imgs = Array.from(document.images);
      // nudge lazy images near the viewport, then give them a moment
      for (const img of imgs) if (img.loading === 'lazy' && !img.complete) img.loading = 'eager';
      await new Promise((r) => setTimeout(r, 800));
      return Array.from(document.images)
        .filter((img) => img.complete && img.naturalWidth === 0 && (img.currentSrc || img.src))
        .map((img) => (img.currentSrc || img.src).slice(0, 120));
    });
  } catch {
    return []; // page navigating away: the network-level checks still apply
  }
}

export const test = base.extend<{ page: Page }>({
  page: async ({ page }, provide, testInfo) => {
    const bag: Bag = { problems: [], tolerated: [] };
    bags.set(page, bag);
    const isAiTest = /@ai/.test(testInfo.title) || /@ai/.test(testInfo.titlePath.join(' '));
    const add = (msg: string) => bag.problems.push(msg);

    await page.exposeFunction('__e2eReport', (msg: string) => add(msg));
    await page.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', (e) => {
        const w = window as unknown as { __e2eReport?: (m: string) => void };
        w.__e2eReport?.(`CSP violation: ${e.violatedDirective} blocked ${e.blockedURI || '(inline)'} on ${location.pathname}`);
      });
    });

    page.on('pageerror', (err) => add(`pageerror: ${String(err.message).slice(0, 300)} (${new URL(page.url() || 'http://x/').pathname})`));
    page.on('console', (msg) => {
      if (msg.type() !== 'error' && msg.type() !== 'warning') return;
      const text = msg.text();
      if (HYDRATION.test(text)) add(`hydration: ${text.slice(0, 300)}`);
    });
    page.on('response', (res) => {
      const url = res.url();
      const status = res.status();
      const req = res.request();
      if (status >= 500) add(`HTTP ${status} ${req.method()} ${new URL(url).pathname}`);
      if (req.resourceType() === 'image' && status >= 400) add(`broken image HTTP ${status}: ${url.slice(0, 120)}`);
    });
    page.on('requestfailed', (req) => {
      if (req.resourceType() === 'image') {
        const reason = req.failure()?.errorText ?? '';
        if (!/ABORTED/i.test(reason)) add(`broken image (${reason}): ${req.url().slice(0, 120)}`);
      }
    });
    if (!isAiTest) {
      // The Food Log opens the nutrition coach, which phrases its summary with Groq (cached 6 h). Stub it with the rules-only
      // answer so the default run never reaches Groq; the @ai specs exercise the real endpoint.
      await page.route('**/api/nutrition/coach*', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true, data: { insights: [], ai: null, basedOnDays: 0, meta: { engine: 'rules', reason: 'not_enough_data' } } }),
        })
      );
      page.on('request', (req) => {
        const path = new URL(req.url()).pathname;
        if (AI_ENDPOINTS.some((re) => re.test(path))) add(`AI endpoint called in a non-@ai test: ${req.method()} ${path}`);
        // the planner uses one route for both engines: only `"mode":"ai"` reaches Groq
        if (/^\/api\/meal-plans(\/[^/]+\/reoptimize|\/generate)?$/.test(path) && /"mode"\s*:\s*"ai"/.test(req.postData() ?? '')) {
          add(`AI planner mode used in a non-@ai test: ${req.method()} ${path}`);
        }
      });
    }

    await provide(page);

    for (const src of await brokenImages(page)) add(`broken image (naturalWidth 0): ${src}`);
    const real = bag.problems.filter((p) => !bag.tolerated.some((re) => re.test(p)));
    expect(real, `Browser problems detected:\n${real.join('\n')}`).toEqual([]);
  },
});

/* ------------------------------------------------------------------ data hygiene helpers (demo account) */

/** fetch() from inside the page, so cookies and the Origin header match a real click (CSRF-safe). */
export async function apiJson<T = unknown>(page: Page, method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
  return page.evaluate(
    async ({ method, path, body }) => {
      const res = await fetch(path, {
        method,
        credentials: 'include',
        headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      return { status: res.status, data: json.data };
    },
    { method, path, body }
  );
}

/** ids of a list endpoint (`data` is an array of { _id }). Call BEFORE the test mutates anything. */
export async function listIds(page: Page, path: string): Promise<string[]> {
  const { data } = await apiJson<Array<{ _id: string }>>(page, 'GET', path);
  return Array.isArray(data) ? data.map((d) => d._id) : [];
}

/** Deletes whatever the test created under `path` (plans, shopping lists) so the demo account stays as it was seeded. */
export async function removeNew(page: Page, path: string, before: string[]): Promise<void> {
  const now = await listIds(page, path);
  for (const id of now.filter((x) => !before.includes(x))) await apiJson(page, 'DELETE', `${path}/${id}`);
}

