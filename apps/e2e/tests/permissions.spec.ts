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

  // Does not save: saving is covered by the API integration tests, and browser
  // projects run in parallel against the same database.
  test('Admin finds a permission on User roles and opens its edit dialog', async ({ page }) => {
    await signIn(page, 'admin', '/admin/user-roles');
    const groupToggle = page.getByRole('button', { name: /Users and administration/ });
    await expect(groupToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByRole('rowheader', { name: 'Manage users' })).toHaveCount(0);

    await groupToggle.click();
    await expect(groupToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('rowheader', { name: /Manage users/ })).toBeVisible();

    await page.getByRole('searchbox', { name: 'Search permissions' }).fill('audit');
    await expect(page.getByRole('rowheader', { name: /View audit log/ })).toBeVisible();
    await expect(page.getByRole('rowheader', { name: /Manage users/ })).toHaveCount(0);

    await page.getByRole('button', { name: 'Actions for View audit log' }).click();
    await page.getByRole('menuitem', { name: 'Edit permission' }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit View audit log' });
    await expect(dialog.getByLabel('Name')).toHaveValue('View audit log');
    await expect(dialog.getByRole('button', { name: 'Save permission' })).toBeDisabled();

    await dialog.getByRole('button', { name: /selected/ }).click();
    const finance = dialog.getByRole('checkbox', { name: 'Finance', exact: true });
    await finance.setChecked(!(await finance.isChecked()));
    await expect(dialog.getByRole('button', { name: 'Save permission' })).toBeEnabled();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
  });

  test('Finance sees finance but cannot create orders or waybills', async ({ page }) => {
    await signIn(page, 'finance');
    const navigation = page.getByRole('navigation', { name: 'Main' }).first();
    await expect(navigation.getByRole('link', { name: 'Finance' })).toBeVisible();
    for (const url of ['/orders/new', '/waybills/new', '/operations/new', '/operations/quick']) {
      await page.goto(url);
      await expect(page.getByRole('heading', { name: 'No access' })).toBeVisible();
    }
  });
});
