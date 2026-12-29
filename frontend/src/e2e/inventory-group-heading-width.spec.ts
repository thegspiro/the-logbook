import { expect, test } from '@playwright/test';
import { json, signIn } from './helpers';

/**
 * A group heading on the items list spans its card's whole width.
 *
 * The list is `rwd-table-xwide`. Between a 30rem and a 78rem card — a tablet,
 * or a laptop up to about 1440px — each row is a grid of 10rem fields, and only
 * the `rwd-table-lead` cell spans it. The heading is a `<th scope="rowgroup">`,
 * which the grid's lead rule did not reach, so it sat in the first 10rem field
 * and wrapped a category name such as "Self-Contained Breathing Apparatus" over
 * several lines beside an empty row. jsdom applies no CSS, so only a browser
 * can see this.
 */

const VIEWPORTS = [
  { name: 'iPad 820x1180', width: 820, height: 1180 },
  { name: 'laptop 1366x768', width: 1366, height: 768 },
];

const CATEGORY = {
  id: 'cat-1',
  organization_id: 'org-1',
  name: 'Self-Contained Breathing Apparatus',
  item_type: 'equipment',
  requires_assignment: false,
  requires_serial_number: false,
  requires_maintenance: false,
  nfpa_tracking_enabled: false,
  active: true,
};

const ITEMS = ['Air Cylinder', 'Face Piece'].map((name, i) => ({
  id: `item-${i}`,
  organization_id: 'org-1',
  name,
  category_id: 'cat-1',
  group_key: 'cat-1',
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

const GROUPS = [{ key: 'cat-1', label: CATEGORY.name, available_count: 2, unavailable_count: 0 }];

for (const viewport of VIEWPORTS) {
  test(`spans the group heading across the card at ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await signIn(page, { permissions: ['inventory.view', 'inventory.manage'] });
    await page.route('**/api/v1/inventory/categories**', (route) => route.fulfill(json([CATEGORY])));
    await page.route('**/api/v1/inventory/items**', (route) => {
      const grouped = route.request().url().includes('group_by=');
      return route.fulfill(json({ items: ITEMS, total: ITEMS.length, groups: grouped ? GROUPS : [] }));
    });
    await page.route('**/api/v1/inventory/items/colors**', (route) => route.fulfill(json([])));
    await page.route('**/api/v1/inventory/summary/by-location**', (route) => route.fulfill(json([])));

    await page.goto('/inventory/admin/items');
    await page.getByLabel('Group by:').selectOption('category');

    const heading = page.locator('th[scope="rowgroup"]').first();
    await expect(heading).toBeVisible();
    const row = heading.locator('xpath=..');
    const headingBox = await heading.boundingBox();
    const rowBox = await row.boundingBox();
    expect(headingBox).not.toBeNull();
    expect(rowBox).not.toBeNull();
    // The row's own padding is the only room the heading may leave.
    expect(headingBox?.width ?? 0).toBeGreaterThan((rowBox?.width ?? 0) - 40);
  });
}
