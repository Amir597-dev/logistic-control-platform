import { expect, type Page, test } from '@playwright/test';

import { settled, signIn } from './support/fixtures.js';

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
