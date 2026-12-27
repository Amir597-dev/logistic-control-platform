import { expect, type Locator, type Page, test } from '@playwright/test';

import { settled, signIn } from './support/fixtures.js';
import { seedData } from './support/seed-data.js';

/**
 * Choosing a row opens its detail under the list: the page must move to it,
 * so the user sees what was clicked without scrolling.
 */

// Short enough that the detail starts below the screen even when the list has one row.
const HEIGHT = 420;

/** The detail's title is on screen, and not behind the header. */
async function expectShown(page: Page, title: Locator): Promise<void> {
  await expect(title).toBeVisible();
  await expect(title).toBeInViewport({ ratio: 1 });
  // It is still there once scrolling and loading have ended.
  await settled(page);
  await page.waitForTimeout(600);
  await expect(title).toBeInViewport({ ratio: 1 });
  const covered = await title.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const top = document.elementFromPoint(box.left + 5, box.top + box.height / 2);
    return !(top !== null && (element.contains(top) || top.contains(element)));
  });
  expect(covered, 'the title is not behind the header').toBe(false);
}

/**
 * Back to the top, as a user who scrolls there. The wheel moves only one pixel,
 * to tell the page that the user has taken over; the rest is a jump. Edge keeps
 * animating a long wheel scroll after the top is reached, which would pull the
 * page away from the row clicked next.
 */
async function toTop(page: Page): Promise<void> {
  await page.mouse.move(640, 300);
  await page.mouse.wheel(0, -1);
  await page.evaluate(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  });
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
}

/** Signs in to the API as the admin and creates a record the seed does not have. */
async function create(page: Page, url: string, data: object): Promise<void> {
  const { username, password } = seedData().accounts.admin;
  const origin = new URL(page.url()).origin;
  const login = await page.request.post('/api/v1/auth/login', {
    data: { username, password },
    headers: { Origin: origin },
  });
  const { csrfToken } = ((await login.json()) as { data: { csrfToken: string } }).data;
  const response = await page.request.post(`/api/v1${url}`, {
    data,
    headers: { Origin: origin, 'X-CSRF-Token': csrfToken },
  });
  expect(response.ok(), await response.text()).toBe(true);
}

for (const path of [
  '/orders',
  '/operations',
  '/waybills',
  '/finance/ledger',
  '/finance/invoices',
  '/reports/generated',
  '/reports/order-dashboard',
]) {
  test(`choosing a row on ${path} moves the page to its detail`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: HEIGHT });
    await signIn(page, 'admin', path);
    if (path === '/finance/invoices') {
      test.skip(Boolean(process.env.E2E_BASE_URL), 'issues an invoice');
      await create(page, '/invoices', {
        customerId: seedData().customer.id,
        issueDate: seedData().today,
        lines: [{ description: 'Storage', quantity: '1', unitPriceUsd: '10' }],
      });
      await page.reload();
    }
    if (path === '/reports/generated') {
      await create(page, '/reports/exports', { reportType: 'ORDER_DASHBOARD', parameters: {} });
      await page.reload();
    }
    await settled(page);

    const row = page.getByRole('main').locator('tbody tr').getByRole('button').first();
    const number = (await row.innerText()).trim();
    const title = page.getByRole('main').getByRole('heading', { name: number });
    await row.click();
    await expectShown(page, title);

    // Choosing the row that is already selected moves to the detail again.
    await toTop(page);
    // The reports show the detail beside the list at this width; elsewhere it is below the screen.
    if (!path.startsWith('/reports')) await expect(title).not.toBeInViewport();
    await row.click();
    await expectShown(page, title);
  });
}

// Under 1200 px the detail of these reports is under the list instead of beside it.
for (const path of [
  '/reports/financial/expenses-by-order',
  '/reports/financial/operation-expenses',
]) {
  test(`choosing a row on ${path} moves the page to its detail`, async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: HEIGHT });
    await signIn(page, 'admin', path);
    await settled(page);
    const row = page.getByRole('main').getByRole('radio').first();
    const number = ((await row.getAttribute('aria-label')) ?? '').replace('Select order ', '');
    await row.click();
    await expectShown(page, page.getByRole('main').getByRole('heading', { name: number }));
  });
}

test('opening an address with a selection does not move the page', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: HEIGHT });
  const { id, orderNumber } = seedData().bulkOrder;
  await signIn(page, 'admin');
  await page.goto(`/orders?selected=${id}`);
  await expect(page.getByRole('heading', { name: `Order ${orderNumber}` })).toBeVisible();
  await settled(page);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});
