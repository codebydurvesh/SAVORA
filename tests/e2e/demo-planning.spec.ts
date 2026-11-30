import { DEMO_STATE, expect, expectNoBrokenImages, listIds, removeNew, test } from './fixtures';

/** Signed-in demo user: meal planner, shopping list and cook mode. Rule-based paths only (no Groq). */
test.use({ storageState: DEMO_STATE });

test.describe('demo user: meal planner', () => {
  test('generate a week with the optimiser, then export it to the shopping list (cleans up)', async ({ page }) => {
    await page.goto('/meal-planner');
    await expect(page.getByRole('heading', { name: 'Meal Planner', level: 1 })).toBeVisible();
    await expect(page.getByTestId('week-grid')).toBeVisible();
    const plansBefore = await listIds(page, '/api/meal-plans');
    const listsBefore = await listIds(page, '/api/shopping-lists');
    try {
      // the optimiser (not the AI themed mode) is the default and the only one the default run may use
      await page.getByRole('radio', { name: /Optimiser/ }).click();
      await expect(page.getByRole('radio', { name: /Optimiser/ })).toHaveAttribute('aria-checked', 'true');
      await page.getByTestId('generate-btn').click();
      await expect(page.getByText('Your plan is ready')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('budget-gauge')).toBeVisible();
      await expect(page.locator('[data-testid^="cell-"]').first()).toBeVisible();
      expect(await page.locator('[data-testid^="cell-"]').count()).toBeGreaterThanOrEqual(7);

      await page.getByTestId('export-btn').click();
      await expect(page).toHaveURL(/\/shopping-list\?list=/, { timeout: 20_000 });
      await expect(page.getByRole('heading', { name: 'Shopping List', level: 1 })).toBeVisible();
      await expect(page.getByRole('checkbox').first()).toBeVisible();
    } finally {
      await removeNew(page, '/api/meal-plans', plansBefore);
      await removeNew(page, '/api/shopping-lists', listsBefore);
    }
  });

  test('planner: seeded plan shows the grid, budget gauge, meal links and the swap dialog', async ({ page }) => {
    await page.goto('/meal-planner');
    await expect(page.getByTestId('week-grid')).toBeVisible();
    await expect(page.getByTestId('budget-gauge')).toContainText('₹');
    await expect(page.getByTestId('plan-toolbar')).toBeVisible();
    const cell = page.locator('[data-testid="cell-0-lunch"]:visible').first(); // the grid renders a desktop and a mobile layout
    await expect(cell).toBeVisible();
    await expect(cell.getByRole('link').first()).toBeVisible();
    await cell.getByRole('button', { name: 'Swap for an alternative' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
    await expectNoBrokenImages(page);
  });
});

test.describe('demo user: shopping list', () => {
  test('check off an item (then restore it) and add store items to the cart', async ({ page }) => {
    await page.goto('/shopping-list');
    await expect(page.getByRole('heading', { name: 'Shopping List', level: 1 })).toBeVisible();
    const open = page.getByRole('checkbox', { name: /^Check off / }).first();
    await expect(open).toBeVisible();
    const label = (await open.getAttribute('aria-label'))!;
    const item = label.replace(/^Check off /, '');
    try {
      await open.click();
      await expect(page.getByRole('checkbox', { name: `Un-check ${item}` })).toBeVisible();
    } finally {
      const checked = page.getByRole('checkbox', { name: `Un-check ${item}` });
      if (await checked.count()) await checked.click();
      await expect(page.getByRole('checkbox', { name: `Check off ${item}` })).toBeVisible();
    }

    // the "Buy in the store" card puts matching SAVORA store items in the cart
    const addToCart = page.getByRole('button', { name: /^Add \d+ to cart/ });
    await expect(addToCart).toBeVisible();
    await addToCart.click();
    await expect(page.getByText(/in your cart/)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Shopping Cart' })).toContainText(/\d/);
    await page.goto('/cart');
    await expect(page.getByRole('heading', { name: 'Shopping Cart', level: 1 })).toBeVisible();
  });

  test('list shows aisles, summary, the staples nudge and the "did you forget" card', async ({ page }) => {
    await page.goto('/shopping-list');
    await expect(page.getByRole('heading', { name: 'Produce', level: 3 })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Buy in the store' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Did you forget?' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Check what I may be missing' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Export' })).toBeVisible();
  });
});

test.describe('demo user: cook mode', () => {
  test('prep, step navigation and a step timer', async ({ page }) => {
    await page.goto('/');
    const id = await page.evaluate(async () => (await (await fetch('/api/recipes?search=Khaman&limit=1')).json()).data.recipes[0]._id as string);
    await page.goto(`/cook/${id}`);
    await expect(page.getByTestId('cook-mode').last()).toBeVisible(); // .last(): Next streaming briefly keeps a hidden copy of the page
    await expect(page.getByRole('heading', { name: 'Mise en place' })).toBeVisible();
    await expect(page.getByTestId('cook-warnings')).toBeVisible(); // demo is lactose intolerant: yogurt warning
    await page.getByRole('button', { name: 'Start cooking' }).click();

    const step = page.getByTestId('step-text');
    await expect(step).toBeVisible();
    const first = (await step.textContent())!;
    await page.getByRole('button', { name: 'Next step' }).click();
    await expect(step).not.toHaveText(first);
    const second = (await step.textContent())!;
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(step).toHaveText(first);
    await page.getByRole('button', { name: 'Go to step 2' }).click();
    await expect(step).toHaveText(second);

    // "steam ... for 15 minutes": the step offers a timer; starting it shows a ticking chip
    await page.getByRole('button', { name: /^(Start|Set) .*timer|^\d+ ?min|Add timer/i }).first().click();
    await expect(page.getByTestId('timer-chip').first()).toBeVisible();
  });
});
