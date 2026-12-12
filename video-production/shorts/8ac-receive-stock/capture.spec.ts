import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8AC — "Log a Whole Delivery in One Screen".
 *
 * On a phone, as a quartermaster (inventory.manage). Receive Stock opens from
 * the items page's quick actions; four lines are filled through the item search, each with a
 * lot number, an expiry and a quantity. The fourth is left at 0, and the
 * dialog refuses the whole delivery on that line with nothing sent (asserted).
 * Fixed, Receive 4 lots posts every line in one request with the one
 * received date (asserted).
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const item = (id: string, name: string, quantity: number) => ({
  id,
  organization_id: 'org-1',
  name,
  barcode: `INV-${id.slice(-3)}`,
  status: 'available',
  condition: 'good',
  quantity,
  tracking_type: 'pool',
  item_type: 'consumable',
  category_id: 'cat-supply',
  location_id: 'loc-supply',
  storage_location: 'Supply Room',
  is_active: true,
  created_at: '2026-09-01T12:00:00Z',
  updated_at: '2026-09-01T12:00:00Z',
});

const ITEMS = [
  item('item-101', 'Nitrile Gloves, Large', 40),
  item('item-102', 'Road Flares', 24),
  item('item-103', 'Hand Sanitizer', 12),
  item('item-104', 'AA Batteries', 60),
  item('item-105', 'Traffic Vest', 8),
];

const DELIVERY = [
  { search: 'nitrile', name: 'Nitrile Gloves, Large', lot: 'NG-24117', exp: '2029-06-30', qty: '20' },
  { search: 'flare', name: 'Road Flares', lot: 'RF-5502', exp: '2028-03-31', qty: '36' },
  { search: 'sanit', name: 'Hand Sanitizer', lot: 'HS-0981', exp: '2027-11-30', qty: '12' },
  { search: 'batter', name: 'AA Batteries', lot: 'AA-7730', exp: '2031-01-31', qty: '0' },
];

let bulkCalls = 0;
let bulkBody: { entries?: Record<string, unknown>[] } | null = null;

async function mockInventory(page: Page) {
  await page.route('**/api/v1/inventory/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return path.endsWith('/colors') || path.endsWith('/label-setups') ? json(route, []) : json(route, {});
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
      total_items: ITEMS.length,
      items_by_status: { available: ITEMS.length },
      items_by_condition: { good: ITEMS.length },
      items_by_type: { consumable: ITEMS.length },
      active_items: ITEMS.length,
    })
  );
  await page.route('**/api/v1/inventory/summary/by-location', (route) =>
    json(route, [
      {
        location_id: 'loc-supply',
        location_name: 'Supply Room',
        item_count: ITEMS.length,
        total_quantity: 144,
        total_value: 0,
      },
    ])
  );
  await page.route('**/api/v1/inventory/items?**', (route) => {
    const q = new URL(route.request().url()).searchParams;
    const search = (q.get('search') ?? '').toLowerCase();
    const rows = search ? ITEMS.filter((i) => i.name.toLowerCase().includes(search)) : ITEMS;
    return json(route, { items: rows, total: rows.length, skip: 0, limit: Number(q.get('limit') ?? 50) });
  });
  await page.route('**/api/v1/inventory/items/*', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop();
    const found = ITEMS.find((i) => i.id === id);
    return found ? json(route, found) : json(route, { detail: 'Not found' }, 404);
  });
  await page.route('**/api/v1/inventory/lots/bulk', (route) => {
    bulkCalls += 1;
    bulkBody = route.request().postDataJSON() as typeof bulkBody;
    const entries = bulkBody?.entries ?? [];
    return json(
      route,
      entries.map((e, n) => ({
        ...e,
        id: `lot-${String(n)}`,
        organization_id: 'org-1',
        created_at: '2026-12-12T15:00:00Z',
        updated_at: '2026-12-12T15:00:00Z',
      })),
      201
    );
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ac-receive-stock', async ({ page }) => {
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, { permissions: ['inventory.view', 'inventory.manage'] });
  await mockInventory(page);
  await page.goto('/inventory');
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const dialog = page.getByRole('dialog', { name: 'Receive Stock' });

  const fillLine = async (n: number, slow: boolean) => {
    const line = DELIVERY[n];
    if (!line) throw new Error(`no line ${String(n)}`);
    const key = `l${String(n)}`;
    const search = page.locator(`#item-${key}`);
    await centre(page, search);
    await tap(page, search);
    await search.pressSequentially(line.search, { delay: slow ? 90 : 25 });
    const hit = seen(dialog.getByRole('button', { name: line.name }));
    await hit.waitFor();
    await page.waitForTimeout(slow ? 500 : 150);
    await tap(page, hit);
    const lot = page.locator(`#lot-${key}`);
    if (slow) await centre(page, lot);
    await tap(page, lot);
    await lot.pressSequentially(line.lot, { delay: slow ? 70 : 20 });
    await page.locator(`#exp-${key}`).fill(line.exp);
    const qty = page.locator(`#qty-${key}`);
    if (slow) await centre(page, qty);
    await qty.fill(line.qty);
    await page.waitForTimeout(slow ? 600 : 150);
  };

  await recordShots(page, '8ac-receive-stock', async (shot) => {
    await shot('open', async () => {
      await page.waitForTimeout(1500);
      await tap(page, seen(page.getByRole('button', { name: 'Open quick actions' })));
      const receive = seen(page.getByRole('button', { name: 'Receive Stock' }));
      await receive.waitFor();
      await page.waitForTimeout(900);
      await tap(page, receive);
      await seen(dialog.getByText('Each line becomes a dated stock lot')).waitFor();
      await page.waitForTimeout(2500);
    });
    await shot('lines', async () => {
      await fillLine(0, true);
      for (const n of [1, 2, 3]) {
        const add = seen(dialog.getByRole('button', { name: 'Add line' }));
        await centre(page, add);
        await tap(page, add);
        await fillLine(n, false);
      }
      const date = page.locator('#receive-date');
      await centre(page, date);
      await page.waitForTimeout(1500);
    });
    await shot('refuse', async () => {
      const submit = seen(dialog.getByRole('button', { name: 'Receive 4 lots' }));
      await centre(page, submit);
      await tap(page, submit);
      await seen(dialog.getByText('Enter a quantity of at least 1.')).waitFor();
      if (bulkCalls !== 0) throw new Error('a refused delivery was sent');
      await centre(page, page.locator('#qty-l3'));
      await page.waitForTimeout(2000);
    });
    await shot('receive', async () => {
      const qty = page.locator('#qty-l3');
      await tap(page, qty);
      await qty.fill('48');
      await page.waitForTimeout(700);
      const submit = seen(dialog.getByRole('button', { name: 'Receive 4 lots' }));
      await centre(page, submit);
      await tap(page, submit);
      await seen(page.getByText('Received 4 lots')).waitFor();
      const entries = bulkBody?.entries ?? [];
      const dates = new Set(entries.map((e) => e.received_date));
      const want = DELIVERY.map((d, n) => [`item-10${String(n + 1)}`, d.lot, d.exp, n === 3 ? 48 : Number(d.qty)]);
      const got = entries.map((e) => [e.inventory_item_id, e.lot_number, e.expiration_date, e.quantity]);
      if (bulkCalls !== 1 || JSON.stringify(got) !== JSON.stringify(want) || dates.size !== 1)
        throw new Error(`bulk receive sent ${JSON.stringify(bulkBody)}`);
      await page.waitForTimeout(2000);
    });
  });
});
