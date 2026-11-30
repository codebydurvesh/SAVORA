import { DEMO_STATE, apiJson, expect, expectNoBrokenImages, listIds, removeNew, test } from './fixtures';

/** Signed-in demo user: pantry, nutrition log and the dietary profile wizard. Rule-based paths only (no Groq). */
test.use({ storageState: DEMO_STATE });

test.describe('demo user: pantry', () => {
  test('pantry page lists items grouped by expiry with actions', async ({ page }) => {
    await page.goto('/pantry');
    await expect(page.getByRole('heading', { name: 'Pantry', level: 1 })).toBeVisible();
    await expect(page.getByRole('tab', { name: /^All \d+/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Used it' }).first()).toBeVisible();
    await page.getByRole('tab', { name: /^Fridge/ }).click();
    await expect(page.getByRole('tab', { name: /^Fridge/ })).toHaveAttribute('aria-selected', 'true');
    await expectNoBrokenImages(page);
  });

  test('quick add reads a typed list with Smart rules and adds the items (cleans up)', async ({ page }) => {
    await page.goto('/pantry');
    await expect(page.getByRole('heading', { name: 'Pantry', level: 1 })).toBeVisible();
    const before = await listIds(page, '/api/pantry');
    try {
      await page.getByLabel('What did you buy?').fill('2 kg rice, 6 eggs');
      // keep the default run deterministic: rules only
      await page.getByLabel('Let AI help with messy text').uncheck();
      await page.getByRole('button', { name: 'Read my list' }).click();
      await expect(page.getByRole('heading', { name: 'Check and confirm' })).toBeVisible();
      await expect(page.getByText('Smart rules')).toBeVisible();
      await expect(page.getByLabel('Item name')).toHaveCount(2);
      await page.getByRole('button', { name: /^Add 2 items$/ }).click();
      await expect(page.getByText('Added 2 items to your pantry')).toBeVisible();
    } finally {
      await removeNew(page, '/api/pantry', before);
    }
  });

  test('"Use It Up" suggests recipes from what is expiring', async ({ page }) => {
    await page.goto('/pantry');
    await page.getByRole('tab', { name: 'Use It Up' }).click();
    await expect(page.getByRole('link', { name: 'View recipe' }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Add \d+ missing to list/ }).first()).toBeVisible();
    await expectNoBrokenImages(page);
  });
});

test.describe('demo user: nutrition', () => {
  test('food log: add a custom entry, see it counted, remove it', async ({ page }) => {
    await page.goto('/nutrition?tab=log');
    await expect(page.getByRole('heading', { name: 'Nutrition', level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add food' })).toBeVisible();
    const name = `E2E test snack ${Date.now()}`;
    try {
      await page.getByRole('button', { name: 'Add food' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('tab', { name: 'Custom entry' }).click();
      await dialog.getByLabel('Name').fill(name);
      await dialog.getByLabel('Calories (kcal)').fill('123');
      await dialog.getByRole('button', { name: 'Add', exact: true }).click();
      await expect(page.getByText(name)).toBeVisible();
      await page.getByRole('button', { name: `Remove ${name}` }).click();
      await expect(page.getByText(name)).toHaveCount(0);
    } finally {
      // best effort: if a step above failed, never leave the test entry behind
      const today = new Date().toLocaleDateString('en-CA');
      const day = await apiJson<{ entries: Array<{ _id: string; name: string }> }>(page, 'GET', `/api/nutrition/log?date=${today}`);
      for (const e of day.data?.entries ?? []) if (e.name === name) await apiJson(page, 'DELETE', `/api/nutrition/log/${e._id}`);
    }
  });

  test('food log: days, coach card and trend render', async ({ page }) => {
    await page.goto('/nutrition?tab=log');
    await expect(page.getByRole('heading', { name: 'Breakfast', level: 3 })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Nutrition coach' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Trend' })).toBeVisible();
    await page.getByRole('button', { name: '30 days' }).click();
    await page.getByRole('button', { name: 'Previous day' }).click();
    await expect(page.getByRole('heading', { name: 'Lunch', level: 3 })).toBeVisible();
  });
});

test.describe('demo user: dietary profile', () => {
  test('wizard: change diet, save, restore (profile is put back afterwards)', async ({ page }) => {
    await page.goto('/dietary');
    await expect(page.getByRole('heading', { name: 'Dietary profile', level: 1 })).toBeVisible();
    const original = await apiJson<Record<string, unknown>>(page, 'GET', '/api/dietary/profile');
    try {
      await expect(page.getByRole('heading', { name: 'What is your diet?' })).toBeVisible();
      // step navigation
      for (const step of [/Allergens/, /Intolerances/, /Cuisine/, /Goals/, /Review/]) {
        await page.getByRole('button', { name: step }).first().click();
      }
      await expect(page.getByRole('heading', { name: 'Review your profile' })).toBeVisible();
      await page.getByRole('button', { name: /^(1 )?Diet$/ }).click();
      await page.getByRole('group', { name: 'Diet' }).getByRole('button', { name: /^Vegan/ }).click();
      await page.getByRole('button', { name: /Review$/ }).click();
      await page.getByRole('button', { name: 'Save profile' }).first().click();
      await expect(page.getByText('Profile saved')).toBeVisible();
      // the badges elsewhere now follow the new profile
      await page.getByRole('tab', { name: 'Safe for me' }).click();
      await expect(page.getByRole('tab', { name: 'Safe for me' })).toHaveAttribute('aria-selected', 'true');
    } finally {
      if (original.data && original.status === 200) await apiJson(page, 'PUT', '/api/dietary/profile', original.data);
    }
    await page.getByRole('tab', { name: 'Allergen guide' }).click();
    await expect(page.getByRole('heading', { name: 'The 14 major allergens and where they hide' })).toBeVisible();
  });
});
