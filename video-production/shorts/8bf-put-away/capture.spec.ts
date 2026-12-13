import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn, TEST_USER } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8BF — "Scan the Shelf, Then the Gear".
 *
 * On a phone, as a quartermaster (inventory.manage), with codes typed as a
 * handheld scanner would send them — the capture has no camera. Storage
 * Areas → Put away: the shelf label, then five items, then File 5 items. The
 * put-away request is asserted to carry the shelf and all five; the response
 * moves four and skips the helmet light with the backend's own reason for an
 * assigned item. Then Check contents on the jump bin: four of its five items
 * scanned, and the fifth listed as not scanned yet.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const stamp = '2026-11-02T14:00:00Z';
const area = (id: string, name: string, storage_type: string, barcode: string, extra = {}) => ({
  id,
  organization_id: 'org-1',
  name,
  storage_type,
  barcode,
  location_id: 'loc-supply',
  location_name: 'Supply Room',
  sort_order: 0,
  is_active: true,
  created_at: stamp,
  updated_at: stamp,
  children: [],
  item_count: 0,
  ...extra,
});
const AREAS = [
  area('area-rack', 'Rack A', 'rack', 'SA-RACK-A', { item_count: 12 }),
  area('area-shelf', 'Shelf 3', 'shelf', 'SA-SHELF-3', {
    parent_id: 'area-rack',
    parent_name: 'Rack A',
    item_count: 6,
  }),
  area('area-bin', 'Medic 2 Jump Bin', 'bin', 'SA-BIN-M2', { item_count: 5 }),
];

const item = (id: string, name: string, barcode: string, status = 'available', storage_area_id?: string) => ({
  id,
  organization_id: 'org-1',
  name,
  barcode,
  status,
  condition: 'good',
  quantity: 1,
  tracking_type: 'individual',
  ...(storage_area_id ? { storage_area_id } : {}),
});
const DELIVERY = [
  item('i-mask', 'SCBA Mask, Medium', 'INV-2201'),
  item('i-gloves', 'Structure Gloves, Large', 'INV-2202'),
  item('i-hood', 'Particulate Hood', 'INV-2203'),
  item('i-battery', 'Radio Battery', 'INV-2204'),
  item('i-light', 'Helmet Light', 'INV-2205', 'assigned'),
];
const BIN = [
  item('b-bvm', 'Adult BVM', 'INV-3101', 'available', 'area-bin'),
  item('b-opa', 'OPA Kit', 'INV-3102', 'available', 'area-bin'),
  item('b-tq', 'Tourniquet', 'INV-3103', 'available', 'area-bin'),
  item('b-shears', 'Trauma Shears', 'INV-3104', 'available', 'area-bin'),
  item('b-pulse', 'Pulse Oximeter', 'INV-3105', 'available', 'area-bin'),
];
const ALL = [...DELIVERY, ...BIN];

let putAway: { area: string; body: Record<string, unknown> } | null = null;

async function mockStorage(page: Page) {
  await page.route('**/api/v1/locations?**', (route) =>
    json(route, [
      {
        id: 'loc-supply',
        organization_id: 'org-1',
        name: 'Supply Room',
        building: 'Station 1',
        is_active: true,
        created_at: stamp,
        updated_at: stamp,
      },
    ])
  );
  await page.route('**/api/v1/facilities**', (route) => json(route, []));
  await page.route('**/api/v1/inventory/storage-areas?**', (route) => json(route, AREAS));
  await page.route('**/api/v1/inventory/lookup?**', (route) => {
    const code = new URL(route.request().url()).searchParams.get('code') ?? '';
    const hit = ALL.find((i) => i.barcode === code);
    return json(route, {
      results: hit ? [{ item: hit, matched_field: 'barcode', matched_value: code }] : [],
      total: hit ? 1 : 0,
    });
  });
  await page.route('**/api/v1/inventory/items?**', (route) => {
    const areaId = new URL(route.request().url()).searchParams.get('storage_area_id');
    // Shelf 3 holds what was just filed onto it, once it has been.
    const filed = putAway ? DELIVERY.slice(0, 4).map((i) => ({ ...i, storage_area_id: 'area-shelf' })) : [];
    const items = areaId === 'area-bin' ? BIN : areaId === 'area-shelf' ? filed : [];
    return json(route, { items, total: items.length, skip: 0, limit: 500 });
  });
  await page.route('**/api/v1/inventory/storage-areas/*/put-away', (route) => {
    const areaId = route.request().url().split('/storage-areas/')[1]?.split('/')[0] ?? '';
    putAway = { area: areaId, body: route.request().postDataJSON() as Record<string, unknown> };
    return json(route, {
      storage_area_id: areaId,
      moved: DELIVERY.slice(0, 4).map((i) => i.id),
      already_here: [],
      skipped: [{ item_id: 'i-light', name: 'Helmet Light', reason: 'assigned to a member — return it first' }],
      not_found: 0,
    });
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8bf-put-away', async ({ page }) => {
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, { permissions: [...TEST_USER.permissions, 'inventory.manage', 'inventory.view'] });
  await mockStorage(page);
  await page.goto('/inventory/storage-areas');
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const scan = async (field: Locator, code: string, settleFor: Locator) => {
    await field.pressSequentially(code, { delay: 45 });
    await field.press('Enter');
    await settleFor.waitFor();
    await page.waitForTimeout(350);
  };

  await recordShots(page, '8bf-put-away', async (shot) => {
    await shot('open', async () => {
      const button = seen(page.getByRole('button', { name: 'Put away' }));
      await centre(page, button);
      await tap(page, button);
      const field = seen(page.getByLabel('Scan or type a shelf or item barcode'));
      await field.waitFor();
      await centre(page, field);
      await page.waitForTimeout(1200);
    });
    await shot('scan', async () => {
      const field = seen(page.getByLabel('Scan or type a shelf or item barcode'));
      await scan(field, 'SA-SHELF-3', seen(page.getByText('Filing onto')));
      for (const i of DELIVERY) await scan(field, i.barcode, seen(page.getByText(i.name, { exact: true })));
      const file = seen(page.getByRole('button', { name: 'File 5 items on Shelf 3' }));
      await centre(page, file);
      await page.waitForTimeout(600);
      await tap(page, file);
    });
    await shot('skipped', async () => {
      const reason = seen(page.getByText(/assigned to a member — return it first/));
      await reason.waitFor();
      const sent = putAway as { area: string; body: Record<string, unknown> } | null;
      const ids = (sent?.body.item_ids ?? []) as string[];
      if (sent?.area !== 'area-shelf' || ids.length !== 5)
        throw new Error(`unexpected put-away ${JSON.stringify(sent)}`);
      await centre(page, reason);
      await page.waitForTimeout(1500);
    });
    await shot('check', async () => {
      const button = seen(page.getByRole('button', { name: 'Check contents' }));
      await centre(page, button);
      await tap(page, button);
      const field = seen(page.getByLabel('Scan or type a container or item barcode'));
      await field.waitFor();
      await centre(page, field);
      await scan(field, 'SA-BIN-M2', seen(page.getByText(/of 5 found/)));
      for (const i of BIN.slice(0, 4))
        await scan(field, i.barcode, seen(page.getByText(new RegExp(`${BIN.indexOf(i) + 1} of 5 found`))));
      const missing = seen(page.getByText('Not scanned yet (1)'));
      await missing.waitFor();
      await centre(page, missing);
      await seen(page.getByText('Pulse Oximeter', { exact: true })).waitFor();
      await page.waitForTimeout(1800);
    });
  });
});
