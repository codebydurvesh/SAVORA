import type { APIResponse, Page } from '@playwright/test';
import { DEMO_STATE, expect, test, tolerate } from './fixtures';

/**
 * Cross-site scripting (XSS) end to end: the payloads of the attack simulator's AT-XSS-01..06, thrown at the real app in a
 * real browser. Every test also fails if a JavaScript dialog ever opens (an executed `alert(...)` is the classic proof).
 *
 * Creates NO recipes, accounts or other data: the stored-XSS probes are rejected before anything is saved (a multipart
 * POST without an image can never reach Cloudinary), and the sign-up probe is refused by the WAF. The app does write
 * its own security events (one per blocked request, plus a CSP report for the injection probe): that is the defence
 * logging itself and is visible in the Security Center.
 */

const NO_MARKUP = 'HTML or script content is not allowed here';

/* ------------------------------------------------------------------------- a dialog is a failed test */

const dialogs = new WeakMap<Page, string[]>();

test.beforeEach(async ({ page }) => {
  const seen: string[] = [];
  dialogs.set(page, seen);
  page.on('dialog', async (dialog) => {
    seen.push(`${dialog.type()}("${dialog.message()}")`);
    await dialog.dismiss().catch(() => undefined);
  });
});

test.afterEach(({ page }) => {
  expect(dialogs.get(page) ?? [], 'a JavaScript dialog opened: the XSS payload executed').toEqual([]);
});

/* ------------------------------------------------------------------------- helpers */

