import { expect, type Page, test } from '@playwright/test';

import {
  expectAccessible,
  expectNoHorizontalOverflow,
  settled,
  signIn,
} from './support/fixtures.js';
import { seedData } from './support/seed-data.js';

async function choose(page: Page, label: string, search: string): Promise<void> {
  await page.getByRole('combobox', { name: label }).fill(search);
  await page.getByRole('option', { name: search }).first().click();
}

/** Request 6: the category, its own fields, a change that clears them, and the filter. */
test('sets, changes and filters the category of an order @mobile', async ({ page }, info) => {
  const seed = seedData();
  const orderNumber = `BL-CAT-${Date.now().toString(36).toUpperCase()}`;
  await signIn(page, 'admin', '/orders/new');
  await settled(page);

  const category = page.getByRole('combobox', { name: 'Category', exact: true });
  const atd = page.getByLabel('ATD/RTA Operation');
  const esl = page.getByLabel('ESL Operation');
  const partial = page.getByLabel('Partial Shipment');

  await page.getByLabel('B/L No. / Order No.').fill(orderNumber);
  await choose(page, 'Customer', seed.customer.companyName);
  await choose(page, 'Agent', seed.agent.name);
  await page.getByLabel('Goods description').fill('Bulk wheat');
  await page.getByText('Bulk', { exact: true }).click();
  await page.getByRole('textbox', { name: 'Quantity', exact: true }).fill('10');
  await page.getByRole('textbox', { name: 'Weight', exact: true }).fill('10');

  // Required on a new order.
  await page.getByRole('button', { name: 'Create order' }).click();
  await expect(page.locator('#field-category-error')).toHaveText('Select a category');

  // Each category shows only its own fields, and no answer is preselected.
  for (const value of ['LOCAL', 'IMPORT', 'TRANSPORT']) {
    await category.selectOption(value);
    for (const field of [atd, esl, partial]) await expect(field).toHaveCount(0);
  }
  await category.selectOption('EXPORT');
  await expect(partial).toHaveValue('');
  await expect(atd).toHaveCount(0);
  await category.selectOption('MULTIMODAL');
  await expect(partial).toHaveCount(0);
  await atd.fill('ATD-7');
  // From the top: scrolled, the sticky header covers part of the breadcrumb link.
  await page.evaluate(() => {
    window.scrollTo(0, 0);
  });
  await expectAccessible(page, 'new multimodal order');
  await expectNoHorizontalOverflow(page, 'new multimodal order');
  await page.getByRole('button', { name: 'Create order' }).click();

  await page.waitForURL(/\/orders\/[0-9a-f-]{36}$/);
  await settled(page);
  const information = page.getByRole('region', { name: 'Order information' });
  await expect(information).toContainText('Multimodal (ATD)');
  await expect(information).toContainText('ATD-7');
  await expect(information).not.toContainText('Partial Shipment');
  await expectNoHorizontalOverflow(page, 'multimodal order');
  const url = page.url();

  // Another category: warned before saving; cancelling saves nothing.
  await page.getByRole('link', { name: 'Edit order' }).click();
  await settled(page);
  await expect(category.getByRole('option', { name: 'Not set' })).toHaveCount(0);
  await category.selectOption('EXPORT');
  await expect(page.getByText(/Saving with this category clears ATD\/RTA Operation/)).toBeVisible();
  await page.getByRole('button', { name: 'Save changes' }).click();
  const dialog = page.getByRole('dialog', { name: "Clear the other category's fields?" });
  await expect(dialog).toContainText('ATD/RTA Operation (ATD-7)');
  await expectAccessible(page, 'the clear warning');
  await expectNoHorizontalOverflow(page, 'the clear warning');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  // Going back to the old category still has the value.
  await category.selectOption('MULTIMODAL');
  await expect(atd).toHaveValue('ATD-7');
  await category.selectOption('EXPORT');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await dialog.getByRole('button', { name: 'Clear and save' }).click();
  await page.waitForURL(url);
  await settled(page);
  await expect(information).toContainText('Export (EXP)');
  await expect(information).toContainText(/Partial Shipment\s*Not set/);
  await expect(information).not.toContainText('ATD-7');

  // The filter lists the five categories and then "Not set", and joins the status tab.
  await page.goto(`/orders?search=${orderNumber}&status=PENDING`);
  await settled(page);
  const found = page.getByRole('button', { name: new RegExp(orderNumber) });
  await expect(found.first()).toBeVisible();
  await expect(page.getByText('Export', { exact: true }).first()).toBeVisible();
  await info.attach('orders-list', { body: await page.screenshot(), contentType: 'image/png' });
  await expectNoHorizontalOverflow(page, 'orders list');
  await page.getByRole('button', { name: /^Filters/ }).click();
  const panel = page.getByRole('dialog', { name: 'Filters' });
  await panel.getByRole('button', { name: /^Category/ }).click();
  await expect(panel.getByRole('group', { name: 'Category' }).getByRole('checkbox')).toHaveCount(6);
  await expect(
    panel.getByRole('group', { name: 'Category' }).getByRole('checkbox').last(),
  ).toHaveAccessibleName('Not set');
  await panel.getByRole('checkbox', { name: 'Not set' }).check();
  await panel.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page).toHaveURL(/category=NOT_SET/);
  await expect(page).toHaveURL(/status=PENDING/);
  await expect(page.getByText('No order matches these filters.')).toBeVisible();
  await page.goto(`/orders?search=${orderNumber}&status=PENDING&category=EXPORT,NOT_SET`);
  await expect(found.first()).toBeVisible();
});
