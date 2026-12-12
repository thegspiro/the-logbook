import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8AD — "Why Your Reorder Alert Never Fired".
 *
 * On a phone, as a quartermaster (inventory.manage). The items list opens as
 * the low-stock alert email links it (?low_stock=true, asserted to reach the
 * API). Burn Sheets still carries a stale quantity of 30 from the day it was
 * created, but reads 0 in-date lots: its Stock Lots tab holds twelve units,
 * all expired. Editing it shows the quantity as the lot total rather than a
 * field to type into, beside the reorder point.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const item = (id: string, name: string, quantity: number, lotStock: number) => ({
  id,
  organization_id: 'org-1',
  name,
  barcode: `INV-${id.slice(-3)}`,
  status: 'available',
  condition: 'good',
  quantity,
  quantity_issued: 0,
  lot_stock: lotStock,
  is_lot_stocked: true,
  reorder_point: 10,
  unit_of_measure: 'each',
  tracking_type: 'pool',
  item_type: 'consumable',
  category_id: 'cat-supply',
  location_id: 'loc-supply',
  storage_location: 'Supply Room',
  is_active: true,
  created_at: '2025-03-01T12:00:00Z',
  updated_at: '2026-11-20T12:00:00Z',
});

const BURN = item('item-201', 'Burn Sheets', 30, 0);
const GLOVES = item('item-202', 'Nitrile Gloves, Large', 0, 4);
const LOW = [BURN, GLOVES];

const lot = (id: string, lot_number: string, quantity: number, expiration_date: string, received_date: string) => ({
  id,
  organization_id: 'org-1',
  inventory_item_id: BURN.id,
  lot_number,
  quantity,
  expiration_date,
  received_date,
  notes: null,
  created_at: `${received_date}T12:00:00Z`,
  updated_at: `${received_date}T12:00:00Z`,
});
const LOTS = [
  lot('lot-1', 'BS-1840', 4, '2026-11-15', '2024-11-02'),
  lot('lot-2', 'BS-2291', 8, '2026-09-30', '2024-10-01'),
];

const lowStockQueries: string[] = [];

async function mockInventory(page: Page) {
  await page.route('**/api/v1/inventory/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/history')) return json(route, { events: [] });
    return /\/(colors|label-setups|maintenance|exposures?)$/.test(path) ? json(route, []) : json(route, {});
  });
  await page.route('**/api/v1/locations**', (route) =>
    json(route, [{ id: 'loc-supply', organization_id: 'org-1', name: 'Supply Room', is_active: true }])
  );
  await page.route('**/api/v1/label-printers**', (route) => json(route, { printers: [] }));
  await page.route('**/api/v1/inventory/categories**', (route) =>
    json(route, [{ id: 'cat-supply', organization_id: 'org-1', name: 'Station Supplies', item_type: 'consumable' }])
  );
  await page.route('**/api/v1/inventory/storage-areas**', (route) => json(route, []));
  await page.route('**/api/v1/inventory/summary', (route) =>
    json(route, {
      total_items: 2,
      items_by_status: { available: 2 },
      items_by_condition: { good: 2 },
      items_by_type: { consumable: 2 },
      active_items: 2,
    })
  );
  await page.route('**/api/v1/inventory/summary/by-location', (route) =>
    json(route, [
      { location_id: 'loc-supply', location_name: 'Supply Room', item_count: 2, total_quantity: 4, total_value: 0 },
    ])
  );
  await page.route('**/api/v1/inventory/items?**', (route) => {
    const q = new URL(route.request().url()).searchParams;
    if (q.get('low_stock') === 'true') lowStockQueries.push(q.toString());
    return json(route, { items: LOW, total: LOW.length, skip: 0, limit: Number(q.get('limit') ?? 50) });
  });
  await page.route('**/api/v1/inventory/items/*', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop();
    const found = LOW.find((i) => i.id === id);
    return found ? json(route, found) : json(route, { detail: 'Not found' }, 404);
  });
  await page.route('**/api/v1/inventory/items/*/lots', (route) => json(route, LOTS));
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ad-reorder-alert', async ({ page }) => {
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, { permissions: ['inventory.view', 'inventory.manage'] });
  await mockInventory(page);
  await page.goto('/inventory?low_stock=true');
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();

  await recordShots(page, '8ad-reorder-alert', async (shot) => {
    await shot('low', async () => {
      await seen(page.getByText('Showing only items at or below their reorder point.')).waitFor();
      if (lowStockQueries.length === 0) throw new Error('the list did not ask for low-stock items');
      await page.waitForTimeout(2500);
      const burn = seen(page.getByText('Burn Sheets', { exact: true }));
      await centre(page, burn);
      await seen(page.getByText('in-date lots')).waitFor();
      await page.waitForTimeout(3500);
    });
    await shot('lots', async () => {
      await tap(page, seen(page.getByText('Burn Sheets', { exact: true })));
      await page.waitForURL(/\/inventory\/items\/item-201/);
      await settle(page);
      const tab = seen(
        page.getByRole('tab', { name: 'Stock Lots' }).or(page.getByRole('button', { name: 'Stock Lots' }))
      );
      await centre(page, tab);
      await page.waitForTimeout(800);
      await tap(page, tab);
      await seen(page.getByText('12 expired', { exact: false })).waitFor();
      await centre(page, seen(page.getByText('BS-2291', { exact: false })));
      await page.waitForTimeout(4000);
    });
    await shot('edit', async () => {
      const edit = seen(page.getByRole('button', { name: 'Edit' }));
      await centre(page, edit);
      await tap(page, edit);
      const fromLots = seen(page.getByText('0 from stock lots', { exact: false }));
      await fromLots.waitFor();
      await centre(page, fromLots);
      await seen(page.locator('#item-reorder_point')).waitFor();
      await page.waitForTimeout(4500);
    });
  });
});
