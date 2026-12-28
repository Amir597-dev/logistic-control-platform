import { expect, type Page, test } from '@playwright/test';

import { expectNoHorizontalOverflow, settled, signIn } from './support/fixtures.js';
import { seedData } from './support/seed-data.js';

/**
 * Order detail: two columns on desktop (charges and history beside the order),
 * one column in reading order below 1200 px. "Edit order" is shown once.
 */
async function box(page: Page, heading: RegExp) {
  const found = await page.getByRole('heading', { level: 2, name: heading }).boundingBox();
  if (!found) throw new Error(`No box for heading ${String(heading)}`);
  return found;
}

for (const kind of ['bulkOrder', 'containerOrder'] as const) {
  test(`the ${kind} detail uses both sides on desktop and one column below`, async ({
    page,
  }, info) => {
    const url = `/orders/${seedData()[kind].id}`;
    await signIn(page, 'operations');

    for (const width of [1440, 1366, 1200]) {
      await page.setViewportSize({ width, height: 768 });
      await page.goto(url);
      await settled(page);
      const order = await box(page, /^Order information/);
      const charges = await box(page, /^Automatic charges/);
      const history = await box(page, /^Status history/);
      expect(charges.x).toBeGreaterThan(order.x + order.width);
      expect(Math.abs(charges.y - order.y)).toBeLessThan(8);
      expect(Math.abs(history.x - charges.x)).toBeLessThan(2);
      const edit = page.getByRole('link', { name: 'Edit order' });
      await expect(edit).toHaveCount(1);
      await expect(edit).toBeInViewport();
      await expectNoHorizontalOverflow(page, url);
      await info.attach(`${kind}-${String(width)}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
    }

    for (const width of [1199, 768, 360]) {
      await page.setViewportSize({ width, height: 780 });
      await page.goto(url);
      await settled(page);
      const tops: number[] = [];
      for (const heading of [
        /^Order information/,
        /^Shipment progress/,
        ...(kind === 'containerOrder' ? [/^Container details/] : []),
        /^Automatic charges/,
        /^Operations/,
        /^Waybills/,
        /^Status history/,
      ]) {
        tops.push((await box(page, heading)).y);
      }
      expect(tops).toEqual([...tops].sort((a, b) => a - b));
      const edit = page.getByRole('link', { name: 'Edit order' });
      await expect(edit).toHaveCount(1);
      expect((await edit.boundingBox())?.y).toBeGreaterThan(tops.at(-1) ?? 0);
      await expectNoHorizontalOverflow(page, url);
      await info.attach(`${kind}-${String(width)}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
    }
  });
}
