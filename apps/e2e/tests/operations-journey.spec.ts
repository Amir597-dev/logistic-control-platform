import { expect, type Page, test } from '@playwright/test';

import { samplePdf, settled, signIn, usdText } from './support/fixtures.js';
import { seedData } from './support/seed-data.js';

/**
 * Spec 12.3 scenarios 2 and 5 in the browser: Operations creates a bulk
 * order, posts an operation with its PDF Invoice Attachment and commits a
 * waybill, and the order's status follows. Tests run in order and share the
 * order they create.
 */
test.describe.configure({ mode: 'serial' });

const orderNumber = `BL-E2E-${Date.now().toString(36).toUpperCase()}`;
let orderUrl = '';

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function choose(page: Page, label: string, search: string): Promise<void> {
  const box = page.getByRole('combobox', { name: label });
  await box.fill(search);
  await page
    .getByRole('option', { name: new RegExp(escape(search)) })
    .first()
    .click();
}

test('creates a bulk order with the File Cost and per-ton Service Charge', async ({ page }) => {
  const seed = seedData();
  await signIn(page, 'operations', '/orders/new');
  await settled(page);
  await page.getByLabel('B/L No. / Order No.').fill(orderNumber);
  await page.getByLabel('Order Date').fill(seed.today);
  await page.getByRole('combobox', { name: 'Category', exact: true }).selectOption('IMPORT');
  await choose(page, 'Customer', seed.customer.companyName);
  await choose(page, 'Agent', seed.agent.name);
  await page.getByLabel('Goods description').fill('Bulk wheat in bags');
  await page.getByText('Bulk', { exact: true }).click();
  await page.getByRole('textbox', { name: 'Quantity', exact: true }).fill('100');
  await page.getByRole('textbox', { name: 'Weight', exact: true }).fill('100');
  await page.getByRole('button', { name: 'Create order' }).click();

  await page.waitForURL(/\/orders\/[0-9a-f-]{36}/);
  // The message follows from the form to the new order's page.
  await expect(page.getByRole('list', { name: 'Messages' })).toContainText(
    `Order ${orderNumber} was created`,
  );
  orderUrl = new URL(page.url()).pathname;
  await settled(page);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(orderNumber);
  await expect(page.getByText('Pending').first()).toBeVisible();
  // File Cost + 100 t × the Service Charge per ton in force.
  const total = Number(seed.chargeRates.fileCost) + 100 * Number(seed.chargeRates.bulkPerTon);
  await expect(page.getByRole('region', { name: 'Automatic charges' })).toContainText(
    new RegExp(`Total\\s*${usdText(total).source}`),
  );
});

test('posts an operation with its PDF Invoice Attachment and moves the order to Processing', async ({
  page,
}) => {
  const seed = seedData();
  const orderId = orderUrl.split('/').pop() ?? '';
  await signIn(page, 'operations', `/operations/new?orderId=${orderId}`);
  await settled(page);
  await page.getByLabel('Operation date').fill(seed.today);
  await page.getByLabel('Expense Type').selectOption({ label: seed.expenseType.name });
  await page.getByLabel('Supplier reference').fill(`SUP-${orderId.slice(0, 8)}`);
  await page.getByLabel('Quantity').fill('3');
  await page.getByLabel('Unit cost (DJF)').fill('5900');
  await expect(page.getByText('DJF 17,700', { exact: true })).toBeVisible();
  await choose(page, 'Paid by', seed.employee.fullName);

  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Choose\s+Invoice Attachment/ }).click();
  await (await chooser).setFiles(samplePdf('supplier-invoice.pdf'));
  await expect(page.getByText('supplier-invoice.pdf')).toBeVisible();

  await page.getByRole('button', { name: 'Create & post operation' }).click();
  await page.waitForURL(/\/operations\/[0-9a-f-]{36}/);
  await settled(page);
  await expect(
    page.getByText(new RegExp(`${seed.customer.initials}-\\d{6}`)).first(),
  ).toBeVisible();

  await page.goto(orderUrl);
  await settled(page);
  await expect(page.getByText('Processing').first()).toBeVisible();
});

test('commits a partial waybill and downloads its PDF', async ({ page }) => {
  const seed = seedData();
  const orderId = orderUrl.split('/').pop() ?? '';
  await signIn(page, 'operations', `/waybills/new?orderId=${orderId}`);
  await settled(page);
  await expect(page.getByText('Customer telephone:')).toBeVisible();
  await expect(page.getByText(seed.customer.telephone)).toBeVisible();
  await page.getByRole('textbox', { name: 'Quantity to ship' }).fill('40');
  await page.getByLabel('Driver Name').fill('Abdi Hassan');
  await page.getByLabel('Vehicle Plate Number').fill('DJ-4587');
  await page.getByLabel('Waybill Date').fill(seed.today);
  await page.getByRole('combobox', { name: 'Checkpoint' }).fill('PK12 Gate');
  await page.getByRole('combobox', { name: 'Final Destination' }).fill('Addis Ababa');
  await page.getByRole('radio', { name: 'Galafi' }).check({ force: true });
  await page.getByRole('textbox', { name: 'Weight', exact: true }).fill('40000');
  await page.getByLabel('Tariff to Destination').fill('420');
  await page.getByRole('button', { name: 'Commit waybill' }).first().click();
  // The waybill is committed only after confirming the allocation.
  await page
    .getByRole('dialog', { name: /Commit this waybill/ })
    .getByRole('button', { name: 'Commit waybill' })
    .click();

  await page.waitForURL(/\/waybills\/[0-9a-f-]{36}/);
  await settled(page);
  // In the facts row, and beside the name on the waybill as its PDF prints it.
  await expect(page.getByText(`Telephone: ${seed.customer.telephone}`)).toBeVisible();
  await expect(page.getByRole('article', { name: /^Waybill WB-/ })).toContainText(
    seed.customer.telephone,
  );
  const download = page.waitForEvent('download');
  await page
    .getByRole('button', { name: /Download/ })
    .first()
    .click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.pdf$/);

  await page.goto(orderUrl);
  await settled(page);
  await expect(page.getByText('Partially Shipped').first()).toBeVisible();
});
