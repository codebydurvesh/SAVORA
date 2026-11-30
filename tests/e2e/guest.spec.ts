import { expect, expectNoBrokenImages, test } from './fixtures';

/** Logged-out visitor: public pages, validation messages and the login gate. No AI, no stored state. */

const PROTECTED = ['/account', '/favorites', '/pantry', '/shopping-list', '/dietary', '/meal-planner', '/recipes/create', '/security'];

test.describe('guest', () => {
  test('home page renders with navigation and recipe images', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sign in' }).first()).toBeVisible();
    await expectNoBrokenImages(page);
  });

  test('recipes list: search and filter narrow the results', async ({ page }) => {
    await page.goto('/recipes');
    const cards = page.locator('a[href^="/recipes/"]:has(h3)');
    await expect(cards.first()).toBeVisible();
    const total = await cards.count();
    expect(total).toBeGreaterThan(3);

    // search
    await page.getByLabel('Search recipes').fill('dhokla');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page.getByRole('heading', { name: /Khaman Dhokla/ }).first()).toBeVisible();
    await expect.poll(async () => cards.count()).toBeLessThan(total);

    // a nonsense search shows an honest empty state rather than a blank page
    await page.getByLabel('Search recipes').fill('zzzqqqxxx');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page.getByText(/no recipes/i).first()).toBeVisible();

    // filter by diet, then clear everything
    await page.getByLabel('Search recipes').fill('');
    await page.getByLabel('Diet type').selectOption({ index: 1 });
    await expect(page.getByText('Active filters:')).toBeVisible();
    await expectNoBrokenImages(page);
  });

  test('recipe detail: every Smart tools slot renders and guests get login prompts', async ({ page, request }) => {
    const list = await request.get('/api/recipes?limit=1');
    const id = (await list.json()).data.recipes[0]._id as string;
    await page.goto(`/recipes/${id}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    // the Smart tools slots mount lazily: scroll down so they wake up
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(page.getByRole('heading', { name: 'Smart tools' })).toBeVisible();
    for (const name of ['Dietary safety', 'Nutrition', 'Cook mode and assistant', 'Add to meal plan', 'Shopping list', 'More like this']) {
      await expect(page.getByRole('heading', { name, level: 3 }), `slot "${name}"`).toBeVisible();
    }
    await expect(page.getByRole('button', { name: /Substitutions and transformations/ })).toBeVisible();
    await expect(page.getByTestId('cook-mode-card').getByRole('link', { name: 'Start Cook Mode' })).toBeVisible();
    await expect(page.getByTestId('meal-planner-slot').getByRole('link', { name: 'Log in' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Substitutes for/ }).first()).toBeVisible();
    await expectNoBrokenImages(page);
  });

  test('discover: trending tab lists recipes and "For you" invites guests to log in', async ({ page }) => {
    await page.goto('/discover');
    await expect(page.getByRole('heading', { name: 'Discover', level: 1 })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Log in' }).first()).toBeVisible();
    await page.getByRole('tab', { name: 'Trending' }).click();
    await expect(page.locator('a[href^="/recipes/"]:has(h3)').first()).toBeVisible();
    // personal tabs explain why they need an account instead of failing
    await page.getByRole('tab', { name: 'Cook from my pantry' }).click();
    await expect(page.getByRole('link', { name: /log in|sign in/i }).first()).toBeVisible();
    await expectNoBrokenImages(page);
  });

  test('substitutions: rule-based search returns ranked substitutes', async ({ page }) => {
    await page.goto('/substitutions');
    await expect(page.getByRole('heading', { name: 'Ingredient Substitution' })).toBeVisible();
    await page.getByRole('combobox', { name: /Ingredient/ }).fill('butter');
    await page.getByRole('button', { name: 'Find substitutes' }).click();
    await expect(page.getByText(/ghee|oil|margarine|coconut|yogurt|applesauce/i).first()).toBeVisible();
    await expect(page.getByText('Smart rules').first()).toBeVisible();
  });

  test('nutrition: analyze pasted ingredients, then use the calculator', async ({ page }) => {
    await page.goto('/nutrition');
    await expect(page.getByRole('heading', { name: 'Nutrition', level: 1 })).toBeVisible();
    await page.getByRole('button', { name: 'Dal tadka' }).click(); // example fills the textarea
    await page.getByRole('button', { name: 'Analyze', exact: true }).click();
    await expect(page.getByText(/kcal|calories/i).first()).toBeVisible();
    await expect(page.getByText(/protein/i).first()).toBeVisible();

    await page.getByRole('tab', { name: 'Calculator' }).click();
    await expect(page.getByRole('heading', { name: 'BMI' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Daily macros' })).toBeVisible();
  });

  test('nutrition: analyze an existing recipe picked from the search', async ({ page }) => {
    await page.goto('/nutrition');
    await page.getByRole('button', { name: 'From a recipe' }).click();
    await page.getByLabel('Search SAVORA recipes').fill('dal');
    const hit = page.getByRole('button', { name: /dal/i }).first();
    await expect(hit).toBeVisible();
    await hit.click();
    await expect(page.getByText(/kcal/i).first()).toBeVisible();
    await expect(page.getByText(/Nutri-?Score/i).first()).toBeVisible();
  });

  test('an unknown or malformed recipe id shows a friendly "not found" page', async ({ page }) => {
    for (const id of ['000000000000000000000000', 'not-an-id']) {
      await page.goto(`/recipes/${id}`);
      await expect(page.getByRole('heading', { name: 'Recipe not found', level: 1 })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Back to recipes' })).toBeVisible();
    }
  });

  test('login form: native validation blocks an empty submit, bad credentials show an error', async ({ page }) => {
    await page.goto('/login');
    await page.getByTestId('login-submit').click();
    await expect(page).toHaveURL(/\/login/);
    expect(await page.getByTestId('login-email').evaluate((el: HTMLInputElement) => el.validity.valueMissing)).toBe(true);

    await page.getByTestId('login-email').fill('e2e-nobody@example.invalid');
    await page.getByTestId('login-password').fill('NotARealPassword!1');
    await page.getByTestId('login-submit').click();
    await expect(page.getByTestId('auth-error')).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test('signup form: mismatched and weak passwords are rejected with a clear message', async ({ page }) => {
    await page.goto('/signup');
    await page.getByTestId('signup-name').fill('E2E Tester');
    await page.getByTestId('signup-email').fill('e2e-validation@example.invalid');
    await page.getByTestId('signup-password').fill('Str0ng!Passw0rd#2026');
    await page.getByTestId('signup-confirm-password').fill('Different!Passw0rd#1');
    await page.getByTestId('signup-submit').click();
    await expect(page.getByTestId('auth-error')).toContainText(/do not match/i);

    await page.getByTestId('signup-password').fill('password');
    await page.getByTestId('signup-confirm-password').fill('password');
    await page.getByTestId('signup-submit').click();
    await expect(page.getByTestId('auth-error')).toBeVisible();
    await expect(page.getByTestId('auth-error')).not.toContainText(/do not match/i);
    await expect(page).toHaveURL(/\/signup/);
  });

  for (const path of PROTECTED) {
    test(`protected page ${path} redirects to login with ?next=`, async ({ page }) => {
      await page.goto(path);
      await expect(page).toHaveURL(new RegExp(`/login\\?next=${encodeURIComponent(path).replace(/%/g, '%')}`));
      await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    });
  }

  test('assistant: guests get a login prompt, the glossary and starter questions (no AI call)', async ({ page }) => {
    await page.goto('/recipes');
    await page.getByTestId('global-assistant-button').click();
    const panel = page.getByTestId('global-assistant-panel');
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId('assistant-login-prompt')).toBeVisible();
    await expect(panel.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', /\/login\?next=/);
    await panel.getByRole('button', { name: 'Simmer' }).click();
    await expect(panel.getByText(/simmer/i).nth(1)).toBeVisible();
    await page.getByRole('button', { name: 'Close the assistant' }).click();
    await expect(panel).toBeHidden();

    await page.goto('/assistant');
    await expect(page.getByRole('heading', { name: 'Cooking Assistant', level: 1 })).toBeVisible();
    await expect(page.getByTestId('assistant-login-prompt')).toBeVisible();
  });

  test('unknown route shows the 404 page with a way home', async ({ page }) => {
    const res = await page.goto('/this-page-does-not-exist');
    expect(res?.status()).toBe(404);
    await expect(page.getByText('404').first()).toBeVisible();
    await expect(page.getByRole('link', { name: /home|back|recipes/i }).first()).toBeVisible();
  });
});
