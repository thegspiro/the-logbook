import { test, expect, type Page } from '@playwright/test';

import { TEST_USER, signIn } from './helpers';

/**
 * The buttons in the evaluation pages' header. On a phone every row of them
 * fills the header's width — one button alone, or two sharing the row, as
 * `page-header-actions` lays them out — so the buttons read as one block.
 * Before, each kept its own width and "New review period" sat beside nothing,
 * shorter than "New template" under it. From `sm` up they return to their own
 * width, side by side. jsdom lays nothing out, so only a browser can measure
 * this.
 *
 * The phone check asserts rows, not equal widths: how many buttons share a
 * row depends on how much room the header has, and on WebKit's wider text.
 * Equal widths held on the conduct page only while a doubled page gutter
 * squeezed its three buttons into a column of one.
 */

const PERMISSIONS = [
  ...TEST_USER.permissions,
  'evaluations.manage',
  'evaluations.configure',
  'evaluations.conduct',
  'evaluations.view_all',
];

// Templates & periods is drawn by the Administration header and the conduct
// page by the section header; both lay their buttons out the same way.
const PAGES = [
  { path: '/reports/evaluations', buttons: ['New review period', 'New template'] },
  { path: '/reports/evaluations/conduct', buttons: ['Draft a review period', 'New evaluation'] },
];

async function widths(page: Page, names: string[]): Promise<number[]> {
  return Promise.all(
    names.map(async (name) => {
      const button = page.getByRole('button', { name, exact: true }).first();
      await expect(button).toBeVisible();
      const box = await button.boundingBox();
      return Math.round(box?.width ?? 0);
    })
  );
}

for (const { path, buttons } of PAGES) {
  test.describe(path, () => {
    for (const width of [320, 390]) {
      test(`every row of header buttons fills the header on a ${width}px phone`, async ({ page }) => {
        await page.setViewportSize({ width, height: 844 });
        await signIn(page, { permissions: PERMISSIONS });
        await page.goto(path);

        const [first, second] = await widths(page, buttons);
        expect(first).toBeGreaterThan(0);
        expect(second).toBeGreaterThan(0);

        const area = page.locator('.page-header-actions').first();
        const rows = await area.evaluate((element) => {
          const box = element.getBoundingClientRect();
          const byRow = new Map<number, { left: number; right: number }>();
          for (const child of Array.from(element.querySelectorAll(':scope > :is(button, a)'))) {
            const r = child.getBoundingClientRect();
            if (r.width === 0) continue;
            const key = Math.round(r.top);
            const row = byRow.get(key) ?? { left: Infinity, right: -Infinity };
            byRow.set(key, { left: Math.min(row.left, r.left), right: Math.max(row.right, r.right) });
          }
          return { left: box.left, right: box.right, rows: [...byRow.values()] };
        });
        expect(rows.rows.length).toBeGreaterThan(0);
        for (const row of rows.rows) {
          expect(Math.abs(row.left - rows.left)).toBeLessThanOrEqual(1);
          expect(Math.abs(row.right - rows.right)).toBeLessThanOrEqual(1);
        }
      });
    }

    test('header buttons keep their own width beside each other on a laptop', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await signIn(page, { permissions: PERMISSIONS });
      await page.goto(path);

      const [first, second] = await widths(page, buttons);
      expect(first).not.toBe(second);
      // Side by side: the second starts above where the first ends. Their tops
      // need not match to the pixel — a primary and a secondary button differ
      // by a border.
      const [a, b] = await Promise.all(
        buttons.map((name) => page.getByRole('button', { name, exact: true }).first().boundingBox())
      );
      expect(a).not.toBeNull();
      expect(b).not.toBeNull();
      expect(b?.y ?? Infinity).toBeLessThan((a?.y ?? 0) + (a?.height ?? 0));
      expect(b?.x ?? 0).toBeGreaterThan(a?.x ?? 0);
    });
  });
}
