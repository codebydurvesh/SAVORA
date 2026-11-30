import { loadEnvConfig } from '@next/env';
import type { Page } from '@playwright/test';
import { DEMO_STATE, apiJson, expect, expectNoBrokenImages, test } from './fixtures';

/** Signed-in demo user: login, account, favourites and the cart. */

loadEnvConfig(process.cwd());

test.describe('demo user: login', () => {
  // a fresh browser context: this is the one test that signs in through the form
  test.use({ storageState: { cookies: [], origins: [] } });

  test('login form signs the demo user in and the navbar reflects it', async ({ page }) => {
    const email = process.env.SEED_DEMO_EMAIL;
    const password = process.env.SEED_DEMO_PASSWORD;
    test.skip(!email || !password, 'SEED_DEMO_EMAIL / SEED_DEMO_PASSWORD not set');
    await page.goto('/login?next=/favorites');
    await page.getByTestId('login-email').fill(email!);
    await page.getByTestId('login-password').fill(password!);
    await page.getByTestId('login-submit').click();
    await expect(page).toHaveURL(/\/favorites$/);
    await expect(page.getByRole('heading', { name: 'Favorites', level: 1 })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Account' }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sign in' })).toHaveCount(0);
    // A new login replaces the user's single stored refresh token, so refresh the shared session file too:
    // later specs then keep a refresh token the server still accepts (matters for runs longer than the 15 min access token).
    await page.context().storageState({ path: DEMO_STATE });
  });
});

test.describe('demo user: account, favourites, cart', () => {
  test.use({ storageState: DEMO_STATE });

  test('account page shows the profile, dietary summary and sign-out', async ({ page }) => {
    await page.goto('/account');
    await expect(page.getByRole('heading', { name: 'My Account', level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Profile Information' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Dietary profile' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign Out' })).toBeVisible(); // not clicked: it would end the shared session
  });

  test('favourites: lists saved recipes with safety badges, save and remove round-trip', async ({ page }) => {
    await page.goto('/favorites');
    await expect(page.getByRole('heading', { name: 'Favorites', level: 1 })).toBeVisible();
    await expect(page.locator('h3').first()).toBeVisible();
    await expect(page.getByTestId('dietary-badges').first()).toBeVisible();
    await expectNoBrokenImages(page);

    // pick a recipe that is NOT yet a favourite, save it, see it, remove it again
    await page.goto('/');
    const recipeId = await page.evaluate(async () => {
      const me = (await (await fetch('/api/auth/me')).json()).data.user.favorites as string[];
      const all = (await (await fetch('/api/recipes?limit=40')).json()).data.recipes as Array<{ _id: string }>;
      return all.find((r) => !me.includes(r._id))?._id as string;
    });
    await page.goto(`/recipes/${recipeId}`);
    const title = await page.getByRole('heading', { level: 1 }).textContent();
    const isFav = async () => ((await apiJson<{ user: { favorites: string[] } }>(page, 'GET', '/api/auth/me')).data.user.favorites.includes(recipeId));
    try {
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await expect.poll(isFav).toBe(true);
      await page.goto('/favorites');
      await expect(page.getByRole('heading', { name: title!.trim(), level: 3 })).toBeVisible();
      await page.getByRole('heading', { name: title!.trim(), level: 3 }).locator('xpath=ancestor::*[.//button[@aria-label="Remove from favorites"]][1]').getByRole('button', { name: 'Remove from favorites' }).click();
      await expect.poll(isFav).toBe(false);
    } finally {
      if (await isFav()) await apiJson(page, 'POST', `/api/auth/favorites/${recipeId}`);
    }
  });

  test('cart: add from the store, change quantity, remove, empty state', async ({ page }) => {
    await page.goto('/shopping');
    await expect(page.getByRole('heading', { name: 'Shopping', level: 1 })).toBeVisible();
    const firstName = (await page.locator('h3').first().textContent())!.trim();
    await page.getByRole('button', { name: 'Add', exact: true }).first().click();
    await expect(page.getByRole('link', { name: 'Shopping Cart' })).toContainText('1');

    await page.goto('/cart');
    await expect(page.getByRole('heading', { name: 'Shopping Cart', level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: firstName, level: 3 })).toBeVisible();
    await expect(page.getByText('Order Summary')).toBeVisible();
    await addQtyAndRemove(page, firstName);
    await expect(page.getByText('Your cart is empty')).toBeVisible();
    await page.getByRole('link', { name: /Start Shopping/ }).click();
    await expect(page).toHaveURL(/\/shopping$/);
  });
});

async function addQtyAndRemove(page: Page, name: string) {
  await page.getByRole('button', { name: `Increase ${name}` }).click();
  await expect(page.getByRole('link', { name: 'Shopping Cart' })).toContainText('2');
  await page.getByRole('button', { name: `Decrease ${name}` }).click();
  await expect(page.getByRole('link', { name: 'Shopping Cart' })).toContainText('1');
  await page.getByRole('button', { name: 'Remove item' }).click();
}
