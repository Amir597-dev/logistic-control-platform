import { expect, test } from '@playwright/test';

import {
  expectAccessible,
  expectNoHorizontalOverflow,
  settled,
  signIn,
} from './support/fixtures.js';
import { seedData } from './support/seed-data.js';

/** The customer's telephone on the waybill form and the waybill, also at 360 px. */
test('the waybill shows the telephone beside the customer @mobile', async ({ page }) => {
  const { customer, waybill } = seedData();
  await signIn(page, 'operations', `/waybills/${waybill.id}`);
  await settled(page);
  await expect(page.getByText(`Telephone: ${customer.telephone}`)).toBeVisible();
  const paper = page.getByRole('article', { name: `Waybill ${waybill.waybillNumber}, revision 1` });
  await expect(paper).toContainText(`Telephone:${customer.telephone}`);
  await expectAccessible(page, 'waybill detail');
  await expectNoHorizontalOverflow(page, 'waybill detail');
});

test('the form shows the telephone, without a warning @mobile', async ({ page }) => {
  const { bulkOrder, customer } = seedData();
  await signIn(page, 'operations', `/waybills/new?orderId=${bulkOrder.id}`);
  await settled(page);
  await expect(page.getByLabel(`Shipment of order ${bulkOrder.orderNumber}`)).toContainText(
    `Customer telephone:${customer.telephone}`,
  );
  await expect(page.getByText(/has no telephone number/)).toHaveCount(0);
});

test('the form warns about a missing telephone and does not block @mobile', async ({ page }) => {
  const { noTelephoneOrder } = seedData();
  await signIn(page, 'operations', `/waybills/new?orderId=${noTelephoneOrder.id}`);
  await settled(page);
  await expect(page.getByLabel(`Shipment of order ${noTelephoneOrder.orderNumber}`)).toContainText(
    'Customer telephone:—',
  );
  await expect(
    page.getByText(`${noTelephoneOrder.companyName} has no telephone number`),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Commit waybill' }).first()).toBeEnabled();
  await expectAccessible(page, 'new waybill without a telephone');
  await expectNoHorizontalOverflow(page, 'new waybill without a telephone');
});
