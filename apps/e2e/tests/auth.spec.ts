import { expect, test } from '@playwright/test';

import { expectAccessible, signIn, signOut } from './support/fixtures.js';
import { seedData } from './support/seed-data.js';

/** Spec 12.3: session expiry and failed authorization produce clear, safe states. */
test.describe('sign-in and session @mobile', () => {
  test('signs in, shows the dashboard and signs out', async ({ page }) => {
    await signIn(page, 'admin');
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('navigation', { name: 'Main' }).first()).toBeVisible();
    await signOut(page);
    // After signing out, protected pages send the user back to the login page.
    await page.goto('/orders');
    await expect(page).toHaveURL(/\/login/);
  });

  test('refuses a wrong password with a generic message, announced to screen readers', async ({
    page,
  }) => {
    await page.goto('/login');
    await page.getByLabel('User Name').fill(seedData().accounts.operations.username);
    await page.getByLabel('Password', { exact: true }).fill('Not the right password 1');
    await page.getByRole('button', { name: 'Sign in' }).click();
    const alert = page.getByRole('alert').filter({ hasText: /\S/ });
    await expect(alert).toContainText(/user name or password/i);
    await expect(page).toHaveURL(/\/login/);
  });

  test('returns to the requested page after signing in', async ({ page }) => {
    await page.goto('/waybills');
    await expect(page).toHaveURL(/\/login/);
    await signIn(page, 'operations', '/waybills');
    await expect(page).toHaveURL(/\/waybills/);
  });

  test('sends the user to the login page when the session ends', async ({ page, context }) => {
    await signIn(page, 'operations');
    await context.clearCookies();
    // A fresh tab: the signed-in tab's own background requests also notice the
    // ended session and move to /login, which can cancel a navigation started
    // at the same moment (net::ERR_ABORTED on slower servers).
    const tab = await context.newPage();
    await tab.goto('/orders');
    await expect(tab).toHaveURL(/\/login/);
  });

  test('login page meets WCAG 2.2 AA', async ({ page }) => {
    await page.goto('/login');
    await expectAccessible(page, '/login');
  });
});
