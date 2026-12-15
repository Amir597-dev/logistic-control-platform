import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

import { type Role, seedData } from './seed-data.js';

/** WCAG 2.2 AA (spec 8.5 and 11): the axe rule tags up to that level. */
export const WCAG_22_AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** Signs in through the login form, as a user would, and waits for the dashboard. */
export async function signIn(page: Page, role: Role, next = '/'): Promise<void> {
  const account = seedData().accounts[role];
  await page.goto(`/login${next === '/' ? '' : `?next=${encodeURIComponent(next)}`}`);
  await page.getByLabel('User Name').fill(account.username);
  await page.getByLabel('Password', { exact: true }).fill(account.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
  await expect(page.getByRole('button', { name: /Open account menu/ })).toBeVisible();
}

export async function signOut(page: Page): Promise<void> {
  await page.getByRole('button', { name: /Open account menu/ }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await page.waitForURL(/\/login/);
}

/** The page's main heading has rendered and no loading indicator is left. */
export async function settled(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 15_000 });
}

/** Runs axe on the current page and fails with a readable list of violations. */
export async function expectAccessible(page: Page, context: string): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_22_AA).analyze();
  const violations = results.violations.map(
    (violation) =>
      `${violation.id} (${violation.impact ?? 'n/a'}): ${violation.help} — ${violation.nodes
        .slice(0, 3)
        .map((node) => node.target.join(' '))
        .join(' | ')}`,
  );
  expect.soft(violations, `axe violations on ${context}`).toEqual([]);
}

/** Spec 11 "Responsive layouts": nothing wider than the viewport. */
export async function expectNoHorizontalOverflow(page: Page, context: string): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect.soft(overflow, `horizontal overflow on ${context}`).toBeLessThanOrEqual(1);
}

/**
 * Matches a USD amount as the screens print it: grouped thousands, and the
 * cents optional when the amount is whole ("USD 630" or "USD 630.00").
 */
export function usdText(amount: number): RegExp {
  const [whole = '0', cents = '00'] = amount.toFixed(2).split('.');
  const grouped = Number(whole).toLocaleString('en-US');
  const tail = cents === '00' ? '(\\.00)?' : `\\.${cents}`;
  return new RegExp(`USD ${grouped}${tail}(?!\\d)`);
}

/** A small valid PDF for upload fields. */
export function samplePdf(name = 'invoice.pdf'): {
  name: string;
  mimeType: string;
  buffer: Buffer;
} {
  return {
    name,
    mimeType: 'application/pdf',
    buffer: Buffer.from(`%PDF-1.7\n% ${name} ${String(Date.now())}\n%%EOF\n`),
  };
}
