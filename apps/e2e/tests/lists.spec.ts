import { expect, test } from '@playwright/test';

import {
  expectAccessible,
  expectNoHorizontalOverflow,
  settled,
  signIn,
} from './support/fixtures.js';
import { seedData } from './support/seed-data.js';

/** Every list looks the same: cards on phones, a table elsewhere, and one Sort button. */
test('lists show cards on phones and a table elsewhere @mobile', async ({ page }, info) => {
  const phone = info.project.name === 'mobile';
  test.setTimeout(120_000);
  await signIn(page, 'admin');
  for (const url of [
    '/orders',
    '/operations',
    '/waybills',
    '/finance/ledger',
    '/finance/exchange-rates',
    '/master-data/customers',
  ]) {
    await page.goto(url);
    await settled(page);
    const main = page.getByRole('main');
    await expect(main.getByRole('table'), url).toHaveCount(phone ? 0 : 1);
    await expect(main.getByText(/^Showing \d/), url).toBeVisible();
    await expectAccessible(page, url);
    if (phone) await expectNoHorizontalOverflow(page, url);
  }

  // A phone card opens the record itself; the table shows a summary beside it.
  // Earlier browser projects create more orders in the shared E2E database.
  // Search for the seeded record so this assertion does not depend on it
  // remaining in the first page of the default ten-row list.
  await page.goto(`/orders?search=${encodeURIComponent(seedData().bulkOrder.orderNumber)}`);
  await settled(page);
  await page
    .getByRole('main')
    .getByRole('button', { name: seedData().bulkOrder.orderNumber, exact: true })
    .click();
  await expect(page).toHaveURL(
    phone
      ? new RegExp(`/orders/${seedData().bulkOrder.id}$`)
      : new RegExp(`selected=${seedData().bulkOrder.id}`),
  );
});

test('Master Data has the same Sort button as the other lists @mobile', async ({ page }, info) => {
  await signIn(page, 'admin', '/master-data/expense-types');
  await settled(page);
  const sort = page.getByRole('combobox', { name: 'Sort expense types' });
  await expect(sort).toHaveValue('code:asc');
  await sort.selectOption({ label: 'Name (Z–A)' });
  await expect(page).toHaveURL(/sort=name&order=desc/);
  if (info.project.name !== 'mobile') {
    // The column header and the button always show the same order.
    await expect(page.getByRole('columnheader', { name: 'Name' })).toHaveAttribute(
      'aria-sort',
      'descending',
    );
    await page.getByRole('button', { name: 'Name', exact: true }).click();
    await expect(sort).toHaveValue('name:asc');
  }
  await sort.selectOption('code:asc');
  await expect(page).not.toHaveURL(/sort=/);
});

test('exchange rates read the same in Admin and Finance', async ({ page }) => {
  await signIn(page, 'admin');
  for (const url of ['/admin/exchange-rates', '/finance/exchange-rates']) {
    await page.goto(url);
    const table = page.getByRole('main').getByRole('table');
    await expect(table.getByRole('cell', { name: /^1 USD = [\d,.]+ ETB$/ }).first()).toBeVisible();
    await page.getByRole('button', { name: /^Filters/ }).click();
    const panel = page.getByRole('dialog', { name: 'Filters' });
    await panel.getByRole('radio', { name: /^DJF/ }).check();
    await panel.getByRole('button', { name: 'Apply filters' }).click();
    await expect(page).toHaveURL(/currency=DJF/);
    await expect(table.getByRole('cell', { name: 'ETB', exact: true })).toHaveCount(0);
    await expect(table.getByRole('cell', { name: 'DJF', exact: true }).first()).toBeVisible();
  }
});

test('the audit log reads in plain words and is searched by them', async ({ page }) => {
  await signIn(page, 'admin', '/admin/audit?entityType=customer');
  await settled(page);
  const table = page.getByRole('main').getByRole('table', { name: 'Audit events' });
  await expect(table.getByRole('cell', { name: 'Customer created' }).first()).toBeVisible();
  await expect(table.getByText('customer.created')).toHaveCount(0);
  // The audit log keeps earlier runs, so the row is chosen by its action, not its place.
  await table
    .getByRole('row')
    .filter({ has: page.getByRole('cell', { name: 'Customer created' }) })
    .first()
    .locator('summary')
    .click();
  await expect(table.getByRole('rowheader', { name: 'Company name' })).toBeVisible();

  await page.goto('/admin/audit?search=order%20created');
  await expect(table.getByRole('cell', { name: 'Order created' }).first()).toBeVisible();
});

test('new records are always started with "New"', async ({ page }) => {
  await signIn(page, 'admin');
  for (const [url, name] of [
    ['/orders', 'New order'],
    ['/master-data/customers', 'New customer'],
    ['/admin/users', 'New user'],
    ['/admin/departments', 'New department'],
    ['/admin/company', 'New bank account'],
  ] as const) {
    await page.goto(url);
    const main = page.getByRole('main');
    await expect(
      main
        .getByRole('link', { name, exact: true })
        .or(main.getByRole('button', { name, exact: true })),
      url,
    ).toBeVisible();
  }
});
