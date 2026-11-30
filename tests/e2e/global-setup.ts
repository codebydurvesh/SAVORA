import { chromium, type FullConfig } from '@playwright/test';
import { loadEnvConfig } from '@next/env';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

export const AUTH_DIR = join(__dirname, '.auth');
export const DEMO_STATE = join(AUTH_DIR, 'demo.json');
export const ADMIN_STATE = join(AUTH_DIR, 'admin.json');

/**
 * Logs in ONCE per role through the real login form and saves the cookies, so no spec ever hits the login
 * rate limiter / lockout. Credentials come from .env.local (SEED_DEMO_* / SEED_ADMIN_*) and are never printed.
 */
async function loginAs(baseURL: string, role: 'demo' | 'admin', file: string) {
  const prefix = role === 'demo' ? 'SEED_DEMO' : 'SEED_ADMIN';
  const email = process.env[`${prefix}_EMAIL`];
  const password = process.env[`${prefix}_PASSWORD`];
  if (!email || !password) throw new Error(`${prefix}_EMAIL / ${prefix}_PASSWORD missing in .env.local`);

  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ baseURL });
    const page = await context.newPage();
    await page.goto('/login');
    await page.getByTestId('login-email').fill(email);
    await page.getByTestId('login-password').fill(password);
    await page.getByTestId('login-submit').click();
    // exactly one attempt: a wrong password must not be retried (lockout)
    await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30_000 }).catch(async () => {
      const msg = (await page.locator('[data-testid="auth-error"]').first().textContent().catch(() => null)) ?? 'no error message';
      throw new Error(`Global setup: ${role} login did not leave /login (${msg.trim().slice(0, 160)})`);
    });
    await context.storageState({ path: file });
  } finally {
    await browser.close();
  }
}

export default async function globalSetup(config: FullConfig) {
  loadEnvConfig(process.cwd());
  mkdirSync(AUTH_DIR, { recursive: true });
  const baseURL = config.projects[0]?.use.baseURL ?? 'http://localhost:3000';
  await loginAs(baseURL, 'demo', DEMO_STATE);
  await loginAs(baseURL, 'admin', ADMIN_STATE);
}
