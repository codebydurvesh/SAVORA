import { randomBytes } from 'node:crypto';
import type { APIRequestContext, Page } from '@playwright/test';
import { ADMIN_STATE, DEMO_STATE, apiJson, expect, test } from './fixtures';

/**
 * Admin Panel (/admin): overview, users (block / unblock / delete), recipes (create / edit / delete through the form, image
 * URL mode only: no Cloudinary uploads here), cart analytics, URL-mirrored tabs, phone layout and the non-admin redirect.
 *
 * Data hygiene: everything this spec creates is a throw-away `e2e-<random>@savora.test` account and an `E2E Recipe <random>`
 * recipe. The seeded demo / admin / system accounts are only ever READ. `afterAll` removes leftovers through the admin API
 * (a 404 just means the test already deleted it). The throw-away account is registered and logged in through STANDALONE
 * request contexts: a register / login through `page` would replace the admin cookies of the browser context.
 */

const BASE_URL = process.env.E2E_BASE_URL ?? `http://localhost:${process.env.E2E_PORT ?? 3000}`;
/** Same photo SmartImage used as its fallback: known to exist, on a host the CSP allows. */
const IMAGE_URL = 'https://images.pexels.com/photos/1640777/pexels-photo-1640777.jpeg?auto=compress&cs=tinysrgb&w=800';

const RUN = randomBytes(4).toString('hex');
const USER = { name: `E2E Throwaway ${RUN}`, email: `e2e-${RUN}@savora.test`, password: strongPassword(), id: '' };
const RECIPE_TITLE = `E2E Recipe ${RUN}`;
const RECIPE_EDITED = `${RECIPE_TITLE} edited`;

/** 10+ bytes, 4 character classes, no 4-in-a-row runs, no keyboard / alphabet walks (the sign-up policy rejects those). */
function strongPassword(): string {
  const walks = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm', '0123456789', 'abcdefghijklmnopqrstuvwxyz'];
  for (;;) {
    const candidate = `Aa1!${randomBytes(18).toString('base64').replace(/[+/=]/g, 'x')}`;
    const lower = candidate.toLowerCase();
    const walked = walks.some((w) => {
      for (let i = 0; i + 4 <= w.length; i++) {
        const piece = w.slice(i, i + 4);
        if (lower.includes(piece) || lower.includes([...piece].reverse().join(''))) return true;
      }
      return false;
    });
    if (!/(.)\1{3}/.test(candidate) && !walked) return candidate;
  }
}

let publicApi: APIRequestContext; // no cookies: register + login of the throw-away user
let adminApi: APIRequestContext; // admin cookies: clean-up only

test.beforeAll(async ({ playwright }) => {
  publicApi = await playwright.request.newContext({ baseURL: BASE_URL });
  adminApi = await playwright.request.newContext({ baseURL: BASE_URL, storageState: ADMIN_STATE });
});

test.afterAll(async () => {
  try {
    // never touch anything that is not provably ours
    if (/^e2e-[0-9a-f]{8}@savora\.test$/.test(USER.email)) {
      let id = USER.id;
      if (!id) {
        const found = await adminApi.get(`/api/admin/users?search=${encodeURIComponent(USER.email)}&limit=5`);
        const list = found.ok() ? ((await found.json()).data?.items as Array<{ id: string; email: string }> | undefined) : undefined;
        id = list?.find((u) => u.email === USER.email)?.id ?? '';
      }
      if (id) await adminApi.delete(`/api/admin/users/${id}`); // 404 = already deleted by the test
    }
    const recipes = await adminApi.get(`/api/admin/recipes?search=${encodeURIComponent(RECIPE_TITLE)}&limit=20`);
    const items = recipes.ok() ? ((await recipes.json()).data?.items as Array<{ id: string; title: string }> | undefined) : undefined;
    for (const r of items ?? []) {
      if (r.title.startsWith(RECIPE_TITLE)) await adminApi.delete(`/api/admin/recipes/${r.id}`);
    }
  } finally {
    await adminApi.dispose();
    await publicApi.dispose();
  }
});

/** The admin panel must never use alert / confirm / prompt: record any dialog (and dismiss it so the page cannot hang). */
let dialogs: string[] = [];
test.beforeEach(({ page }) => {
  dialogs = [];
  page.on('dialog', (dialog) => {
    dialogs.push(`${dialog.type()}: ${dialog.message()}`);
    void dialog.dismiss();
  });
});
test.afterEach(() => {
  expect(dialogs, 'the admin panel opened a JavaScript dialog').toEqual([]);
});

