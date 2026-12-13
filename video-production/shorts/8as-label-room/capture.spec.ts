import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8AS — "Label a Whole Storeroom in One Go".
 *
 * On a phone, as a quartermaster (inventory.manage). The items list is
 * narrowed to the Supply Room tile and Needs a Label (214 items, more than
 * the 50 a page loads), one row ticked, then Select all 214 matching; the
 * select-all request is asserted to carry both filters. Print Selected opens
 * the print page for that filter on Avery sheet stock, Start at label is set
 * to 7, and the PDF request is asserted to carry all 214 ids and position 7.
 * Confirming marks all 214 (asserted).
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const GEAR = [
  'SCBA Mask',
  'Structure Gloves',
  'Particulate Hood',
  'Radio Battery',
  'Helmet Light',
  'Flashlight',
  'Spanner Wrench',
  'Hose Strap',
  'Door Chock',
  'Traffic Vest',
];
const item = (n: number, location_id: string, location_name: string, labelled: boolean) => ({
  id: `item-${location_id}-${n}`,
  organization_id: 'org-1',
  name: `${GEAR[n % GEAR.length] ?? 'Item'} #${String(n + 1).padStart(3, '0')}`,
  barcode: `INV-${(location_id === 'loc-supply' ? 4000 : 6000) + n}`,
  status: 'available',
  condition: 'good',
  quantity: 1,
  tracking_type: 'individual',
  item_type: 'equipment',
  category_id: 'cat-ppe',
  location_id,
  storage_location: location_name,
  is_active: true,
  label_printed_at: labelled ? '2026-10-14T15:00:00Z' : null,
  created_at: '2026-09-01T12:00:00Z',
  updated_at: '2026-09-01T12:00:00Z',
});

const SUPPLY = Array.from({ length: 214 }, (_, n) => item(n, 'loc-supply', 'Supply Room', false));
const BAY = Array.from({ length: 58 }, (_, n) => item(n, 'loc-bay', 'Apparatus Bay', true));
const ALL = [...SUPPLY, ...BAY];
const marked = new Set<string>();
const isLabelled = (i: (typeof ALL)[number]) => i.label_printed_at !== null || marked.has(i.id);

const selectAllQueries: URLSearchParams[] = [];
let pdfBody: { item_ids?: string[]; start_position?: number; label_format?: string } | null = null;
let markBody: { item_ids?: string[] } | null = null;

async function mockInventory(page: Page) {
  await page.route('**/api/v1/inventory/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return path.endsWith('/colors') || path.endsWith('/label-setups') ? json(route, []) : json(route, {});
  });
  await page.route('**/api/v1/locations**', (route) =>
    json(route, [
      { id: 'loc-supply', organization_id: 'org-1', name: 'Supply Room', is_active: true },
      { id: 'loc-bay', organization_id: 'org-1', name: 'Apparatus Bay', is_active: true },
    ])
  );
  await page.route('**/api/v1/label-printers**', (route) => json(route, { printers: [] }));
  await page.route('**/api/v1/inventory/categories**', (route) =>
    json(route, [{ id: 'cat-ppe', organization_id: 'org-1', name: 'PPE & Tools', item_type: 'equipment' }])
  );
  await page.route('**/api/v1/inventory/storage-areas**', (route) => json(route, []));
  await page.route('**/api/v1/inventory/summary', (route) =>
    json(route, {
      total_items: ALL.length,
      items_by_status: { available: ALL.length },
      items_by_condition: { good: ALL.length },
      items_by_type: { equipment: ALL.length },
      active_items: ALL.length,
    })
  );
  await page.route('**/api/v1/inventory/summary/by-location', (route) =>
    json(route, [
      {
        location_id: 'loc-supply',
        location_name: 'Supply Room',
        item_count: SUPPLY.length,
        total_quantity: SUPPLY.length,
        total_value: 0,
      },
      {
        location_id: 'loc-bay',
        location_name: 'Apparatus Bay',
        item_count: BAY.length,
        total_quantity: BAY.length,
        total_value: 0,
      },
    ])
  );
  await page.route('**/api/v1/inventory/items?**', (route) => {
    const q = new URL(route.request().url()).searchParams;
    let rows = ALL;
    const loc = q.get('location_id');
    if (loc) rows = rows.filter((i) => i.location_id === loc);
    const lp = q.get('label_printed');
    if (lp !== null) rows = rows.filter((i) => isLabelled(i) === (lp === 'true'));
    const skip = Number(q.get('skip') ?? 0);
    const limit = Number(q.get('limit') ?? 50);
    if (limit === 500) selectAllQueries.push(q);
    return json(route, {
      items: rows
        .slice(skip, skip + limit)
        .map((i) => ({ ...i, label_printed_at: isLabelled(i) ? '2026-12-11T15:00:00Z' : null })),
      total: rows.length,
      skip,
      limit,
    });
  });
  await page.route('**/api/v1/inventory/label-preset', (route) =>
    route.request().method() === 'GET'
      ? json(route, { preset: 'letter', symbology: 'code128' })
      : json(route, { preset: 'letter' })
  );
  await page.route('**/api/v1/inventory/labels/generate', (route) => {
    pdfBody = route.request().postDataJSON() as typeof pdfBody;
    return route.fulfill({ status: 200, contentType: 'application/pdf', body: '%PDF-1.4\n%%EOF\n' });
  });
  await page.route('**/api/v1/inventory/labels/mark-printed', (route) => {
    markBody = route.request().postDataJSON() as typeof markBody;
    for (const id of markBody?.item_ids ?? []) marked.add(id);
    return json(route, { marked: markBody?.item_ids?.length ?? 0 });
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE, acceptDownloads: true });

