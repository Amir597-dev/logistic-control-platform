import { expect, type Page, test } from '@playwright/test';

import {
  expectAccessible,
  expectNoHorizontalOverflow,
  samplePdf,
  settled,
  signIn,
} from './support/fixtures.js';
import { seedData } from './support/seed-data.js';

const QUICK = '/operations/quick';

async function choose(page: Page, label: string, search: string): Promise<void> {
  await page.getByRole('combobox', { name: label }).fill(search);
  await page.getByRole('option', { name: search }).first().click();
}

async function attachPdf(page: Page, name: string): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /Choose PDF|Replace PDF/ }).click();
  await (await chooser).setFiles(samplePdf(name));
}

/** What is already filled in: quantity, date, type and Paid by. */
async function openMoreDetails(page: Page): Promise<void> {
  await page.getByText('More details', { exact: true }).click();
  await expect(page.getByLabel('Quantity')).toBeVisible();
}

/** Only while Paid by is not filled in are the details open from the start. */
async function choosePaidBy(page: Page, name: string): Promise<void> {
  const field = page.getByRole('combobox', { name: 'Paid by' });
  if (!(await field.isVisible())) await openMoreDetails(page);
  await choose(page, 'Paid by', name);
}

/** The cost itself; the order, type, date and Paid by are already on the form. */
async function fillCost(
  page: Page,
  cost: { reference: string; quantity?: string; amount: string; total: string },
): Promise<void> {
  await page.getByLabel('Expense Type').selectOption({ label: seedData().expenseType.name });
  await page.getByLabel('Supplier reference').fill(cost.reference);
  await page.getByLabel('Paid to').fill('Doraleh Port');
  // With a quantity of 1 the unit cost is simply the amount.
  if (cost.quantity) {
    await page.getByLabel('Quantity').fill(cost.quantity);
    await page.getByLabel('Unit cost (DJF)').fill(cost.amount);
  } else {
    await page.getByLabel('Amount (DJF)').fill(cost.amount);
  }
  await attachPdf(page, `${cost.reference}.pdf`);
  await expect(page.getByRole('region', { name: 'Total' })).toContainText(cost.total);
}

async function apiData<T>(page: Page, path: string): Promise<T> {
  const response = await page.request.get(`/api/v1${path}`);
  expect(response.ok(), `GET ${path}`).toBe(true);
  return ((await response.json()) as { data: T }).data;
}

const balance = async (page: Page, type: 'CUSTOMER' | 'EMPLOYEE', id: string) =>
  Number(
    (await apiData<{ balanceUsd: string }>(page, `/finance/accounts/${type}/${id}`)).balanceUsd,
  );

