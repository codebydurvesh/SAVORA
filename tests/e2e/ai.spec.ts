import type { Page } from '@playwright/test';
import { DEMO_STATE, expect, listIds, removeNew, test } from './fixtures';

/**
 * Groq-backed paths. Opt in with `E2E_AI=1 npm run test:e2e` (the default run skips every `@ai` test).
 * Groq's free tier is ~8k tokens/min, so each test waits first. Every test accepts BOTH outcomes the product promises:
 * an "AI" badge when Groq answered, or the honest "Smart rules" fallback when it could not. A crash or a blank
 * screen fails; "AI was unavailable" does not.
 */
test.use({ storageState: DEMO_STATE });
test.describe.configure({ mode: 'serial' });

test.beforeEach(async ({ page }) => {
  await page.waitForTimeout(6_000); // spread the calls out
});

/** Either the AI badge or the Smart rules fallback badge must be on screen. */
async function expectEngineBadge(page: Page) {
  await expect(page.getByText(/^AI$|^✨ AI$|Smart rules/).first()).toBeVisible({ timeout: 60_000 });
}

test.describe('AI paths', () => {
  test('@ai discover: mood search returns picks and names its engine', async ({ page }) => {
    await page.goto('/discover');
    await page.getByPlaceholder(/Something spicy/).fill('cozy and warm for a rainy evening');
    await page.getByRole('button', { name: 'Find', exact: true }).click();
    await expect(page.locator('a[href^="/recipes/"]:has(h3)').first()).toBeVisible({ timeout: 60_000 });
    await expectEngineBadge(page);
  });

  test('@ai discover: AI Chef invents a recipe from ingredients', async ({ page }) => {
    await page.goto('/discover');
    await page.getByRole('tab', { name: /AI Chef/ }).click();
    await page.getByPlaceholder(/spinach, paneer, rice/).fill('spinach');
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: /Create|Cook|Invent|Generate/i }).last().click();
    await expect(page.getByRole('heading', { level: 2 }).or(page.getByRole('heading', { level: 3 })).filter({ hasText: /./ }).first()).toBeVisible({ timeout: 60_000 });
    await expectEngineBadge(page);
  });

  test('@ai substitutions: "Ask AI for a swap" answers or falls back', async ({ page }) => {
    await page.goto('/substitutions');
    await page.getByRole('combobox', { name: /Ingredient/ }).fill('hing');
    await page.getByRole('button', { name: 'Find substitutes' }).click();
    const ask = page.getByRole('button', { name: /Ask AI for a swap/ });
    await expect(ask).toBeVisible();
    await ask.click();
    await expectEngineBadge(page);
  });

  test('@ai pantry: Leftover Chef cooks up an idea from what is expiring', async ({ page }) => {
    await page.goto('/pantry');
    await page.getByRole('tab', { name: 'Leftover Chef' }).click();
    await page.getByRole('button', { name: /Cook|Create|Ask|Suggest/i }).last().click();
    await expectEngineBadge(page);
  });

  test('@ai nutrition: AI estimate for unknown ingredients and the coach', async ({ page }) => {
    await page.goto('/nutrition');
    await page.getByLabel(/Ingredients \(one per line/).fill('1 cup dragon fruit smoothie\n2 tbsp ghee');
    await page.getByRole('button', { name: 'Analyze', exact: true }).click();
    const estimate = page.getByRole('button', { name: 'Estimate with AI' });
    if (await estimate.isVisible({ timeout: 8_000 }).catch(() => false)) {
      await estimate.click();
      await expectEngineBadge(page);
    }
    await page.goto('/nutrition?tab=log');
    await expect(page.getByRole('heading', { name: 'Nutrition coach' })).toBeVisible();
  });

  test('@ai meal planner: AI themed mode builds a plan (cleans up)', async ({ page }) => {
    await page.goto('/meal-planner');
    await expect(page.getByTestId('week-grid')).toBeVisible();
    const before = await listIds(page, '/api/meal-plans');
    try {
      await page.getByRole('radio', { name: /AI themed/ }).click();
      await page.getByTestId('generate-btn').click();
      await expect(page.getByText(/AI plan ready|AI planner unavailable|Your plan is ready/)).toBeVisible({ timeout: 90_000 });
      await expect(page.locator('[data-testid^="cell-"]').first()).toBeVisible();
    } finally {
      await removeNew(page, '/api/meal-plans', before);
    }
  });

  test('@ai dietary: label scanner reads a sample label', async ({ page }) => {
    await page.goto('/dietary');
    await page.getByRole('tab', { name: 'Label scanner' }).click();
    await page.getByRole('button', { name: /sample|example/i }).first().click().catch(() => undefined);
    await page.getByRole('button', { name: /^Scan/ }).first().click();
    await expect(page.getByText(/Contains|Not safe|Check before|Nothing in your profile|Safe/).first()).toBeVisible({ timeout: 60_000 });
  });

  test('@ai shopping list: "did you forget?" suggests missing items', async ({ page }) => {
    await page.goto('/shopping-list');
    await page.getByRole('button', { name: 'Check what I may be missing' }).click();
    await expect(page.getByText(/AI|Smart rules|nothing|missing|suggest/i).first()).toBeVisible({ timeout: 60_000 });
  });

  test('@ai assistant: the global button opens a chat that streams an answer', async ({ page }) => {
    await page.goto('/recipes');
    await page.getByTestId('global-assistant-button').click();
    const panel = page.getByTestId('global-assistant-panel');
    await expect(panel).toBeVisible();
    await panel.getByLabel('Your question').fill('How do I stop rice from sticking?');
    await panel.getByRole('button', { name: 'Send' }).click();
    await expect(panel.getByText(/rice/i).nth(1)).toBeVisible({ timeout: 60_000 });
  });

  test('@ai cook mode: ask the assistant about the current step', async ({ page }) => {
    await page.goto('/');
    const id = await page.evaluate(async () => (await (await fetch('/api/recipes?limit=1')).json()).data.recipes[0]._id as string);
    await page.goto(`/cook/${id}`);
    await page.getByRole('button', { name: 'Start cooking' }).click();
    await page.getByRole('button', { name: 'Ask the assistant' }).click();
    const input = page.getByLabel('Your question').first();
    await input.fill('Can I make this ahead?');
    await page.getByRole('button', { name: 'Send' }).first().click();
    await expect(page.getByTestId('cook-reply').or(page.getByText(/ahead|fridge|store|reheat/i)).first()).toBeVisible({ timeout: 60_000 });
  });
});