test('capture 8as-label-room', async ({ page }) => {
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

  await recordShots(page, '8as-label-room', async (shot) => {
    await shot('filter', async () => {
      const room = seen(page.getByRole('button', { name: /Supply Room/ }));
      await centre(page, room);
      await tap(page, room);
      await tap(page, seen(page.getByRole('button', { name: 'Filters' })));
      const label = seen(page.getByRole('combobox', { name: 'Filter by label status' }));
      await centre(page, label);
      await label.selectOption('needed');
      await seen(page.getByRole('checkbox', { name: 'Select Structure Gloves #002' })).waitFor();
      await page.waitForTimeout(800);
    });
    await shot('select', async () => {
      const first = seen(page.getByRole('checkbox', { name: 'Select SCBA Mask #001' }));
      await centre(page, first);
      await tap(page, first);
      const all = seen(page.getByRole('button', { name: 'Select all 214 matching' }));
      await centre(page, all);
      await page.waitForTimeout(600);
      await tap(page, all);
      await seen(page.getByText('All 214 matching selected')).waitFor();
      const q = selectAllQueries.at(-1);
      if (q?.get('location_id') !== 'loc-supply' || q.get('label_printed') !== 'false')
        throw new Error(`select-all asked for ${q?.toString() ?? 'nothing'}`);
      await page.waitForTimeout(1200);
    });
    await shot('print', async () => {
      await tap(page, seen(page.getByRole('button', { name: 'Print Selected' })));
      await page.waitForURL(/print-labels/);
      await seen(page.getByText('214 items · 214 labels total')).waitFor();
      await page.waitForTimeout(1800);
      const start = seen(page.getByRole('spinbutton', { name: 'Start at label' }));
      await centre(page, start);
      await tap(page, start);
      await start.fill('7');
      await seen(page.getByText('Labels 1–6 are left blank', { exact: false })).waitFor();
      await page.waitForTimeout(1500);
    });
    await shot('confirm', async () => {
      const download = page.waitForEvent('download');
      const pdf = seen(page.getByRole('button', { name: 'PDF', exact: true }));
      await centre(page, pdf);
      await tap(page, pdf);
      await download;
      const ids = pdfBody?.item_ids ?? [];
      if (ids.length !== 214 || pdfBody?.start_position !== 7 || pdfBody.label_format !== 'letter')
        throw new Error(`PDF asked for ${ids.length} labels at ${String(pdfBody?.start_position)}`);
      const mark = seen(page.getByRole('button', { name: 'Mark 214 items as labelled' }));
      await centre(page, mark);
      await page.waitForTimeout(1800);
      await tap(page, mark);
      await seen(page.getByText('214 items marked as labelled.')).waitFor();
      if ((markBody?.item_ids ?? []).length !== 214) throw new Error('mark-printed did not carry all 214');
      await page.waitForTimeout(1500);
    });
  });
});
