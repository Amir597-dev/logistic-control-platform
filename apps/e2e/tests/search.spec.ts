import { expect, type Page, test } from '@playwright/test';

import {
  expectAccessible,
  expectNoHorizontalOverflow,
  settled,
  signIn,
} from './support/fixtures.js';
import { seedData } from './support/seed-data.js';

/** Makes every client-side page update slow, so typing continues while one is on its way. */
async function slowPageUpdates(page: Page): Promise<void> {
  await page.route('**/*', async (route) => {
    if (route.request().headers().rsc) {
      await new Promise((resolve) => setTimeout(resolve, 800));
    }
    await route.continue().catch(() => undefined);
  });
}

const searchParam = (page: Page) => new URL(page.url()).searchParams.get('search') ?? '';

for (const path of ['/master-data/customers', '/reports/generated']) {
  test(`the search box on ${path} keeps what is typed while results load`, async ({ page }) => {
    await signIn(page, 'admin', path);
    await settled(page);
    await slowPageUpdates(page);
    const box = page.getByRole('main').getByRole('searchbox');

    // Slower than the pause that applies the search, faster than the page update.
    await box.pressSequentially('sample', { delay: 450 });
    await expect(box).toHaveValue('sample');
    await expect.poll(() => searchParam(page)).toBe('sample');
    await expect(box).toHaveValue('sample');

    for (let count = 0; count < 3; count += 1) {
      await box.press('Backspace', { delay: 0 });
      await page.waitForTimeout(450);
    }
    await expect(box).toHaveValue('sam');
    await expect.poll(() => searchParam(page)).toBe('sam');
    await expect(box).toHaveValue('sam');
  });
}

test('the search box follows the address when it changes elsewhere', async ({ page }) => {
  await signIn(page, 'admin', '/master-data/customers');
  await settled(page);
  const box = page.getByRole('main').getByRole('searchbox');
  await box.fill('sample');
  await expect.poll(() => searchParam(page)).toBe('sample');

  await page.getByRole('main').getByRole('link', { name: 'Customers', exact: true }).click();
  await expect(box).toHaveValue('');
  await page.goBack();
  await expect(box).toHaveValue('sample');
});

test('the order list finds a container number written without its dashes', async ({ page }) => {
  const { containerOrder } = seedData();
  await signIn(page, 'operations', '/orders');
  await settled(page);
  await page
    .getByRole('main')
    .getByRole('searchbox', { name: /container/ })
    .fill(containerOrder.containerNumber.replaceAll('-', ''));
  await expect(page.getByText('1 order', { exact: true })).toBeVisible();
  await expect(page.getByRole('main')).toContainText(containerOrder.orderNumber);
});

for (const [role, path, label] of [
  ['operations', '/operations/new', 'Order'],
  ['operations', '/operations/quick', 'Order'],
  ['finance', '/finance/expenses/new', 'Related order'],
] as const) {
  test(`the order picker on ${path} finds a container and shows its number @mobile`, async ({
    page,
  }) => {
    const { containerOrder } = seedData();
    await signIn(page, role, path);
    await settled(page);
    const picker = page.getByRole('combobox', { name: label });
    await picker.fill(containerOrder.containerNumber.replaceAll('-', '').toLowerCase());
    const option = page.getByRole('option', { name: containerOrder.orderNumber });
    await expect(option).toContainText(`Container ${containerOrder.containerNumber}`);
    // Choosing the box may scroll the page; axe then measures links half under the header.
    await page.evaluate(() => {
      window.scrollTo(0, 0);
    });
    await expect(option).toBeVisible();
    await expectAccessible(page, `${path} with matches`);
    await expectNoHorizontalOverflow(page, `${path} with matches`);

    await option.click();
    // The form shows the order; the matched container only explains the match.
    if (role === 'operations') {
      await expect(
        page.getByRole('region', { name: `Order ${containerOrder.orderNumber}` }),
      ).toBeVisible();
    } else {
      await expect(picker).toHaveValue(new RegExp(`^${containerOrder.orderNumber}`));
      await expect(picker).not.toHaveValue(/Container/);
    }
  });
}