const userRow = (page: Page) => page.locator(`[data-testid="admin-user-row"][data-email="${USER.email}"]`);
const recipeRow = (page: Page, title: string) => page.locator(`[data-testid="admin-recipe-row"][data-title="${title}"]`);

test.describe('admin panel', () => {
  test.use({ storageState: ADMIN_STATE });
  test.describe.configure({ mode: 'serial' });

  test('creates the throw-away shopper the user tests work on', async () => {
    const res = await publicApi.post('/api/auth/register', { data: { name: USER.name, email: USER.email, password: USER.password } });
    expect(res.status(), 'register the throw-away user').toBe(201);
    USER.id = (await res.json()).data.user._id as string;
    expect(USER.id).toMatch(/^[0-9a-f]{24}$/);
  });

  test('overview: four numeric stats, extras, chart and the newest lists', async ({ page }) => {
    await page.goto('/admin');
    await expect(page.getByTestId('admin-page')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Admin Panel', level: 1 })).toBeVisible();
    for (const stat of ['users', 'recipes', 'categories', 'posts']) {
      await expect(page.getByTestId(`admin-stat-${stat}`), stat).toHaveText(/^\d[\d,]*$/);
    }
    const users = Number((await page.getByTestId('admin-stat-users').innerText()).replace(/,/g, ''));
    expect(users).toBeGreaterThanOrEqual(2); // at least the admin and the throw-away account
    await expect(page.getByTestId('admin-extra-admins')).toHaveText(/^\d[\d,]*$/);
    await expect(page.getByRole('img', { name: /Bar chart of recipes per category/ })).toBeVisible();
    await expect(page.getByTestId('admin-recent-users')).toBeVisible();
    await expect(page.getByTestId('admin-recent-recipes')).toBeVisible();
    await expect(page.getByTestId('admin-recent-recipe').first()).toBeVisible();
  });

  test('tabs switch, mirror ?tab= in the URL and survive a reload', async ({ page }) => {
    await page.goto('/admin');
    await expect(page.getByTestId('admin-tab-overview')).toHaveAttribute('aria-selected', 'true');
    for (const tab of ['users', 'recipes', 'cart', 'overview']) {
      await page.getByTestId(`admin-tab-${tab}`).click();
      await expect(page).toHaveURL(new RegExp(`[?&]tab=${tab}(&|$)`));
      await expect(page.getByTestId(`admin-tab-${tab}`)).toHaveAttribute('aria-selected', 'true');
    }
    await page.getByTestId('admin-tab-recipes').click();
    await expect(page.getByTestId('admin-recipes-search')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('admin-tab-recipes')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('admin-recipes-search')).toBeVisible();

    await page.goto('/admin?tab=cart'); // a shared link lands on the right tab
    await expect(page.getByTestId('admin-tab-cart')).toHaveAttribute('aria-selected', 'true');
    await page.goto('/admin?tab=nonsense'); // junk falls back to the overview
    await expect(page.getByTestId('admin-tab-overview')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('admin-stat-users')).toHaveText(/^\d/);
  });

  test('keyboard: arrow keys move between the tabs', async ({ page }) => {
    await page.goto('/admin');
    await page.getByTestId('admin-tab-overview').focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('admin-tab-users')).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveURL(/tab=users/);
  });

  test('users: search finds the throw-away user, filters apply, nonsense shows the empty state', async ({ page }) => {
    await page.goto('/admin?tab=users');
    await expect(page.getByTestId('admin-user-row').first()).toBeVisible();
    await page.getByTestId('admin-users-search').fill(USER.email);
    await expect(userRow(page)).toHaveCount(1);
    await expect(page.getByTestId('admin-user-row')).toHaveCount(1);
    await expect(userRow(page)).toContainText(USER.name);
    await expect(userRow(page).getByTestId('admin-user-status')).toHaveText('Active');

    await page.getByTestId('admin-users-status').selectOption('blocked');
    await expect(page.getByTestId('admin-user-row')).toHaveCount(0);
    await expect(page.getByText('No users match')).toBeVisible();
    await page.getByTestId('admin-users-status').selectOption('all');
    await expect(userRow(page)).toHaveCount(1);

    await page.getByTestId('admin-users-search').fill(`zzz-nobody-${RUN}`);
    await expect(page.getByTestId('admin-user-row')).toHaveCount(0);
    await expect(page.getByText('No users match')).toBeVisible();
  });

  test('users: the signed-in admin (and any admin) cannot be blocked or deleted from the panel', async ({ page }) => {
    await page.goto('/admin?tab=users');
    await expect(page.getByTestId('admin-user-row').first()).toBeVisible(); // the panel's own API calls have refreshed an expired session
    const me = await apiJson<{ user: { email: string } }>(page, 'GET', '/api/auth/me');
    expect(me.status).toBe(200);
    await page.getByTestId('admin-users-search').fill(me.data.user.email);
    const own = page.getByTestId('admin-user-row').filter({ hasText: 'You' });
    await expect(own).toHaveCount(1);
    await expect(own.getByTestId('admin-user-block')).toBeDisabled();
    await expect(own.getByTestId('admin-user-delete')).toBeDisabled();
  });

  test('users: block shows the badge and stops sign-in (403); unblock restores it; delete removes the user', async ({ page }) => {
    expect(USER.email).toMatch(/^e2e-[0-9a-f]{8}@savora\.test$/); // never act on anything else
    await page.goto('/admin?tab=users');
    await page.getByTestId('admin-users-search').fill(USER.email);
    await expect(userRow(page)).toHaveCount(1);
    const status = userRow(page).getByTestId('admin-user-status');
    await expect(status).toHaveText('Active');

    // block
    await userRow(page).getByTestId('admin-user-block').click();
    await expect(status).toHaveText('Blocked');
    await expect(userRow(page).getByTestId('admin-user-block')).toHaveText('Unblock');
    const refused = await publicApi.post('/api/auth/login', { data: { email: USER.email, password: USER.password } });
    expect(refused.status(), 'a blocked user cannot sign in').toBe(403);

    // unblock
    await userRow(page).getByTestId('admin-user-block').click();
    await expect(status).toHaveText('Active');
    const allowed = await publicApi.post('/api/auth/login', { data: { email: USER.email, password: USER.password } });
    expect(allowed.status(), 'an unblocked user can sign in again').toBe(200);

    // delete: cancelling the confirmation keeps the user (only ever the throw-away account is clicked on)
    await userRow(page).getByTestId('admin-user-delete').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(USER.email); // names the user
    await expect(dialog).toContainText(/recipes/i); // and says what goes with it
    await page.getByTestId('admin-confirm-cancel').click();
    await expect(dialog).toBeHidden();
    await expect(userRow(page)).toHaveCount(1);

    // delete for real
    await userRow(page).getByTestId('admin-user-delete').click();
    await expect(dialog).toBeVisible();
    await page.getByTestId('admin-confirm-delete').click();
    await expect(userRow(page)).toHaveCount(0);
    await expect(page.getByText('No users match')).toBeVisible();
    const gone = await publicApi.post('/api/auth/login', { data: { email: USER.email, password: USER.password } });
    expect(gone.status(), 'a deleted user cannot sign in').toBe(401);
  });

  test('recipes: the form validates before it sends anything', async ({ page }) => {
    await page.goto('/admin?tab=recipes');
    await page.getByTestId('admin-recipe-add').click();
    const form = page.getByTestId('admin-recipe-form');
    await expect(form).toBeVisible();
    await form.getByTestId('admin-recipe-submit').click();
    await expect(form.getByTestId('admin-recipe-form-error')).toBeVisible();
    await expect(form.getByText('Recipe title is required')).toBeVisible();
    await expect(form.getByText('Recipe description is required')).toBeVisible();

    await form.getByTestId('admin-recipe-image-mode-url').click();
    await expect(form.getByTestId('admin-recipe-image-hosts')).toContainText('res.cloudinary.com');
    await expect(form.getByTestId('admin-recipe-image-hosts')).toContainText('images.pexels.com');
    await expect(form.getByTestId('admin-recipe-image-hosts')).toContainText('/images/');
    for (const [bad, message] of [
      ['http://images.pexels.com/photos/1.jpg', /must start with https/],
      ['https://example.com/a.jpg', /Host not allowed/],
      ['/images/dal.jpg', /not accepted here/],
    ] as const) {
      await form.getByTestId('admin-recipe-image-url').fill(bad);
      await form.getByTestId('admin-recipe-submit').click();
      await expect(form.getByText(message)).toBeVisible();
    }
    await form.getByTestId('admin-recipe-cancel').click();
    await expect(form).toBeHidden();
  });

  test('recipes: add (image URL), find, edit the title, delete', async ({ page }) => {
    await page.goto('/admin?tab=recipes');
    await expect(page.getByTestId('admin-recipe-row').first()).toBeVisible();

    // ---- add
    await page.getByTestId('admin-recipe-add').click();
    const form = page.getByTestId('admin-recipe-form');
    await expect(form).toBeVisible();
    await form.getByTestId('admin-recipe-title').fill(RECIPE_TITLE);
    await form.getByTestId('admin-recipe-description').fill('A throw-away recipe created by the admin panel end-to-end test.');
    await form.getByTestId('admin-recipe-category').selectOption('Dinner');
    await form.getByTestId('admin-recipe-cuisine').fill('Test Kitchen');
    await form.getByTestId('admin-recipe-tags').fill('e2e, throwaway');
    await form.getByTestId('admin-recipe-ingredient-qty-0').fill('1 cup');
    await form.getByTestId('admin-recipe-ingredient-name-0').fill('Test rice');
    await form.getByTestId('admin-recipe-ingredient-add').click();
    await form.getByTestId('admin-recipe-ingredient-qty-1').fill('2 tbsp');
    await form.getByTestId('admin-recipe-ingredient-name-1').fill('Test oil');
    await form.getByTestId('admin-recipe-step-0').fill('Rinse the rice and boil it until soft.');
    await form.getByTestId('admin-recipe-step-add').click();
    await form.getByTestId('admin-recipe-step-1').fill('Drizzle the oil and serve.');
    await form.getByTestId('admin-recipe-image-mode-url').click();
    await form.getByTestId('admin-recipe-image-url').fill(IMAGE_URL);
    await form.getByTestId('admin-recipe-submit').click();
    await expect(form).toBeHidden();

    // ---- found in the list, with its picture and the right metadata
    await page.getByTestId('admin-recipes-search').fill(RECIPE_TITLE);
    await expect(recipeRow(page, RECIPE_TITLE)).toHaveCount(1);
    await expect(page.getByTestId('admin-recipe-row')).toHaveCount(1);
    await expect(recipeRow(page, RECIPE_TITLE)).toContainText('Dinner');
    await expect(recipeRow(page, RECIPE_TITLE).getByRole('img', { name: RECIPE_TITLE })).toBeVisible();

    // ---- edit: pre-filled from the server, image kept, new title saved
    await recipeRow(page, RECIPE_TITLE).getByTestId('admin-recipe-edit').click();
    await expect(form).toBeVisible();
    await expect(form.getByTestId('admin-recipe-title')).toHaveValue(RECIPE_TITLE);
    await expect(form.getByTestId('admin-recipe-cuisine')).toHaveValue('Test Kitchen');
    await expect(form.getByTestId('admin-recipe-tags')).toHaveValue('e2e, throwaway');
    await expect(form.getByTestId('admin-recipe-ingredient-name-1')).toHaveValue('Test oil');
    await expect(form.getByTestId('admin-recipe-step-1')).toHaveValue('Drizzle the oil and serve.');
    await expect(form.getByTestId('admin-recipe-image-mode-keep')).toHaveAttribute('aria-pressed', 'true');
    await expect(form.getByRole('img', { name: `Current image of ${RECIPE_TITLE}` })).toBeVisible();
    await form.getByTestId('admin-recipe-title').fill(RECIPE_EDITED);
    await form.getByTestId('admin-recipe-submit').click();
    await expect(form).toBeHidden();
    await page.getByTestId('admin-recipes-search').fill(RECIPE_EDITED);
    await expect(recipeRow(page, RECIPE_EDITED)).toHaveCount(1);
    await expect(recipeRow(page, RECIPE_TITLE)).toHaveCount(0);

    // ---- delete through the confirmation dialog
    await recipeRow(page, RECIPE_EDITED).getByTestId('admin-recipe-delete').click();
    await expect(page.getByRole('dialog')).toContainText(RECIPE_EDITED);
    await page.getByTestId('admin-confirm-delete').click();
    await expect(recipeRow(page, RECIPE_EDITED)).toHaveCount(0);
    await expect(page.getByText('No recipes match')).toBeVisible();
  });

  test('recipes: the category filter narrows the list', async ({ page }) => {
    await page.goto('/admin?tab=recipes');
    await expect(page.getByTestId('admin-recipe-row').first()).toBeVisible();
    await page.getByTestId('admin-recipes-category').selectOption('Beverage');
    await expect(page.getByTestId('admin-recipes-category')).toHaveValue('Beverage');
    // every remaining row (if any) is a beverage
    await expect(async () => {
      const cells = await page.locator('[data-testid="admin-recipe-row"] [data-label="Category"]').allInnerTexts();
      expect(cells.every((c) => c.includes('Beverage'))).toBe(true);
    }).toPass();
  });

  test('cart analytics: the three sections render, the window can change', async ({ page }) => {
    await page.goto('/admin?tab=cart');
    for (const id of ['admin-cart-popular', 'admin-cart-trends', 'admin-cart-value']) {
      await expect(page.getByTestId(id), id).toBeVisible();
    }
    await expect(page.getByTestId('admin-cart-total')).toContainText('₹');
    await expect(page.getByTestId('admin-cart-active')).toHaveText(/^\d[\d,]*$/);
    await page.getByTestId('admin-cart-days').selectOption('7');
    await expect(page.getByTestId('admin-cart-popular')).toContainText('last 7 days');
    await page.getByTestId('admin-cart-days').selectOption('90');
    await expect(page.getByTestId('admin-cart-trends')).toContainText('last 90 days');
    for (const id of ['admin-cart-popular', 'admin-cart-trends', 'admin-cart-value']) await expect(page.getByTestId(id)).toBeVisible();
  });

  test('the Admin menu links to the panel (admins only)', async ({ page }) => {
    await page.goto('/');
    const menu = page.getByRole('button', { name: 'Admin', exact: true });
    await expect(menu).toBeVisible();
    await menu.hover();
    await page.getByRole('menuitem', { name: /Admin Panel/ }).click();
    await expect(page).toHaveURL(/\/admin(\?|$)/);
    await expect(page.getByTestId('admin-page')).toBeVisible();
  });
});

