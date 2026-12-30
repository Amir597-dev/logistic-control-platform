import { expect, test } from '@playwright/test';

import {
  expectAccessible,
  expectNoHorizontalOverflow,
  settled,
  signIn,
} from './support/fixtures.js';
import { type Role, seedData } from './support/seed-data.js';

/**
 * Spec 8.5 and 11: WCAG 2.2 AA on every primary route (axe), keyboard
 * operation of the shell, and (on the 360 px mobile project) no page wider
 * than the screen. Routes are opened by the role that uses them.
 */
function routes(): Record<Role, string[]> {
  const seed = seedData();
  return {
    operations: [
      '/',
      '/orders',
      '/orders/new',
      `/orders/${seed.bulkOrder.id}`,
      '/operations',
      '/operations/new',
      '/operations/quick',
      '/waybills',
      '/waybills/new',
      '/master-data/customers',
      '/reports/order-dashboard',
      '/reports/financial/operation-expenses',
    ],
    finance: [
      '/',
      '/finance',
      '/finance/ledger',
      '/finance/deposits/new',
      '/finance/expenses/new',
      '/finance/invoices',
      '/finance/invoices/new',
      `/reports/financial/customer-transactions?customerId=${seed.customer.id}`,
      '/reports/financial/expenses-by-order',
      '/reports/generated',
    ],
    admin: [
      '/',
      '/admin/users',
      '/admin/user-roles',
      '/admin/departments',
      '/admin/company',
      '/admin/exchange-rates',
      '/admin/audit',
      '/master-data/employees',
      '/master-data/agents',
      '/master-data/expense-types',
      '/change-password',
    ],
  };
}

for (const role of ['operations', 'finance', 'admin'] as const) {
  test(`${role} pages meet WCAG 2.2 AA and fit the screen @mobile`, async ({ page }, info) => {
    const urls = routes()[role];
    // One test walks every page of the role: allow time per page, since a
    // remote staging server can take several seconds for each one.
    test.setTimeout(30_000 + urls.length * 20_000);
    await signIn(page, role);
    for (const url of urls) {
      await page.goto(url);
      await settled(page);
      await expectAccessible(page, url);
      if (info.project.name === 'mobile') await expectNoHorizontalOverflow(page, url);
    }
  });
}

test('the shell can be used with the keyboard alone', async ({ page, browserName }) => {
  await signIn(page, 'operations');
  await page.keyboard.press('Tab');
  const first = await page.evaluate(() => document.activeElement?.textContent.trim() ?? '');
  expect(first.length).toBeGreaterThan(0);
  // The account menu opens with Enter, focuses its first item and closes with Escape.
  const menuButton = page.getByRole('button', { name: /Open account menu/ });
  await menuButton.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: 'Sign out' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menuButton).toBeFocused();
  // The main navigation is reachable with Tab and shows a visible focus ring.
  const navigation = page.getByRole('navigation', { name: 'Main' }).first();
  expect(await navigation.getByRole('link').count()).toBeGreaterThan(2);
  if (browserName === 'webkit') {
    // WebKit skips links on Tab unless the user turns on "Press Tab to highlight
    // each item"; focus the first link directly after keyboard use instead.
    await navigation.getByRole('link').first().focus();
  } else {
    let reached = false;
    for (let step = 0; step < 30 && !reached; step += 1) {
      await page.keyboard.press('Tab');
      reached = await navigation.evaluate((element) => element.contains(document.activeElement));
    }
    expect(reached).toBe(true);
  }
  const ring = await page.evaluate(() => {
    const style = getComputedStyle(document.activeElement as Element);
    return { shadow: style.boxShadow, outline: style.outlineStyle };
  });
  expect(ring.shadow !== 'none' || ring.outline !== 'none').toBe(true);
});
