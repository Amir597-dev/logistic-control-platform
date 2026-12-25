import { expect, test } from '@playwright/test';

import { settled, signIn, usdText } from './support/fixtures.js';
import { seedData } from './support/seed-data.js';

/**
 * Spec 12.3 scenarios 7 and 12 in the browser: Finance posts a deposit,
 * sees it on the ledger and the customer's transaction report, and exports
 * the report as a PDF through the Generated reports queue.
 */
test.describe.configure({ mode: 'serial' });

const reference = `TRX-E2E-${Date.now().toString(36).toUpperCase()}`;
// Unique per browser project: the database is seeded once for the whole run.
const remark = `Second advance ${reference}`;

test('posts a customer deposit in ETB and shows it on the ledger', async ({ page }) => {
  const seed = seedData();
  await signIn(page, 'finance', '/finance/deposits/new');
  await settled(page);
  await expect(page.getByRole('radio', { name: 'Customer' })).toBeChecked();
  const account = page.getByRole('combobox', { name: 'Customer' });
  await account.fill(seed.customer.companyName);
  await page
    .getByRole('option', { name: new RegExp(seed.customer.code) })
    .first()
    .click();
  await page.getByLabel('Transaction date').fill(seed.today);
  await page.getByRole('combobox', { name: 'Currency' }).selectOption('ETB');
  await page.getByLabel('Original amount').fill('7500');
  await page.getByText('Bank', { exact: true }).click();
  await page.getByLabel('Bank reference').fill(reference);
  await page.getByLabel(/Remarks/).fill(remark);
  await page.getByRole('checkbox', { name: 'I reviewed the currency and balance effect.' }).check();
  await page.getByRole('button', { name: 'Post deposit' }).first().click();

  await page.waitForURL(/\/finance\/ledger\/[0-9a-f-]{36}/);
  await settled(page);
  await expect(page.getByText(reference).first()).toBeVisible();
  // ETB 7,500 at the ETB rate in force.
  await expect(page.getByText(usdText(7500 / Number(seed.rates.ETB))).first()).toBeVisible();
});

test('shows the customer transaction report reconciled and exports it as a PDF', async ({
  page,
}) => {
  const seed = seedData();
  await signIn(
    page,
    'finance',
    `/reports/financial/customer-transactions?customerId=${seed.customer.id}`,
  );
  await settled(page);
  await expect(page.getByRole('cell', { name: `Deposit: ${remark}` })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Reconciliation' })).toContainText(
    'Reconciled',
  );

  // Leaving the page before the export is accepted would cancel the request.
  const accepted = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname.endsWith('/reports/exports'),
  );
  await page.getByRole('button', { name: /Export PDF/ }).click();
  expect((await accepted).ok()).toBe(true);
  await page.goto('/reports/generated');
  await settled(page);
  const job = page.getByRole('row', { name: /RPT-\d{6} Customer transactions/ }).first();
  await expect(job.getByRole('cell', { name: 'Ready' })).toBeVisible({ timeout: 30_000 });
  const download = page.waitForEvent('download');
  await job.getByRole('button', { name: 'Download' }).click();
  expect((await download).suggestedFilename()).toMatch(/\.pdf$/);
});
