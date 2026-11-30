import type { Page } from '@playwright/test';
import { DEMO_STATE, expect, expectNoBrokenImages, listIds, removeNew, test } from './fixtures';

/** Signed-in demo user: discovery, the recipe-detail Smart tools slots and substitutions. Rule-based paths only. */
test.use({ storageState: DEMO_STATE });

async function firstRecipeId(page: Page): Promise<string> {
  await page.goto('/');
  return page.evaluate(async () => (await (await fetch('/api/recipes?limit=1')).json()).data.recipes[0]._id as string);
}

test.describe('demo user: discover and recipe detail', () => {
  test('discover "For you" shows personalised cards with reasons', async ({ page }) => {
    await page.goto('/discover');
    await expect(page.getByRole('heading', { name: 'Discover', level: 1 })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'For you' })).toHaveAttribute('aria-selected', 'true');
    const cards = page.locator('a[href^="/recipes/"]:has(h3)');
    await expect(cards.first()).toBeVisible();
    expect(await cards.count()).toBeGreaterThanOrEqual(6);
    await expect(page.getByText('Smart rules').first()).toBeVisible(); // honest engine badge: no AI call was made
    // each card explains itself
    await page.getByRole('button', { name: 'Why this?' }).first().click();
    await expect(page.getByText(/taste|because|matches|pantry|cooks|trending/i).first()).toBeVisible();
    // the other tabs render without errors
    await page.getByRole('tab', { name: 'Trending' }).click();
    await expect(cards.first()).toBeVisible();
    await page.getByRole('tab', { name: 'Explore' }).click();
    await expect(page.getByRole('tab', { name: 'Explore' })).toHaveAttribute('aria-selected', 'true');
    await expectNoBrokenImages(page);
  });

  test('recipe detail: allergen panel, nutrition label, substitutions popover, pantry match', async ({ page }) => {
    const id = await firstRecipeId(page);
    await page.goto(`/recipes/${id}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(page.getByRole('heading', { name: 'Smart tools' })).toBeVisible();

    // allergen panel
    await expect(page.getByRole('heading', { name: 'Dietary safety', level: 3 })).toBeVisible();
    await expect(page.getByText('Allergens in this recipe')).toBeVisible();
    await expect(page.getByText('Gluten').first()).toBeVisible();

    // nutrition label
    await expect(page.getByRole('heading', { name: 'Nutrition', level: 3 })).toBeVisible();
    await page.getByRole('button', { name: /Show full Nutrition Facts/ }).click();
    await expect(page.getByText('Nutrition Facts').first()).toBeVisible();

    // pantry match
    await expect(page.getByRole('heading', { name: 'Pantry check', level: 3 })).toBeVisible();
    await expect(page.getByText(/You have \d+\/\d+ ingredients/)).toBeVisible();

    // more like this
    await expect(page.getByRole('heading', { name: 'More like this', level: 3 })).toBeVisible();

    // substitutions popover (rule based)
    const swap = page.getByRole('button', { name: /Substitutes for/ }).first();
    await swap.scrollIntoViewIfNeeded();
    await swap.click();
    const dialog = page.getByRole('dialog', { name: /Substitutes for/ });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toBeHidden();
    await expectNoBrokenImages(page);
  });

  test('recipe detail: add to meal plan and add to shopping list (cleans up after itself)', async ({ page }) => {
    const id = await firstRecipeId(page);
    const plansBefore = await listIds(page, '/api/meal-plans');
    const listsBefore = await listIds(page, '/api/shopping-lists');
    try {
      await page.goto(`/recipes/${id}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));

      // add to plan: a brand-new plan (last option) so the seeded plans stay untouched
      const slot = page.getByTestId('meal-planner-slot');
      await expect(slot).toBeVisible();
      const planSelect = slot.getByLabel('Plan');
      await planSelect.selectOption({ index: (await planSelect.locator('option').count()) - 1 });
      await slot.getByRole('button', { name: /^(Create plan and add|Add to plan|Add anyway)$/ }).click();
      await expect(page.getByText('Added to your meal plan')).toBeVisible();

      // add ingredients to a brand-new shopping list (first option)
      const addTo = page.getByLabel('Add to', { exact: true });
      await addTo.selectOption({ index: 0 });
      await page.getByRole('button', { name: 'Add ingredients' }).click();
      await expect(page.getByText(/Added \d+ item|Added to|items? added|ingredients? added/i).first()).toBeVisible();
    } finally {
      await removeNew(page, '/api/meal-plans', plansBefore);
      await removeNew(page, '/api/shopping-lists', listsBefore);
    }
  });

  test('recipe detail: like toggles and is restored', async ({ page }) => {
    const id = await firstRecipeId(page);
    await page.goto(`/recipes/${id}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const like = page.getByRole('button', { name: /^\d+$/ }).first();
    const count = async () => Number((await like.textContent())!.trim());
    const start = await count();
    await like.click();
    await expect.poll(count).not.toBe(start);
    await like.click(); // second click undoes the first: the seeded like count is restored
    await expect.poll(count).toBe(start);
  });

  test('create recipe: the form explains each missing field before anything is uploaded', async ({ page }) => {
    await page.goto('/recipes/create');
    await expect(page.getByRole('heading', { name: 'Create Recipe', level: 1 })).toBeVisible();
    const submit = page.getByRole('button', { name: 'Create Recipe' });
    await submit.click();
    await expect(page.getByText('Please enter a recipe title')).toBeVisible();
    await page.getByLabel('Recipe Title').fill('E2E validation only');
    await submit.click();
    await expect(page.getByText('Please enter a description')).toBeVisible();
    await page.getByLabel('Description').fill('Never submitted: the image is missing.');
    await submit.click();
    // the image is mandatory and checked client-side, so nothing reaches Cloudinary or the database
    await expect(page.getByText('Please upload a recipe image')).toBeVisible();
    await expect(page).toHaveURL(/\/recipes\/create/);
  });

  test('substitutions: "Transform a recipe" tab applies a goal and shows the result', async ({ page }) => {
    await page.goto('/substitutions');
    await page.getByRole('tab', { name: 'Transform a recipe' }).click();
    await page.getByPlaceholder(/Search recipes/).fill('Khaman');
    await page.getByRole('button', { name: /^Khaman Dhokla/ }).click();
    await page.getByRole('button', { name: 'Dairy-free' }).click();
    await expect(page.getByRole('button', { name: 'Save as new recipe' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Copy ingredients' })).toBeVisible();
  });
});
