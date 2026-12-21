import { expect, test } from '@playwright/test';
import { json, signIn } from './helpers';

/**
 * The pin is reachable wherever the items list shows as cards.
 *
 * The list is `rwd-table-xwide`, so it becomes cards whenever its card is
 * under 78rem: every phone, every tablet, and a laptop up to about 1440px. In
 * card mode a cell with no `data-label` is hidden, and the pin sat in one, so
 * nobody on those screens could pin or unpin an item (the arrows that reorder
 * pins live in their own labelled cell and stayed). jsdom applies no CSS, so
 * only a browser can see this.
 */

const VIEWPORTS = [
  { name: 'iPhone 390x844', width: 390, height: 844 },
  { name: 'iPad 820x1180', width: 820, height: 1180 },
  { name: 'laptop 1366x768', width: 1366, height: 768 },
];

const ITEMS = ['Duty Belt', 'Exam Gloves'].map((name, i) => ({
  id: `item-${i}`,
  organization_id: 'org-1',
  name,
  category_id: 'cat-1',
  condition: 'good',
  status: 'available',
  tracking_type: 'pool',
  quantity: 5,
  quantity_issued: 0,
  active: true,
  pin_position: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}));

for (const viewport of VIEWPORTS) {
  test(`offers the pin on the items list at ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await signIn(page, { permissions: ['inventory.view', 'inventory.manage'] });
    await page.route('**/api/v1/inventory/categories**', (route) => route.fulfill(json([])));
    await page.route('**/api/v1/inventory/items**', (route) =>
      route.fulfill(json({ items: ITEMS, total: ITEMS.length }))
    );
    await page.route('**/api/v1/inventory/items/colors**', (route) => route.fulfill(json([])));
    await page.route('**/api/v1/inventory/summary/by-location**', (route) => route.fulfill(json([])));
    let pinned = '';
    await page.route('**/api/v1/inventory/items/*/pin', (route) => {
      pinned = new URL(route.request().url()).pathname;
      return route.fulfill(json({}));
    });

    await page.goto('/inventory/admin/items');

    const pin = page.getByRole('button', { name: 'Pin Duty Belt' });
    await expect(pin).toBeVisible();
    await pin.click();
    await expect.poll(() => pinned).toBe('/api/v1/inventory/items/item-0/pin');
  });
}