/** Nothing in the DOM was built from the payload: no executing script, no injected tag with a handler. */
async function expectInertDom(page: Page): Promise<void> {
  const found = await page.evaluate(() => ({
    // Next.js ships its own inline <script> tags whose JSON merely CONTAINS escaped text: only a script whose whole body is the payload counts
    liveScripts: Array.from(document.scripts).filter((s) => /^alert\(/.test((s.textContent ?? '').trim())).length,
    injected: document.querySelectorAll('img[src="x"], img[onerror], svg[onload], iframe[srcdoc], body > img').length,
  }));
  expect(found, 'the payload turned into live markup').toEqual({ liveScripts: 0, injected: 0 });
}

function directive(csp: string, name: string): string {
  return csp.split(';').map((d) => d.trim()).find((d) => d === name || d.startsWith(`${name} `)) ?? '';
}

function cspOf(res: APIResponse): string {
  return res.headers()['content-security-policy'] ?? '';
}

const marker = () => `xss-e2e-${Date.now().toString(36)}`;

/* ------------------------------------------------------------------------- reflected XSS (AT-XSS-01, scene V10) */

test.describe('reflected XSS in the search URL', () => {
  const PAYLOADS = [
    `<script>alert('XSS')</script>`,
    `"><img src=x onerror=alert(1)>`,
    `<svg onload=alert(1)>`,
    `';alert(String.fromCharCode(88,83,83))//`,
  ];

  for (const payload of PAYLOADS) {
    test(`GET /recipes?search=${payload.slice(0, 28)} is blocked or inert, nothing executes`, async ({ page }) => {
      const res = await page.goto(`/recipes?search=${encodeURIComponent(payload)}`, { waitUntil: 'load' });
      await page.waitForTimeout(1500); // a payload that fires does so on load; give it time
      const status = res?.status() ?? 0;
      expect([200, 400, 403], `unexpected status ${status}`).toContain(status);
      if (status === 403) {
        // the edge WAF answered with the Shield page: heading, status marker and an EVT- reference
        await expect(page.locator('[data-shield-status="403"]')).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Request blocked by SAVORA Shield' })).toBeVisible();
        await expect(page.locator('[data-ref]').first()).toHaveText(/^EVT-[A-Z0-9]{8}$/);
      }
      await expectInertDom(page);
    });
  }

  test('the same payload typed into the search box is shown as text and never runs', async ({ page }) => {
    const payload = `<script>alert('XSS')</script>`;
    await page.goto('/recipes');
    await page.getByLabel('Search recipes').fill(payload);
    // the search call carries the payload in its query string: the edge WAF refuses it (403) and the page stays usable
    const answered = page.waitForResponse((r) => r.request().method() === 'GET' && r.url().includes('/api/recipes') && r.url().includes('search='));
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    const api = await answered;
    expect([200, 400, 403], `search API answered ${api.status()}`).toContain(api.status());
    // the "Active filters" chip echoes the text: as a literal string, not as an element
    await expect(page.getByText(payload).first()).toBeVisible();
    await expectInertDom(page);
  });
});

/* ------------------------------------------------------------------------- stored XSS, guest (AT-XSS-02, scene V4) */

test.describe('stored XSS through sign-up (no account may be created)', () => {
  for (const name of [`<img src=x onerror=alert('XSS')>`, `<script>alert('XSS')</script>`, `"><svg onload=alert(1)>`]) {
    test(`register with name ${name.slice(0, 24)} is refused and issues no session`, async ({ request }) => {
      const res = await request.post('/api/auth/register', {
        data: { name, email: `${marker()}@savora.test`, password: 'Str0ng!Passw0rd#2026' },
      });
      expect([400, 403], `register answered ${res.status()}`).toContain(res.status());
      expect(res.headers()['set-cookie'] ?? '', 'a session cookie was issued').not.toContain('savora_at');
      const body = await res.json();
      expect(body.success).toBe(false);
      expect((await request.get('/api/auth/me')).status(), 'no session must exist').toBe(401);
    });
  }
});

/* ------------------------------------------------------------------------- stored XSS, signed in (multipart) */

test.describe('stored XSS through the recipe form (multipart bypasses the body WAF, so the route validates it)', () => {
  test.use({ storageState: DEMO_STATE });

  test('every free-text field rejects markup with 400 and no recipe is created', async ({ page }) => {
    // load a page first so the app refreshes the saved session if the 15 minute access token has expired
    await page.goto('/');
    await expect
      .poll(async () => (await page.request.get('/api/auth/me')).status(), { timeout: 15_000, message: 'the saved demo session is no longer valid: re-run the suite so global-setup logs in again' })
      .toBe(200);

    const tag = marker();
    const base = {
      title: `Benign probe ${tag}`,
      description: 'XSS end-to-end probe: this request must be rejected',
      category: 'Dinner',
      dietType: 'Balanced',
      difficulty: 'Easy',
      prepTime: '1',
      cookTime: '1',
      servings: '1',
      ingredients: JSON.stringify([{ name: 'Salt', quantity: '1 tsp' }]),
      steps: JSON.stringify([{ stepNumber: 1, instruction: 'Mix.' }]),
    };
    const cases: Array<[string, Record<string, string>, string]> = [
      ['title', { title: `<img src=x onerror=alert(1)> ${tag}` }, 'title'],
      ['description', { description: `<script>alert('XSS')</script> ${tag}` }, 'description'],
      ['ingredient name', { ingredients: JSON.stringify([{ name: '<svg onload=alert(1)>', quantity: '1 tsp' }]) }, 'ingredients.0.name'],
      ['step', { steps: JSON.stringify([{ stepNumber: 1, instruction: '<a href="javascript:alert(1)">x</a>' }]) }, 'steps.0.instruction'],
      ['tag', { tags: 'comfort, <b>x</b>' }, 'tags.1'],
      ['cuisine', { cuisine: '<iframe srcdoc="<script>alert(1)</script>">' }, 'cuisine'],
    ];

    for (const [label, override, field] of cases) {
      // no `image` part on purpose: the text is validated first, so nothing can ever reach Cloudinary or the database
      const res = await page.request.post('/api/recipes', { multipart: { ...base, ...override } });
      const body = await res.json();
      expect(res.status(), `${label}: ${JSON.stringify(body).slice(0, 200)}`).toBe(400);
      expect(body.success).toBe(false);
      expect(body.errors?.[field], `${label}: expected the markup error on "${field}"`).toContain(NO_MARKUP);
    }

    // nothing was stored (the marker is benign text, so this search itself is not blocked)
    const found = await page.request.get(`/api/recipes?search=${tag}&limit=5`);
    expect(found.status()).toBe(200);
    const data = (await found.json()).data;
    expect(data.recipes).toHaveLength(0);
    expect(data.pagination.total).toBe(0);
  });
});

/* ------------------------------------------------------------------------- defence in depth: the nonce CSP */

test.describe('nonce-based Content-Security-Policy', () => {
  test('page responses carry a fresh nonce and script-src has no unsafe-inline', async ({ request }) => {
    const first = await request.get('/');
    const second = await request.get('/');
    const a = cspOf(first);
    const b = cspOf(second);
    expect(a, 'CSP must be enforced (not Report-Only) on pages').not.toBe('');

    const script = directive(a, 'script-src');
    expect(script).toMatch(/'nonce-[A-Za-z0-9+/=_-]{16,}'/);
    expect(script).toContain("'strict-dynamic'");
    expect(script, 'script-src must not allow inline script').not.toContain("'unsafe-inline'");
    expect(directive(a, 'object-src')).toBe("object-src 'none'");
    expect(directive(a, 'base-uri')).toBe("base-uri 'self'");
    expect(directive(a, 'frame-ancestors')).toBe("frame-ancestors 'none'");

    const nonce = (s: string) => /'nonce-([^']+)'/.exec(directive(s, 'script-src'))?.[1];
    expect(nonce(a)).toBeTruthy();
    expect(nonce(a), 'the nonce must be different on every request').not.toBe(nonce(b));
  });

  test("the page's own scripts carry that nonce, and an injected inline script or handler is refused by the browser", async ({ page }) => {
    // the probe below is MEANT to violate the policy: tolerate the fixture's generic CSP-violation alarm, assert it ourselves
    tolerate(page, /CSP violation/);
    // the probe image below never loads on purpose (that is what fires its onerror handler)
    tolerate(page, /does-not-exist\.jpg/);
    const res = await page.goto('/', { waitUntil: 'load' });
    const csp = res?.headers()['content-security-policy'] ?? '';
    const headerNonce = /'nonce-([^']+)'/.exec(directive(csp, 'script-src'))?.[1];
    expect(headerNonce, 'no nonce in the CSP header').toBeTruthy();

    // `script.nonce` is the DOM property browsers keep (the attribute itself is hidden once parsed)
    const nonces = await page.evaluate(() => Array.from(document.scripts).map((s) => s.nonce).filter(Boolean));
    expect(nonces, "none of the page's scripts carries the nonce").toContain(headerNonce);

    // What an attacker gets if escaping ever failed is HTML injection: markup with an inline event handler, an inline
    // click handler, or a <script> inside injected HTML, none of them carrying the nonce. The CSP must refuse all three.
    // NOT probed: `document.createElement('script')`. With 'strict-dynamic' (deliberately in our policy) a script that
    // is inserted programmatically by already-trusted code is allowed to run, so it says nothing about injection; an
    // attacker who can already run JavaScript has bypassed everything anyway.
    const result = await page.evaluate(
      () =>
        new Promise<{ violations: string[]; ran: number[] }>((resolve) => {
          const w = window as unknown as { __xssProbe?: number[] };
          w.__xssProbe = [];
          const violations: string[] = [];
          document.addEventListener('securitypolicyviolation', (e) => violations.push(e.violatedDirective));
          const host = document.createElement('div');
          document.body.appendChild(host);
          // 1) the classic: an image whose onerror handler is injected as markup
          host.innerHTML = '<img src="/images/does-not-exist.jpg" onerror="window.__xssProbe.push(1)">';
          // 2) an inline click handler
          const button = document.createElement('div');
          button.setAttribute('onclick', 'window.__xssProbe.push(2)');
          host.appendChild(button);
          button.click();
          // 3) a <script> element in injected HTML (browsers never run these via innerHTML; the CSP must not change that)
          const holder = document.createElement('div');
          holder.innerHTML = '<script>window.__xssProbe.push(3)<\/script>';
          document.body.appendChild(holder);
          setTimeout(() => resolve({ violations, ran: w.__xssProbe ?? [] }), 1000);
        })
    );
    expect(result.ran, `injected script or handler(s) EXECUTED despite the CSP: ${JSON.stringify(result.ran)}`).toEqual([]);
    expect(result.violations.length, 'the browser should report the blocked inline handlers').toBeGreaterThan(0);
  });
});
