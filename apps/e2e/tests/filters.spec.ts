import { expect, test } from '@playwright/test';

import { expectAccessible, settled, signIn } from './support/fixtures.js';

/** "Clear" is offered only while the open Filters panel differs from its defaults. */
test('Clear shows only when a filter is chosen @mobile', async ({ page }) => {
  await signIn(page, 'admin', '/master-data/employees');
  await settled(page);
  await page.getByRole('button', { name: /^Filters/ }).click();

  const panel = page.getByRole('dialog', { name: /^Filter/ });
  const active = panel.getByRole('radio', { name: 'Active' });
  const clear = panel.getByRole('button', { name: 'Clear', exact: true });
  const apply = panel.getByRole('button', { name: 'Apply filters' });

  // Only the default is selected: nothing to clear.
  await expect(active).toBeChecked();
  await expect(clear).toHaveCount(0);
  await expectAccessible(page, 'the Filters panel without Clear');
  const before = await apply.boundingBox();

  await panel.getByRole('radio', { name: 'Archived' }).check();
  await expect(clear).toBeVisible();
  // "Apply filters" does not move when "Clear" appears.
  expect(await apply.boundingBox()).toEqual(before);

  await clear.click();
  await expect(active).toBeChecked();
  await expect(clear).toHaveCount(0);
  await expect(apply).toBeFocused();

  // An applied filter can be cleared when the panel is opened again.
  await panel.getByRole('radio', { name: 'Archived' }).check();
  await apply.click();
  await expect(page).toHaveURL(/status=archived/);
  await page.getByRole('button', { name: /^Filters/ }).click();
  await clear.click();
  await apply.click();
  await expect(page).not.toHaveURL(/status=/);
});
