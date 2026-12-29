import { expect, test } from '@playwright/test';

import { expectAccessible, expectNoHorizontalOverflow, signIn } from './support/fixtures.js';
import { seedData } from './support/seed-data.js';

test('a customer is saved without typing initials; the system generates them @mobile', async ({
  page,
}) => {
  const run = Date.now().toString(36);
  await signIn(page, 'admin', '/master-data/customers');
  const main = page.getByRole('main');
  await main
    .getByRole('button', { name: 'New customer', exact: true })
    .or(main.getByRole('link', { name: 'New customer', exact: true }))
    .click();

  await page.getByLabel(/^Customer name/).fill('Selam Girma');
  const companyName = `E2E Quartz Zenith ${run}`;
  await page.getByLabel(/^Company name/).fill(companyName);
  await expect(main.locator('form').getByText(/initials/i)).toHaveCount(0);
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  // The form closes and the new customer is in the list.
  await expect(main.getByRole('heading', { name: 'New customer' })).toHaveCount(0);
  await expect(main.getByText(companyName).first()).toBeVisible();
  const response = await page.request.get(
    `/api/v1/customers?search=${encodeURIComponent(companyName)}`,
  );
  const { data } = (await response.json()) as { data: { initials: string }[] };
  expect(data).toHaveLength(1);
  expect(data[0]?.initials).toMatch(/^E[A-Z]{1,4}$/);
});

test('admin forms close after a new record is saved, and stay open when it is refused', async ({
  page,
}) => {
  const run = Date.now().toString(36);
  const main = page.getByRole('main');
  const save = main.getByRole('button', { name: 'Save', exact: true });
  const heading = main.getByRole('heading', { name: 'New department' });
  const name = main.locator('form').getByLabel(/name/i);
  await signIn(page, 'admin', '/admin/departments?form=new');

  await name.fill(`E2E Desk ${run}`);
  await save.click();
  await expect(heading).toHaveCount(0);
  await expect(main.getByText(`E2E Desk ${run}`).first()).toBeVisible();

  // Opened again it starts empty; the same name is refused and stays in the form.
  await main
    .getByRole('button', { name: 'New department', exact: true })
    .or(main.getByRole('link', { name: 'New department', exact: true }))
    .click();
  await expect(name).toHaveValue('');
  await name.fill(`E2E Desk ${run}`);
  await save.click();
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(heading).toBeVisible();
  await expect(name).toHaveValue(`E2E Desk ${run}`);
});

test('company details offer "Discard changes" only while something is changed', async ({
  page,
}) => {
  await signIn(page, 'admin', '/admin/company');
  const panel = page.getByRole('region', { name: 'Company details' });
  const address = panel.getByLabel('Address');
  const discard = panel.getByRole('button', { name: 'Discard changes' });
  await expect(address).toBeVisible();
  const before = await address.inputValue();
  await expect(discard).toHaveCount(0);

  await address.fill(`${before} changed`);
  await discard.click();
  await expect(address).toHaveValue(before);
  await expect(discard).toHaveCount(0);

  // Typing the old value back counts as no change.
  await address.fill(`${before} changed`);
  await expect(discard).toBeVisible();
  await address.fill(before);
  await expect(discard).toHaveCount(0);
});

test('the user form keeps account details apart from security actions @mobile', async ({
  page,
}) => {
  const { username } = seedData().accounts.operations;
  await signIn(page, 'admin', `/admin/users?search=${encodeURIComponent(username)}`);
  const main = page.getByRole('main');
  await main.getByRole('button', { name: username, exact: true }).click();

  const details = main.getByRole('form', { name: 'Account details' });
  const security = main.getByRole('region', { name: 'Access and security' });
  await expect(details.getByRole('combobox', { name: 'Employee' })).toBeVisible();
  await expect(details.getByRole('button', { name: 'Update' })).toBeVisible();
  for (const action of ['Reset password', 'Sign out everywhere', 'Disable']) {
    await expect(security.getByRole('button', { name: action })).toBeVisible();
  }

  // The password field appears only when it is needed.
  await expect(security.getByLabel('Temporary password')).toHaveCount(0);
  await security.getByRole('button', { name: 'Reset password' }).click();
  await security.getByRole('button', { name: 'Generate password' }).click();
  await expect(security.getByLabel('Temporary password')).not.toHaveValue('');
  await expectAccessible(page, 'the user form');
  await expectNoHorizontalOverflow(page, 'the user form');
  await security.getByRole('button', { name: 'Cancel' }).click();
  await expect(security.getByLabel('Temporary password')).toHaveCount(0);

  // An action that reloads the form asks before unsaved details are lost.
  await details.getByLabel('Display name').fill('Changed name');
  await security.getByRole('button', { name: 'Disable' }).click();
  await expect(page.getByRole('dialog', { name: /Discard/ })).toBeVisible();
});
