import { expect, test } from '@playwright/test';

import { expectAccessible, settled, signIn } from './support/fixtures.js';

/** "Clear all" is offered only while the open Filters panel differs from its defaults. */
test('Clear all shows only when a filter is chosen @mobile', async ({ page }) => {
  await signIn(page, 'admin', '/master-data/employees');
  await settled(page);
  await page.getByRole('button', { name: /^Filters/ }).click();

  const panel = page.getByRole('dialog', { name: 'Filters' });
  // Two filters: both start closed.
  const status = panel.getByRole('button', { name: /^Record status/ });
  await expect(status).toHaveAttribute('aria-expanded', 'false');
  await status.click();
  const active = panel.getByRole('radio', { name: 'Active' });
  const clear = panel.getByRole('button', { name: 'Clear all' });
  const apply = panel.getByRole('button', { name: 'Apply filters' });

  // Only the default is selected: nothing to clear.
  await expect(active).toBeChecked();
  await expect(clear).toHaveCount(0);
  await expectAccessible(page, 'the Filters panel without Clear all');
  const before = await apply.boundingBox();

  await panel.getByRole('radio', { name: 'Archived' }).check();
  await expect(clear).toBeVisible();
  // "Apply filters" does not move when "Clear all" appears.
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
  await expect(status).toContainText('Archived');
  await clear.click();
  await apply.click();
  await expect(page).not.toHaveURL(/status=/);
});

test('each filter shows its choices and clears on its own @mobile', async ({ page }) => {
  await signIn(page, 'admin', '/admin/user-roles');
  await settled(page);
  await page.getByRole('button', { name: /^Filters/ }).click();

  const panel = page.getByRole('dialog', { name: 'Filters' });
  const module = panel.getByRole('button', { name: /^Module/ });
  const department = panel.getByRole('button', { name: /^Department/ });
  const show = panel.getByRole('button', { name: /^Show \d+ permissions?$/ });
  const everything = await show.innerText();

  await module.click();
  await panel.getByRole('checkbox', { name: 'Orders' }).check();
  await panel.getByRole('checkbox', { name: 'Finance' }).check();
  await expect(module).toContainText('Orders, Finance');
  // The button counts the draft before it is applied.
  await expect(show).not.toHaveText(everything);
  await department.click();
  await panel.getByRole('group', { name: 'Department' }).getByRole('checkbox').first().check();
  await expectAccessible(page, 'the Filters panel with choices');
  // Only the list of filters scrolls, never the panel around it.
  expect(
    await panel.evaluate((dialog) => {
      const scrolling = [dialog, ...Array.from(dialog.querySelectorAll('*'))].filter(
        (element) =>
          element.scrollHeight > element.clientHeight &&
          ['auto', 'scroll'].includes(getComputedStyle(element).overflowY),
      );
      return { count: scrolling.length, panelOverflow: dialog.scrollHeight - dialog.clientHeight };
    }),
  ).toEqual({ count: 1, panelOverflow: 0 });
  await expect(show).toBeInViewport({ ratio: 1 });

  await panel.getByRole('button', { name: 'Clear Department' }).click();
  await expect(department).toBeFocused();
  await expect(module).toContainText('Orders, Finance');

  await show.click();
  await expect(panel).toBeHidden();
  await expect(page).toHaveURL(/module=orders(,|%2C)finance/);

  // Closing without applying discards the draft.
  await page.getByRole('button', { name: /^Filters/ }).click();
  await panel.getByRole('button', { name: 'Clear all' }).click();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(page).toHaveURL(/module=/);
});

test('the audit log filters by several record types and keeps record links', async ({ page }) => {
  await signIn(page, 'admin', '/admin/audit?entityType=ledger-transaction');
  await settled(page);
  const chips = page.getByRole('group', { name: 'Applied filters' });
  await expect(chips).toContainText('Record type: Ledger transaction');

  await page.getByRole('button', { name: /^Filters/ }).click();
  const panel = page.getByRole('dialog', { name: 'Filters' });
  await panel.getByRole('button', { name: /^Record type/ }).click();
  await panel.getByRole('searchbox', { name: 'Search Record type' }).fill('order');
  await panel.getByRole('checkbox', { name: 'Order', exact: true }).check();
  const filtered = page.waitForResponse((response) =>
    /audit-events\?.*entityType=ledger-transaction(,|%2C)order(&|$)/.test(response.url()),
  );
  await panel.getByRole('button', { name: 'Apply filters' }).click();

  expect((await filtered).status()).toBe(200);
  await expect(page).toHaveURL(/entityType=ledger-transaction(,|%2C)order/);
  await expect(chips).toContainText('Record type: Order');
});

test('the audit log offers usernames and actions to choose from', async ({ page }) => {
  // A link with the beginning of an action keeps working.
  await signIn(page, 'admin', '/admin/audit?action=auth.');
  await settled(page);
  const chips = page.getByRole('group', { name: 'Applied filters' });
  await expect(chips).toContainText('Action: auth.');
  await expect(page.getByRole('cell', { name: 'Signed in', exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Clear all' }).click();
  await expect(chips).toHaveCount(0);

  await page.getByRole('button', { name: /^Filters/ }).click();
  const panel = page.getByRole('dialog', { name: 'Filters' });
  await panel.getByRole('button', { name: /^Username/ }).click();
  const username = panel.getByRole('group', { name: 'Username' }).getByRole('checkbox').first();
  await username.check();
  await panel.getByRole('button', { name: /^Action/ }).click();
  const search = panel.getByRole('searchbox', { name: 'Search Action' });
  await search.fill('signed');
  await panel.getByRole('checkbox', { name: 'Signed in' }).check();
  // The code in the table finds the action too.
  await search.fill('auth.logout');
  await panel.getByRole('checkbox', { name: 'Signed out' }).check();
  await expectAccessible(page, 'the audit log Filters panel');

  const filtered = page.waitForResponse((response) =>
    /audit-events\?.*action=auth\.login\.succeeded(,|%2C)auth\.logout/.test(response.url()),
  );
  await panel.getByRole('button', { name: 'Apply filters' }).click();
  expect((await filtered).status()).toBe(200);
  await expect(chips).toContainText('Username: ');
  await expect(chips).toContainText('Action: Signed out');
});
