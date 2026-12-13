import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8BG — "What Nobody Has Touched in Six Months".
 *
 * On a phone, as a quartermaster: Inventory Administration → Items Not Seen at
 * the default 180 days. The rows come in the backend's order
 * (`inventory_last_seen_service.not_seen_report`): never-seen first, then the
 * longest unseen, each naming its last event and how many days ago. Choosing
 * SCBA narrows the list (the request's `category_id` decides the rows, as the
 * endpoint's filter does), and Download CSV fetches the export (asserted).
 * Every item, serial and storage area is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const DAY = 86_400_000;
const NOW = zoned(zoneDay(0), 10, 0);

const CATEGORIES = [
  ['cat-scba', 'SCBA'],
  ['cat-radio', 'Radios'],
  ['cat-tools', 'Hand tools'],
  ['cat-medical', 'Medical equipment'],
].map(([id, name]) => ({
  id,
  organization_id: 'org-1',
  name,
  description: null,
  item_type: 'equipment',
  parent_category_id: null,
  requires_assignment: false,
  requires_serial_number: false,
  requires_maintenance: false,
  low_stock_threshold: null,
  metadata: null,
  active: true,
  created_at: '2024-01-01T00:00:00Z',
  updated_at: '2024-01-01T00:00:00Z',
}));

type Source = 'nfc_tap' | 'return' | 'checkout' | 'assignment' | 'check_in';
const row = (
  id: string,
  name: string,
  category: string,
  serial: string | null,
  status: string,
  area: string | null,
  daysAgo: number | null,
  source: Source | null
) => ({
  id,
  name,
  serial_number: serial,
  asset_tag: null,
  category_id: category,
  category_name: CATEGORIES.find((c) => c.id === category)?.name ?? null,
  status,
  storage_area_name: area,
  last_seen_at: daysAgo === null ? null : new Date(NOW.getTime() - daysAgo * DAY).toISOString(),
  last_seen_source: source,
  days_since_seen: daysAgo,
});

const ROWS = [
  row('i-1', 'Spare SCBA cylinder', 'cat-scba', 'CYL-20871', 'available', 'Station 1 · SCBA room', null, null),
  row('i-2', 'Thermal imaging camera', 'cat-medical', 'TIC-3302', 'available', 'Engine 2 · Cab', null, null),
  row('i-3', 'Portable radio', 'cat-radio', 'RAD-1147', 'assigned', null, 612, 'assignment'),
  row('i-4', 'SCBA pack', 'cat-scba', 'PK-0458', 'available', 'Station 2 · Gear room', 401, 'return'),
  row('i-5', 'Halligan bar', 'cat-tools', null, 'available', 'Truck 1 · Compartment 3', 344, 'nfc_tap'),
  row('i-6', 'SCBA face piece, medium', 'cat-scba', 'FP-2290', 'checked_out', null, 263, 'checkout'),
  row('i-7', 'AED trainer', 'cat-medical', 'AED-T-12', 'available', 'Station 1 · Training room', 221, 'check_in'),
  row('i-8', 'SCBA pack', 'cat-scba', 'PK-0461', 'available', 'Station 1 · SCBA room', 197, 'nfc_tap'),
];

let exported: string | null = null;

async function mockReport(page: Page) {
  await page.route('**/api/v1/inventory/categories**', (route) => json(route, CATEGORIES));
  await page.route('**/api/v1/inventory/not-seen**', (route) => {
    const url = new URL(route.request().url());
    const category = url.searchParams.get('category_id');
    const items = ROWS.filter((r) => !category || r.category_id === category);
    if (url.pathname.endsWith('/export')) {
      exported = category;
      const csv = ['Item,Serial,Category,Status,Storage area,Last seen,Source,Days since seen']
        .concat(items.map((r) => [r.name, r.serial_number ?? '', r.category_name, r.status].join(',')))
        .join('\n');
      return route.fulfill({ status: 200, contentType: 'text/csv', body: csv });
    }
    const cutoff = new Date(NOW.getTime() - Number(url.searchParams.get('days') ?? 180) * DAY).toISOString();
    return json(route, { items, total: items.length, cutoff });
  });
}

const seen = (l: Locator) => l.locator('visible=true').first();

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE, acceptDownloads: true });

test('capture 8bg-not-seen', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(15_000);
  await page.clock.setFixedTime(NOW);
  await signIn(page, { permissions: ['inventory.view', 'inventory.manage'] });
  await mockReport(page);
  await prepare(page);

  await page.goto('/inventory/admin/not-seen');
  const days = page.locator('#not-seen-days');
  await seen(page.getByText('8 item(s) not seen since', { exact: false })).waitFor();
  await settle(page);

  await recordShots(page, '8bg-not-seen', async (shot) => {
    await shot('hook', async () => {
      await centre(page, days);
      await page.waitForTimeout(2500);
    });
    await shot('rows', async () => {
      await centre(page, seen(page.getByText('Never')));
      await page.waitForTimeout(2500);
      await centre(page, seen(page.getByText(/Returned · 401 days ago/)));
      await page.waitForTimeout(2500);
      await centre(page, seen(page.getByText(/NFC tap · 197 days ago/)));
      await page.waitForTimeout(2000);
    });
    await shot('csv', async () => {
      const category = page.locator('#not-seen-category');
      await centre(page, category);
      await category.selectOption({ label: 'SCBA' });
      await seen(page.getByText('4 item(s) not seen since', { exact: false })).waitFor();
      await page.waitForTimeout(1500);
      const download = seen(page.getByRole('button', { name: 'Download CSV' }));
      await centre(page, download);
      const file = page.waitForEvent('download');
      await tap(page, download);
      await file;
      await seen(page.getByText('CSV exported')).waitFor();
      if (exported !== 'cat-scba') throw new Error('the CSV was not narrowed to SCBA');
      await page.waitForTimeout(2000);
    });
  });
});
