import { expect, type Page, test } from '@playwright/test';

import {
  expectAccessible,
  expectNoHorizontalOverflow,
  samplePdf,
  settled,
  signIn,
} from './support/fixtures.js';
import { seedData } from './support/seed-data.js';

/** Posts as the admin; a multipart body holds its JSON as text beside the files. */
async function poster(page: Page) {
  const { username, password } = seedData().accounts.admin;
  const origin = new URL(page.url()).origin;
  const login = await page.request.post('/api/v1/auth/login', {
    data: { username, password },
    headers: { Origin: origin },
  });
  const { csrfToken } = ((await login.json()) as { data: { csrfToken: string } }).data;
  return async <T extends { id: string }>(
    url: string,
    body: { data: object } | { multipart: Record<string, string | ReturnType<typeof samplePdf>> },
  ): Promise<T> => {
    const response = await page.request.post(`/api/v1${url}`, {
      ...body,
      headers: { Origin: origin, 'X-CSRF-Token': csrfToken },
    });
    expect(response.ok(), `POST ${url}: ${await response.text()}`).toBe(true);
    return ((await response.json()) as { data: T }).data;
  };
}

/** Request 5: the paid costs of a file, from the order's page to the issued invoice. */
test('bills every cost of an order once, without typing @mobile', async ({ page }, info) => {
  const { customer, agent, employee, expenseType, today } = seedData();
  const orderNumber = `BL-COSTS-${info.project.name}-${String(Date.now())}`.toUpperCase();
  await signIn(page, 'admin');
  const post = await poster(page);

  const order = await post('/orders', {
    data: {
      orderNumber,
      orderDate: today,
      customerId: customer.id,
      agentId: agent.id,
      goodsDescription: 'Bulk wheat',
      category: 'IMPORT',
      shipmentType: 'BULK',
      bulk: { quantity: '100', quantityUnit: 'MT', weightTons: '100' },
    },
  });
  const operation = await post<{ id: string; fileNumber: string }>('/operations', {
    multipart: {
      operation: JSON.stringify({
        orderId: order.id,
        operationType: 'DIRECT_SHIPMENT',
        operationDate: today,
        expenseTypeId: expenseType.id,
        paidByEmployeeId: employee.id,
        supplierReference: 'SUP-E2E-7',
        quantity: '3',
        unitCostDjf: '3000',
      }),
      invoiceAttachment: samplePdf('supplier.pdf'),
    },
  });
  const correct = (version: number, unitCostDjf: string) =>
    post(`/operations/${operation.id}/corrections`, {
      multipart: {
        correction: JSON.stringify({
          version,
          reason: 'Supplier corrected the price',
          supplierReference: 'SUP-E2E-7',
          quantity: '3',
          unitCostDjf,
        }),
      },
    });
  const expense = await post<{ id: string; number: string }>('/finance/expenses', {
    multipart: {
      expense: JSON.stringify({
        accountType: 'CUSTOMER',
        accountId: customer.id,
        transactionDate: today,
        paymentMethod: 'CASH',
        currency: 'DJF',
        amount: '17700',
        expenseScope: 'ORDER',
        orderId: order.id,
        expenseTypeId: expenseType.id,
        reason: 'Not for the customer',
      }),
      attachment: samplePdf('expense.pdf'),
    },
  });

  // The order's page: two charges, the operation and the Finance expense.
  await page.goto(`/orders/${order.id}`);
  await settled(page);
  const section = page.getByRole('region', { name: /^Costs not yet invoiced \(4\)/ });
  await expect(section).toContainText('Supplier ref: SUP-E2E-7 · 3 × 3,000 DJF');
  await expect(section.getByRole('link', { name: expense.number })).toBeVisible();
  await expectAccessible(page, 'order with costs not yet invoiced');
  await expectNoHorizontalOverflow(page, 'order with costs not yet invoiced');
  await info.attach('order costs', { body: await section.screenshot(), contentType: 'image/png' });

  // The editor opens with the customer, the order and every cost.
  await section.getByRole('link', { name: 'New invoice' }).click();
  await page.waitForURL(/\/finance\/invoices\/new/);
  const description = (line: number) =>
    page.getByLabel(`Description of line ${String(line)}`, { exact: true });
  await expect(description(4)).toHaveValue(expenseType.name);
  await expect(description(5)).toHaveCount(0);
  await expect(page.getByRole('link', { name: operation.fileNumber })).toBeVisible();
  // Amounts of costs are the ledger's: there is nothing to type.
  await expect(page.getByLabel(/^(Quantity|Unit price in USD) of line/)).toHaveCount(0);

  // A removed cost stays in view and can be added again.
  await page.getByRole('button', { name: 'Remove line 4' }).click();
  await expect(page.getByRole('heading', { name: /not on this invoice \(1\)/ })).toBeVisible();
  // From the top: the sticky header may cover part of a button otherwise.
  await page.evaluate(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  });
  await expectAccessible(page, 'invoice editor with costs');
  await expectNoHorizontalOverflow(page, 'invoice editor with costs');
  await info.attach('invoice editor', {
    body: await page.screenshot({ fullPage: true }),
    contentType: 'image/png',
  });
  await page.getByRole('button', { name: new RegExp(`^Add ${expenseType.name}`) }).click();
  await expect(page.getByRole('heading', { name: /not on this invoice/ })).toHaveCount(0);
  await description(3).fill('Port handling');

  // Corrected by someone else meanwhile: refused, and refreshed with one click.
  await correct(1, '4000');
  const issue = async () => {
    await page
      .getByRole('button', { name: 'Issue invoice' })
      .filter({ visible: true })
      .first()
      .click();
    await page.getByRole('dialog').getByRole('button', { name: 'Issue invoice' }).click();
  };
  await issue();
  await expect(page.getByText(/as on the ledger\. Refresh the costs/)).toBeVisible();
  await page.getByRole('button', { name: 'Refresh costs' }).click();
  await expect(page.getByText('3 × 4,000 DJF').first()).toBeVisible();
  await expect(description(3)).toHaveValue('Port handling');
  await issue();

  await page.waitForURL(/\/finance\/invoices\/[0-9a-f-]{36}$/);
  await settled(page);
  await expect(page.getByText('Port handling').first()).toBeVisible();
  await expect(page.getByText('Supplier ref: SUP-E2E-7 · 3 × 4,000 DJF').first()).toBeVisible();
  await expectAccessible(page, 'invoice with cost details');
  await expectNoHorizontalOverflow(page, 'invoice with cost details');

  // Nothing is left to invoice; a later correction gives a warning only.
  await correct(2, '5000');
  await page.goto(`/orders/${order.id}`);
  await settled(page);
  const done = page.getByRole('region', { name: /^Costs not yet invoiced \(0\)/ });
  await expect(done).toContainText(`Every cost of order ${orderNumber} is invoiced.`);
  await expect(done).toContainText(/INV-\d+ bills USD .*; the cost is now USD /);
  await expect(done.getByRole('link', { name: 'New invoice' })).toHaveCount(0);
  await expectAccessible(page, 'order with a changed cost');
  await expectNoHorizontalOverflow(page, 'order with a changed cost');
  await info.attach('order with a changed cost', {
    body: await done.screenshot(),
    contentType: 'image/png',
  });
});
