import { expect, test } from '@playwright/test';
import { json, signIn } from './helpers';

/**
 * Print Labels opens the browser's print window on a laptop.
 *
 * It used to download a PDF instead in two cases a laptop user meets: an item
 * in the batch had no barcode yet, and a touchscreen laptop whose browser
 * reports a coarse pointer with no hover. A label printer on USB can only be
 * chosen in the print window, so neither print could reach it.
 */

const NAMES = [
  '3-Season Jacket — 3XL — Blue — Unisex Long Sleeve',
  '3-Season Jacket — 4XL — Blue — Unisex Long Sleeve',
];

const item = (index: number, barcode: string | null) => ({
  id: `item-${index}`,
  organization_id: 'org-1',
  name: NAMES[index],
  condition: 'good',
  status: 'available',
  tracking_type: 'individual',
  quantity: 1,
  quantity_issued: 0,
  barcode,
  active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
});

for (const touchLaptop of [false, true]) {
  test(`opens the print window for an item with no barcode${touchLaptop ? ' on a touch laptop' : ''}`, async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'Phones and tablets print from the PDF on purpose.');
    await page.addInitScript((coarse) => {
      const counter = window.top as unknown as { labelPrints?: number };
      window.print = () => {
        counter.labelPrints = (counter.labelPrints ?? 0) + 1;
      };
      if (!coarse) return;
      const real = window.matchMedia.bind(window);
      window.matchMedia = (query) => real(query.includes('pointer: coarse') ? 'all' : query);
    }, touchLaptop);
    await signIn(page, { permissions: ['inventory.view', 'inventory.manage'] });

    let assigned = false;
    await page.route('**/api/v1/inventory/items/item-*', (route) =>
      route.fulfill(
        json(route.request().url().endsWith('item-0') ? item(0, 'INV-000048') : item(1, assigned ? 'INV-000049' : null))
      )
    );
    await page.route('**/api/v1/label-printers**', (route) => route.fulfill(json({ printers: [] })));
    await page.route('**/api/v1/inventory/labels/generate**', (route) => {
      assigned = true;
      return route.fulfill({ status: 200, contentType: 'application/pdf', body: '%PDF-1.4' });
    });
    let downloads = 0;
    page.on('download', () => (downloads += 1));

    await page.goto('/inventory/print-labels?ids=item-0,item-1');
    const labels = page.getByTestId('label-sheet-grid');
    await expect(labels.getByText('No barcode value')).toBeVisible();
    await page.getByRole('button', { name: 'Print Labels' }).click();

    await page.getByRole('button', { name: 'Open print dialog' }).click();
    await expect(labels.getByText('INV-000049')).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { labelPrints?: number }).labelPrints)).toBe(1);
    expect(downloads).toBe(0);
  });
}