test.describe('admin panel on a phone (375px)', () => {
  test.use({ storageState: ADMIN_STATE, viewport: { width: 375, height: 740 } });

  async function expectNoHorizontalScroll(page: Page, where: string) {
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(over, `${where} scrolls horizontally by ${over}px`).toBeLessThanOrEqual(1);
  }

  test('every tab fits the screen (tables become stacked cards) and the recipe dialog stays reachable', async ({ page }) => {
    await page.goto('/admin');
    await expect(page.getByTestId('admin-stat-users')).toHaveText(/^\d/);
    await expectNoHorizontalScroll(page, 'overview');

    await page.goto('/admin?tab=users');
    await expect(page.getByTestId('admin-user-row').first()).toBeVisible();
    await expectNoHorizontalScroll(page, 'users');
    // below the table breakpoint the header row is hidden and cells carry their own labels
    await expect(page.locator('[data-testid="admin-user-row"] [data-label="Email"]').first()).toBeVisible();

    await page.goto('/admin?tab=recipes');
    await expect(page.getByTestId('admin-recipe-row').first()).toBeVisible();
    await expectNoHorizontalScroll(page, 'recipes');
    await page.getByTestId('admin-recipe-add').click();
    const form = page.getByTestId('admin-recipe-form');
    await expect(form).toBeVisible();
    await expect(form.getByTestId('admin-recipe-submit')).toBeInViewport();
    const box = await page.getByRole('dialog').boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 375 + 1).toBe(true);
    await form.getByTestId('admin-recipe-cancel').click();

    await page.goto('/admin?tab=cart');
    await expect(page.getByTestId('admin-cart-value')).toBeVisible();
    await expectNoHorizontalScroll(page, 'cart');
  });
});

test.describe('admin panel (non-admin)', () => {
  test.use({ storageState: DEMO_STATE });

  test('the demo user is turned away from /admin and sees no Admin menu', async ({ page }) => {
    // warm the session first: if the saved access token expired, /auth/me refreshes it, so the edge sees a verifiable role
    const warmed = page.waitForResponse((r) => r.url().includes('/api/auth/me') && r.status() === 200);
    await page.goto('/');
    await warmed;
    await page.goto('/admin');
    await expect(page).not.toHaveURL(/\/admin/);
    await expect(page.getByTestId('admin-page')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Admin', exact: true })).toHaveCount(0);
  });

  test('the admin APIs refuse a non-admin', async ({ page }) => {
    const warmed = page.waitForResponse((r) => r.url().includes('/api/auth/me') && r.status() === 200);
    await page.goto('/');
    await warmed;
    for (const path of ['/api/admin/overview', '/api/admin/users', '/api/admin/recipes', '/api/admin/cart-analytics']) {
      const res = await apiJson(page, 'GET', path);
      expect(res.status, path).toBe(403);
    }
  });
});