/** Quick payment (request 4), also at 360 px: two costs on one order without choosing it again. */
test('records two costs on one order @mobile', async ({ page }, info) => {
  const seed = seedData();
  const { containerOrder, customer, employee } = seed;
  const run = String(Date.now());

  await signIn(page, 'admin');
  const before = {
    customer: await balance(page, 'CUSTOMER', customer.id),
    employee: await balance(page, 'EMPLOYEE', employee.id),
  };

  // From the Create menu; a phone has none, so there from the Operations page.
  if (info.project.name === 'mobile') {
    await page.goto('/operations');
    await settled(page);
    await expectNoHorizontalOverflow(page, 'operations with the Quick payment button');
    await page.getByRole('main').getByRole('link', { name: 'Quick payment' }).click();
  } else {
    await page.getByRole('button', { name: 'Create' }).click();
    await page.getByRole('menuitem', { name: 'New quick payment' }).click();
  }
  await page.waitForURL(new RegExp(QUICK));
  await settled(page);
  // The seeded administrator has no employee, so Paid by is in view to be chosen.
  await expect(page.getByRole('combobox', { name: 'Paid by' })).toBeVisible();
  await expect(page.getByLabel('Quantity')).toHaveValue('1');
  await expect(page.getByLabel('Operation date')).not.toHaveValue('');
  await expect(page.getByRole('radio', { name: 'Direct Shipment' })).toBeChecked();

  // The file by its container number; then its B/L and customer are shown.
  await page
    .getByRole('combobox', { name: 'Order' })
    .fill(containerOrder.containerNumber.replaceAll('-', ''));
  await page.getByRole('option', { name: containerOrder.orderNumber }).click();
  const orderBar = page.getByRole('region', { name: `Order ${containerOrder.orderNumber}` });
  await expect(orderBar).toContainText(containerOrder.orderNumber);
  await expect(orderBar).toContainText(customer.companyName);

  // Nothing is posted without the PDF and the details.
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(/Attach the PDF invoice/)).toBeVisible();
  await expectAccessible(page, 'quick payment with errors');
  await expectNoHorizontalOverflow(page, 'quick payment with errors');

  await page.getByText('Free Zone Shipment', { exact: true }).click();
  await choose(page, 'Paid by', employee.fullName);
  await fillCost(page, {
    reference: `QUICK-A-${run}`,
    quantity: '3',
    amount: '3540',
    total: 'DJF 10,620',
  });
  await expect(page.getByRole('region', { name: 'Total' })).toContainText('USD 60.00');
  await expectAccessible(page, 'quick payment filled in');
  await expectNoHorizontalOverflow(page, 'quick payment filled in');
  await info.attach('quick payment filled in', {
    body: await page.screenshot({ fullPage: true }),
    contentType: 'image/png',
  });

  // A double tap posts one cost.
  await page.getByRole('button', { name: 'Save and add another' }).dblclick();
  await expect(page.getByText(`Payment saved on B/L ${containerOrder.orderNumber}.`)).toBeVisible();
  await expect(orderBar).toBeVisible();
  await expect(page.getByLabel('Supplier reference')).toHaveValue('');
  await expect(page.getByLabel('Amount (DJF)')).toHaveValue('');
  await expect(page.getByLabel('Quantity')).toHaveValue('1');
  await expect(page.getByLabel('Expense Type')).toHaveValue('');
  await expect(page.getByRole('radio', { name: 'Free Zone Shipment' })).toBeChecked();
  await expect(page.getByRole('combobox', { name: 'Paid by' })).toHaveValue(
    new RegExp(employee.fullName),
  );
  await expect(page.getByRole('button', { name: 'Choose PDF' })).toBeVisible();

  await fillCost(page, {
    reference: `QUICK-B-${run}`,
    amount: '1770',
    total: 'DJF 1,770',
  });
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  // Save says so and stays here, with an empty form as first opened.
  await expect(orderBar).toHaveCount(0);
  await expect(page.getByText(`Payment saved on B/L ${containerOrder.orderNumber}.`)).toBeVisible();
  await expect(page).toHaveURL(new RegExp(QUICK));
  await expect(page.getByRole('combobox', { name: 'Order' })).toHaveValue('');
  await expect(page.getByLabel('Supplier reference')).toHaveValue('');
  await expect(page.getByRole('radio', { name: 'Direct Shipment' })).toBeChecked();
  await expect(page.getByRole('combobox', { name: 'Paid by' })).toHaveValue('');
  await expectAccessible(page, 'quick payment after saving');

  // Exactly two costs: on the order, in both balances (USD 60 + 10) and in the invoice draft.
  const operations = (
    await apiData<{ id: string; fileNumber: string; supplierReference: string }[]>(
      page,
      `/operations?orderId=${containerOrder.id}&pageSize=100`,
    )
  ).filter((operation) => operation.supplierReference.endsWith(run));
  expect(operations.map((operation) => operation.supplierReference).sort()).toEqual([
    `QUICK-A-${run}`,
    `QUICK-B-${run}`,
  ]);
  expect((await balance(page, 'CUSTOMER', customer.id)) - before.customer).toBeCloseTo(-70, 2);
  expect((await balance(page, 'EMPLOYEE', employee.id)) - before.employee).toBeCloseTo(-70, 2);
  const draft = await apiData<{ lines: { operation: { id: string } | null }[] }>(
    page,
    `/invoices/draft?orderId=${containerOrder.id}`,
  );
  const drafted = draft.lines.map((line) => line.operation?.id);
  for (const operation of operations) expect(drafted).toContain(operation.id);

  // And from the order, which now lists both costs.
  await page.goto(`/orders/${containerOrder.id}`);
  await settled(page);
  for (const operation of operations) {
    // Under Operations, and again under the costs not yet invoiced.
    await expect(page.getByRole('link', { name: operation.fileNumber })).toHaveCount(2);
  }
  await expectNoHorizontalOverflow(page, 'order with the Quick payment button');
  await page.getByRole('link', { name: 'Quick payment' }).click();
  await page.waitForURL(new RegExp(`${QUICK}\\?orderId=${containerOrder.id}`));
  await expect(orderBar).toBeVisible();
});

