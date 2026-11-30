import type { Page } from '@playwright/test';
import { DEMO_STATE, expect, test } from './fixtures';

/** 375 px wide phone (the "mobile" Playwright project): no horizontal scroll anywhere and a working nav drawer. */

async function expectNoHorizontalScroll(page: Page, where: string) {
  await page.waitForLoadState('load');
  // let lazy sections mount, then measure the whole page
  await page.evaluate(async () => {
    for (let y = 0; y < document.body.scrollHeight; y += 500) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 80));
    }
    window.scrollTo(0, 0);
  });
  const over = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    offenders: Array.from(document.querySelectorAll('body *'))
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.right > document.documentElement.clientWidth + 1 && getComputedStyle(el).position !== 'fixed';
      })
      .slice(0, 5)
      .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)}`),
  }));
  expect(over.overflow, `${where} scrolls horizontally by ${over.overflow}px (e.g. ${over.offenders.join(' | ')})`).toBeLessThanOrEqual(1);
}

test.describe('mobile (375px) public pages', () => {
  for (const path of ['/', '/recipes', '/discover', '/substitutions', '/nutrition', '/nutrition?tab=calculator', '/login', '/signup', '/cart', '/shopping', '/assistant']) {
    test(`no horizontal scroll on ${path}`, async ({ page }) => {
      await page.goto(path);
      await expect(page.locator('h1, h2').first()).toBeVisible();
      await expectNoHorizontalScroll(page, path);
    });
  }

  test('no horizontal scroll on a recipe detail with every Smart tools slot', async ({ page }) => {
    await page.goto('/');
    const id = await page.evaluate(async () => (await (await fetch('/api/recipes?limit=1')).json()).data.recipes[0]._id as string);
    await page.goto(`/recipes/${id}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectNoHorizontalScroll(page, 'recipe detail');
  });

  test('the nav drawer opens, lists every section, navigates and closes', async ({ page }) => {
    await page.goto('/');
    const open = page.getByRole('button', { name: 'Open menu' });
    await expect(open).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Recipes' })).toBeHidden(); // desktop menu is hidden
    await open.click();
    const drawer = page.getByRole('complementary', { name: 'Site menu' });
    await expect(drawer).toBeVisible();
    for (const label of ['Browse', 'Discover (AI)', 'Meal Planner', 'Shopping List', 'Pantry', 'Nutrition', 'Substitutions', 'Dietary Profile', 'Cooking Assistant', 'Store', 'Cart']) {
      await expect(drawer.getByRole('link', { name: label, exact: true }), label).toBeVisible();
    }
    await drawer.getByRole('link', { name: 'Substitutions', exact: true }).click();
    await expect(page).toHaveURL(/\/substitutions$/);
    await expect(page.getByRole('complementary', { name: 'Site menu' })).toBeHidden(); // closes on navigation
    await page.getByRole('button', { name: 'Open menu' }).click();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('complementary', { name: 'Site menu' })).toBeHidden();
  });
});

test.describe('mobile (375px) signed-in pages', () => {
  test.use({ storageState: DEMO_STATE });

  for (const path of ['/account', '/favorites', '/pantry', '/meal-planner', '/shopping-list', '/dietary', '/nutrition?tab=log', '/discover']) {
    test(`no horizontal scroll on ${path}`, async ({ page }) => {
      await page.goto(path);
      await expect(page.locator('h1').first()).toBeVisible();
      await expectNoHorizontalScroll(page, path);
    });
  }

  test('signed-in drawer shows Favorites and the account link', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Open menu' }).click();
    const drawer = page.getByRole('complementary', { name: 'Site menu' });
    await expect(drawer.getByRole('link', { name: 'Favorites' })).toBeVisible();
    await expect(drawer.getByRole('link', { name: /^Account/ })).toBeVisible();
  });

  test('cook mode fits a phone: stepper controls visible without sideways scroll', async ({ page }) => {
    await page.goto('/');
    const id = await page.evaluate(async () => (await (await fetch('/api/recipes?limit=1')).json()).data.recipes[0]._id as string);
    await page.goto(`/cook/${id}`);
    await page.getByRole('button', { name: 'Start cooking' }).click();
    await expect(page.getByTestId('step-text')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Next step' })).toBeVisible();
    await expectNoHorizontalScroll(page, 'cook mode');
  });
});
