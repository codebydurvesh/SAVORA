import { ADMIN_STATE, DEMO_STATE, expect, test } from './fixtures';

/** Admin: the Security Center loads and shows real events. Non-admins never get in. */

test.describe('admin', () => {
  test.use({ storageState: ADMIN_STATE });

  test('/security dashboard loads with the live feed, filters and events', async ({ page }) => {
    await page.goto('/security');
    await expect(page.getByTestId('security-dashboard')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Security Center', level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Live attack feed' })).toBeVisible();
    // the DB always holds events (every login is audited), so the feed is never empty
    await expect(page.getByTestId('feed-row').first()).toBeVisible();
    expect(await page.getByTestId('feed-row').count()).toBeGreaterThan(0);
    await expect(page.getByLabel('Filter by type')).toBeVisible();
    await expect(page.getByLabel('Time window')).toBeVisible();
    // pausing the feed works and flips the control
    await page.getByRole('button', { name: 'Pause' }).click();
    await expect(page.getByRole('button', { name: /Resume|Play/ })).toBeVisible();
  });

  test('the navbar shows the Security group only to admins', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Security', exact: true })).toBeVisible();
  });
});

test.describe('non-admin', () => {
  test.use({ storageState: DEMO_STATE });

  test('the demo user is bounced away from /security and sees no Security menu', async ({ page }) => {
    await page.goto('/security');
    await expect(page).not.toHaveURL(/\/security/);
    await expect(page.getByRole('button', { name: 'Security', exact: true })).toHaveCount(0);
  });
});