/** The short form: what is already filled in is folded away, and shown when it needs attention. */
test('keeps what is filled in under More details @mobile', async ({ page }, info) => {
  const seed = seedData();
  // A user with an employee, whose name is filled in as Paid by.
  await page.route('**/api/v1/operations/form-defaults', async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { data: Record<string, unknown> };
    const { id, fullName } = seed.employee;
    body.data.paidBy = { id, code: 'EMP-TEST', fullName };
    await route.fulfill({ response, json: body });
  });
  await signIn(page, 'operations', QUICK);
  await settled(page);

  const summary = page.locator('summary');
  await expect(summary).toContainText(`Paid by EMP-TEST · ${seed.employee.fullName}`);
  await expect(summary).toContainText('Quantity 1');
  await expect(summary).toContainText('Direct Shipment');
  for (const label of ['Expense Type', 'Paid to', 'Supplier reference', 'Amount (DJF)']) {
    await expect(page.getByLabel(label)).toBeVisible();
  }
  for (const label of ['Quantity', 'Operation date']) {
    await expect(page.getByLabel(label)).toBeHidden();
  }
  await expect(page.getByRole('combobox', { name: 'Paid by' })).toBeHidden();
  await expectAccessible(page, 'quick payment with the details folded away');
  await expectNoHorizontalOverflow(page, 'quick payment with the details folded away');
  await info.attach('quick payment', {
    body: await page.screenshot({ fullPage: true }),
    contentType: 'image/png',
  });

  // On a desktop Expense Type shares its row, and the form and the total fill the page together.
  if (info.project.name !== 'mobile') {
    const top = async (label: string) => (await page.getByLabel(label).boundingBox())?.y;
    expect(await top('Expense Type')).toBe(await top('Paid to'));
    const right = async (target: ReturnType<Page['locator']>) => {
      const box = await target.boundingBox();
      return (box?.x ?? 0) + (box?.width ?? 0);
    };
    expect(await right(page.getByRole('region', { name: 'Total' }))).toBeCloseTo(
      await right(page.getByRole('form', { name: 'Quick payment' })),
      0,
    );
  }

  // Closed over a wrong value, the details open again when saving finds it.
  await openMoreDetails(page);
  await page.getByLabel('Quantity').fill('0');
  await summary.click();
  await expect(page.getByLabel('Quantity')).toBeHidden();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByLabel('Quantity')).toBeVisible();
  await expect(page.getByLabel('Quantity')).toHaveAttribute('aria-invalid', 'true');
});

test('asks for Free Time only on a Delivery Order', async ({ page }) => {
  await signIn(page, 'operations', `${QUICK}?orderId=${seedData().bulkOrder.id}`);
  await settled(page);
  const type = page.getByLabel('Expense Type');
  await expect(page.getByLabel('Free Time')).toHaveCount(0);
  await type.selectOption({ label: 'Delivery Order' });
  await expect(page.getByLabel('Free Time')).toBeVisible();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Enter the Free Time for a Delivery Order')).toBeVisible();
  await type.selectOption({ label: seedData().expenseType.name });
  await expect(page.getByLabel('Free Time')).toHaveCount(0);
});

test('a retry after a lost answer records the cost once', async ({ page }) => {
  const seed = seedData();
  const reference = `QUICK-RETRY-${String(Date.now())}`;
  await signIn(page, 'operations', `${QUICK}?orderId=${seed.bulkOrder.id}`);
  await settled(page);
  await choosePaidBy(page, seed.employee.fullName);
  await fillCost(page, { reference, quantity: '2', amount: '885', total: 'DJF 1,770' });

  // The API saves the cost, but its answer never reaches the form. The page sends the
  // request itself: in WebKit route.fetch() would send it again without the attached PDF.
  await page.evaluate(() => {
    const send = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const response = await send(input, init);
      if (input !== '/api/v1/operations' || init?.method !== 'POST') return response;
      window.fetch = send;
      throw new TypeError('The answer was lost');
    };
  });
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/v1/operations') && response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  expect((await saved).status()).toBe(201);
  await expect(page.getByText(/the server could not be reached/)).toBeVisible();

  // Changed after the lost answer: refused, with a message that says why.
  await page.getByLabel('Quantity').fill('5');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(/Your earlier attempt was saved/)).toBeVisible();

  await page.getByLabel('Quantity').fill('2');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(`Payment saved on B/L ${seed.bulkOrder.orderNumber}.`)).toBeVisible();
  const matches = await apiData<{ total: number }>(
    page,
    `/operations/reference-matches?reference=${reference}`,
  );
  expect(matches.total).toBe(1);
});
