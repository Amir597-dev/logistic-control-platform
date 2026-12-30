import { expect, type Page, test } from '@playwright/test';

import {
  expectAccessible,
  expectNoHorizontalOverflow,
  samplePdf,
  settled,
  signIn,
} from './support/fixtures.js';
import { seedData } from './support/seed-data.js';

async function choose(page: Page, label: string, search: string): Promise<void> {
  await page.getByRole('combobox', { name: label }).fill(search);
  await page.getByRole('option', { name: search }).first().click();
}

/** Supplier reference, paid to, quantity × unit cost (ADR 0014), also at 360 px. */
test('records, warns about and corrects the cost details @mobile', async ({ page }) => {
  const seed = seedData();
  const reference = `COST-${String(Date.now())}`;

  const fillForm = async () => {
    await page.goto(`/operations/new?orderId=${seed.bulkOrder.id}`);
    await settled(page);
    await page.getByLabel('Expense Type').selectOption({ label: seed.expenseType.name });
    await page.getByLabel('Supplier reference').fill(reference);
    await page.getByLabel('Paid to').fill('Doraleh Port');
    await page.getByLabel('Quantity').fill('3');
    await page.getByLabel('Unit cost (DJF)').fill('3000');
    await expect(page.getByText('DJF 9,000', { exact: true })).toBeVisible();
  };

  await signIn(page, 'admin', `/operations/new?orderId=${seed.bulkOrder.id}`);
  await fillForm();
  await expect(page.getByText(/already recorded/)).toHaveCount(0);
  await choose(page, 'Paid by', seed.employee.fullName);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Choose\s+Invoice Attachment/ }).click();
  await (await chooser).setFiles(samplePdf('supplier-invoice.pdf'));
  await page.getByRole('button', { name: 'Create & post operation' }).click();
  await page.waitForURL(/\/operations\/[0-9a-f-]{36}/);
  await settled(page);
  const detailUrl = page.url();
  const summary = page.getByRole('region', { name: 'Operation summary' });
  await expect(summary).toContainText(reference);
  await expect(summary).toContainText('Doraleh Port');
  await expect(summary).toContainText('DJF 3,000');
  await expect(summary).toContainText('DJF 9,000');
  await expectAccessible(page, 'operation detail');
  await expectNoHorizontalOverflow(page, 'operation detail');

  // The same reference again: a warning that does not block.
  await fillForm();
  await expect(page.getByText(/This reference is already recorded on/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create & post operation' })).toBeEnabled();
  await expectAccessible(page, 'new operation with a repeated reference');
  await expectNoHorizontalOverflow(page, 'new operation with a repeated reference');

  await page.goto(detailUrl);
  await settled(page);
  await page.getByRole('button', { name: 'Correct operation' }).first().click();
  const dialog = page.getByRole('dialog', { name: /Correct operation/ });
  await dialog.getByRole('textbox', { name: 'Correction reason' }).fill('Four units were paid');
  await dialog.getByLabel('Quantity').fill('4');
  await expect(dialog.getByText('+DJF 3,000')).toBeVisible();
  await expectAccessible(page, 'correction dialog');
  await expectNoHorizontalOverflow(page, 'correction dialog');
  await dialog.getByLabel(/I confirm the correction reason/).check();
  await dialog.getByRole('button', { name: 'Create correction' }).click();
  await expect(dialog).toBeHidden();
  await expect(summary).toContainText('DJF 12,000');
});
