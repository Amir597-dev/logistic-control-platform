import { expect, test } from '@playwright/test';

import { signIn } from './support/fixtures.js';

/**
 * Spec 12.3 scenario 1: each user sees only the modules their department was
 * granted, and a page outside them shows an access message, never data.
 */
test.describe('department permissions in the browser', () => {
  test('Operations sees orders, operations and waybills but not the ledger or administration', async ({
    page,
  }) => {
    await signIn(page, 'operations');
    const navigation = page.getByRole('navigation', { name: 'Main' }).first();
    for (const section of ['Orders', 'Operations', 'Waybills', 'Reports']) {
      await expect(navigation.getByRole('link', { name: section })).toBeVisible();
    }
    // Finance and Admin stay visible for the rate tabs this desk may read
    // (exchange-rates.view, charge-rates.view); everything else there is refused.
    for (const url of [
      '/finance/ledger',
      '/finance/invoices',
      '/finance/deposits/new',
      '/admin/users',
      '/admin/user-roles',
      '/admin/audit',
    ]) {
      await page.goto(url);
      await expect(page.getByRole('heading', { name: 'No access' })).toBeVisible();
    }
  });

  test('Finance sees finance but cannot create orders or waybills', async ({ page }) => {
    await signIn(page, 'finance');
    const navigation = page.getByRole('navigation', { name: 'Main' }).first();
    await expect(navigation.getByRole('link', { name: 'Finance' })).toBeVisible();
    for (const url of ['/orders/new', '/waybills/new', '/operations/new']) {
      await page.goto(url);
      await expect(page.getByRole('heading', { name: 'No access' })).toBeVisible();
    }
  });
});
