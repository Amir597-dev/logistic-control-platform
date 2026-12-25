import { expect, type Locator, type Page, test } from '@playwright/test';

import { expectAccessible, settled, signIn } from './support/fixtures.js';

/**
 * The outcome of an action appears at the top right of the screen, wherever
 * the page is scrolled to, and goes away by itself.
 */
const toasts = (page: Page) => page.getByRole('list', { name: 'Messages' });

async function openNewDepartment(page: Page): Promise<Locator> {
  await signIn(page, 'admin', '/admin/departments?form=new');
  await settled(page);
  const name = page.getByRole('textbox', { name: 'Department name' });
  await expect(name).toBeVisible();
  return name;
}

const failNextSave = (page: Page, url: string, methods: readonly string[]) =>
  page.route(url, (route) =>
    methods.includes(route.request().method()) ? route.abort() : route.continue(),
  );

test('a failure stays readable, can be closed, and a success goes away by itself @mobile', async ({
  page,
}) => {
  test.skip(Boolean(process.env.E2E_BASE_URL), 'creates a department');
  const name = await openNewDepartment(page);
  const save = page.getByRole('button', { name: 'Save', exact: true });

  // An empty form: the message says why nothing was saved, the field keeps its own error.
  await save.click();
  await expect(toasts(page).getByRole('alert')).toContainText('Check the highlighted fields.');

  // The top right corner, below the header.
  const box = await toasts(page).getByRole('listitem').boundingBox();
  const header = await page.getByRole('banner').boundingBox();
  const width = page.viewportSize()?.width ?? 0;
  expect(box && header).toBeTruthy();
  if (box && header) {
    expect(width - (box.x + box.width)).toBeLessThanOrEqual(40);
    expect(box.y).toBeGreaterThanOrEqual(header.y + header.height);
    expect(box.y).toBeLessThan(200);
  }
  await page.waitForTimeout(300);
  await expectAccessible(page, 'a page with a message');
  await toasts(page).getByRole('button', { name: 'Dismiss message' }).click();
  await expect(toasts(page).getByRole('listitem')).toHaveCount(0);

  await name.fill(`Toast ${String(Date.now())}`);
  await failNextSave(page, '**/api/v1/departments', ['POST']);
  await save.click();
  await expect(toasts(page)).toContainText('the server could not be reached');
  await page.unroute('**/api/v1/departments');

  // Trying again replaces the failure with the success, which then goes away.
  await save.click();
  await expect(toasts(page)).toContainText('saved with code');
  await expect(toasts(page)).not.toContainText('could not be reached');
  await expect(toasts(page).getByRole('listitem')).toHaveCount(0, { timeout: 12_000 });
});

test('a message waits while the pointer is on it', async ({ page }) => {
  test.setTimeout(60_000);
  await openNewDepartment(page);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const message = toasts(page).getByRole('listitem');
  await message.hover();
  await page.waitForTimeout(11_500);
  await expect(message).toBeVisible();
  await page.mouse.move(300, 500);
  await expect(message).toHaveCount(0, { timeout: 12_000 });
});

test('a failure inside a dialog is shown above it and can be closed', async ({ page }) => {
  await signIn(page, 'admin', '/admin/user-roles');
  await settled(page);
  const table = page.getByRole('main').getByRole('table');
  await table.getByRole('button', { expanded: false }).first().click();
  await table.locator('th[scope="row"]').getByRole('button').first().click();
  const dialog = page.getByRole('dialog', { name: /^Edit/ });
  await dialog
    .getByRole('button', { name: /^Remove / })
    .first()
    .click();
  await failNextSave(page, '**/api/v1/permissions/**', ['PUT']);
  await dialog.getByRole('button', { name: 'Save permission' }).click();

  await expect(toasts(page).getByRole('alert')).toContainText('could not be reached');
  await toasts(page).getByRole('button', { name: 'Dismiss message' }).click();
  await expect(toasts(page).getByRole('listitem')).toHaveCount(0);
  await expect(dialog).toBeVisible();
});
