import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8GX — "Putting Your Own Items First", on a phone, as a quartermaster
 * (inventory.manage) on Inventory, the items list.
 *
 * The list opens in alphabetical order. Radio Battery is pinned and moves to
 * a Pinned section above Available and Unavailable; Exam Gloves and Air
 * Cylinder follow, each at the end of the shortlist (pin_item stamps
 * position = current count in inventory_service.py). Air Cylinder is then
 * moved up twice with the row's arrows, the only way to reorder on a phone
 * (HTML5 drag never fires on touch, and the grip is hidden below md).
 *
 * Asserted: each pin is one POST /inventory/items/{id}/pin with no body; each
 * move is one PUT /inventory/items/pins/order whose ordered_item_ids lists
 * every pinned id in the new order (the backend rejects a partial list).
 * The mock answers GET /inventory/items the way list_items does with
 * pinned_for_user_id: pinned rows first by position, carrying pin_position,
 * then the rest by name. No GET may reach the signIn fixtures for inventory
 * or locations, and none may come back as the fixtures' catch-all `{}`.
 *
 * Every item and place is invented; no brand names.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const STATION = { id: 'loc-st1', name: 'Station 1 Supply Room' };
const CATEGORIES = [
  { id: 'cat-scba', name: 'Breathing Air', item_type: 'equipment' },
  { id: 'cat-ems', name: 'EMS Supplies', item_type: 'consumable' },
  { id: 'cat-radio', name: 'Radios', item_type: 'electronics' },
  { id: 'cat-tools', name: 'Tools', item_type: 'tool' },
];

type Row = { id: string; name: string; category_id: string; status: string; condition: string; quantity?: number };
const ROWS: Row[] = [
  {
    id: 'itm-cylinder',
    name: 'Air Cylinder, 45 Minute',
    category_id: 'cat-scba',
    status: 'available',
    condition: 'good',
  },
  { id: 'itm-hook', name: 'Ceiling Hook, 6 ft', category_id: 'cat-tools', status: 'available', condition: 'good' },
  {
    id: 'itm-gloves',
    name: 'Exam Gloves, Large (Box)',
    category_id: 'cat-ems',
    status: 'available',
    condition: 'good',
    quantity: 30,
  },
  { id: 'itm-foam', name: 'Foam Eductor', category_id: 'cat-tools', status: 'available', condition: 'fair' },
  { id: 'itm-pike', name: 'Pike Pole, 8 ft', category_id: 'cat-tools', status: 'available', condition: 'good' },
  {
    id: 'itm-battery',
    name: 'Radio Battery',
    category_id: 'cat-radio',
    status: 'available',
    condition: 'good',
    quantity: 12,
  },
  { id: 'itm-rope', name: 'Rope Bag, 150 ft', category_id: 'cat-tools', status: 'available', condition: 'good' },
  { id: 'itm-fan', name: 'Ventilation Fan', category_id: 'cat-tools', status: 'in_maintenance', condition: 'fair' },
];

const state = {
  pins: [] as string[],
  pinPosts: [] as { path: string; body: string | null }[],
  orders: [] as unknown[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

/** InventoryItemResponse, every field at its unset value unless the row says otherwise. */
function itemResponse(row: Row, stamp: string) {
  const position = state.pins.indexOf(row.id);
  const pool = row.quantity !== undefined;
  return {
    id: row.id,
    organization_id: ORG,
    name: row.name,
    description: null,
    manufacturer: null,
    model_number: null,
    also_called: null,
    serial_number: null,
    asset_tag: null,
    barcode: null,
    purchase_date: null,
    purchase_price: null,
    purchase_order: null,
    vendor: null,
    vendor_id: null,
    vendor_name: null,
    warranty_expiration: null,
    expected_lifetime_years: null,
    current_value: null,
    replacement_cost: null,
    size: null,
    color: null,
    weight: null,
    storage_location: null,
    station: null,
    status: row.status,
    status_notes: null,
    condition: row.condition,
    tracking_type: pool ? 'pool' : 'individual',
    quantity: row.quantity ?? 1,
    quantity_issued: 0,
    unit_of_measure: pool ? 'each' : null,
    reorder_point: null,
    apparatus_only: false,
    inspection_interval_days: null,
    min_rank_order: null,
    restricted_to_positions: null,
    notes: null,
    custom_fields: null,
    attachments: null,
    standard_size: null,
    style: null,
    style_attributes: null,
    variant_group_id: null,
    category_id: row.category_id,
    location_id: STATION.id,
    storage_area_id: null,
    assigned_to_user_id: null,
    assigned_to_name: null,
    assigned_date: null,
    last_inspection_date: null,
    next_inspection_due: null,
    active: true,
    created_by: 'e2e-user-id',
    label_printed_at: stamp,
    label_printed_by: null,
    label_printed_by_name: null,
    lot_stock: null,
    is_lot_stocked: false,
    next_expiration_date: null,
    days_until_next_expiration: null,
    next_expiration_location: null,
    next_expiration_where: null,
    storage_path: null,
    apparatus_count: null,
    apparatus_places: null,
    apparatus_stock: null,
    apparatus_uncounted: null,
    apparatus_uncounted_places: null,
    is_low_stock: null,
    pin_position: position === -1 ? null : position,
    group_key: null,
    created_at: stamp,
    updated_at: stamp,
  };
}

async function mock(page: Page, stamp: string) {
  // Registered first, so consulted last: a GET under these prefixes that no
  // route below answered would otherwise get the signIn fixtures' catalogue.
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/inventory') || url.pathname.startsWith('/api/v1/locations'),
    (route) => {
      const req = route.request();
      if (req.method() === 'GET') state.unmocked.add(new URL(req.url()).pathname);
      else state.writes.push(`${req.method()} ${new URL(req.url()).pathname} (unmocked)`);
      return route.fallback();
    }
  );
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  // The app shell's own reads, answered as for a quartermaster who leads nothing else.
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'training', 'inventory'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/locations**', (route) =>
    json(route, [
      {
        id: STATION.id,
        organization_id: ORG,
        name: STATION.name,
        description: null,
        address: '100 Example Street',
        city: 'Oakville',
        state: 'IL',
        zip: '60000',
        building: 'Station 1',
        floor: null,
        room_number: null,
        capacity: null,
        is_active: true,
        facility_id: null,
        facility_room_id: null,
        display_code: 'ST1SUP',
        nfc_badge_check_in_enabled: false,
        created_at: stamp,
        updated_at: stamp,
      },
    ])
  );
  await page.route('**/api/v1/inventory/categories**', (route) =>
    json(
      route,
      CATEGORIES.map((c) => ({
        ...c,
        organization_id: ORG,
        description: null,
        parent_category_id: null,
        requires_assignment: false,
        requires_serial_number: false,
        requires_maintenance: false,
        low_stock_threshold: null,
        nfpa_tracking_enabled: false,
        allow_self_checkout: false,
        self_checkout_loan_days: null,
        metadata: null,
        active: true,
        created_by: 'e2e-user-id',
        item_count: null,
        duplicate_name: false,
        created_at: stamp,
        updated_at: stamp,
      }))
    )
  );
  await page.route('**/api/v1/inventory/storage-areas**', (route) => json(route, []));
  await page.route('**/api/v1/inventory/items/colors', (route) => json(route, []));
  await page.route('**/api/v1/inventory/summary', (route) =>
    json(route, {
      total_items: ROWS.reduce((n, r) => n + (r.quantity ?? 1), 0),
      items_by_status: { available: ROWS.length - 1, in_maintenance: 1 },
      items_by_condition: { good: ROWS.length - 2, fair: 2 },
      items_by_type: { equipment: 1, consumable: 1, electronics: 1, tool: ROWS.length - 3 },
      non_medical_items: ROWS.length,
      total_value: 0,
      active_checkouts: 0,
      overdue_checkouts: 0,
      maintenance_due_count: 0,
    })
  );
  await page.route('**/api/v1/inventory/summary/by-location', (route) =>
    json(route, [
      {
        location_id: STATION.id,
        location_name: STATION.name,
        item_count: ROWS.length,
        total_quantity: ROWS.reduce((n, r) => n + (r.quantity ?? 1), 0),
        total_value: 0,
      },
    ])
  );
  await page.route(
    (url) => url.pathname === '/api/v1/inventory/items',
    (route) => {
      const q = new URL(route.request().url()).searchParams;
      // Every row carries a printed label, so the "needs a label" count is 0.
      let rows = q.get('label_printed') === 'false' ? [] : [...ROWS];
      const status = q.get('status');
      if (status) rows = rows.filter((r) => r.status === status);
      const rank = (r: Row) => {
        const p = state.pins.indexOf(r.id);
        return p === -1 ? Number.MAX_SAFE_INTEGER : p;
      };
      rows.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
      const skip = Number(q.get('skip') ?? 0);
      const limit = Number(q.get('limit') ?? 50);
      return json(route, {
        items: rows.slice(skip, skip + limit).map((r) => itemResponse(r, stamp)),
        total: rows.length,
        skip,
        limit,
        groups: [],
      });
    }
  );
  await page.route(
    (url) => /^\/api\/v1\/inventory\/items\/[^/]+\/pin$/.test(url.pathname),
    (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      const id = path.split('/').at(-2) ?? '';
      if (req.method() !== 'POST' || !ROWS.some((r) => r.id === id)) return route.fallback();
      state.writes.push(`POST ${path}`);
      state.pinPosts.push({ path, body: req.postData() });
      if (!state.pins.includes(id)) state.pins.push(id);
      return json(route, { id: `pin-${id}`, item_id: id, position: state.pins.indexOf(id), created_at: stamp }, 201);
    }
  );
  await page.route('**/api/v1/inventory/items/pins/order', (route) => {
    const req = route.request();
    if (req.method() !== 'PUT') return route.fallback();
    state.writes.push('PUT /api/v1/inventory/items/pins/order');
    const body = req.postDataJSON() as { ordered_item_ids: string[] };
    state.orders.push(body);
    state.pins = [...body.ordered_item_ids];
    return json(
      route,
      state.pins.map((id, position) => ({ id: `pin-${id}`, item_id: id, position, created_at: stamp }))
    );
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8gx-pin-your-items', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  // The signIn fixtures answer anything they do not know with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  const stamp = zoned(zoneDay(-90), 9, 0).toISOString();
  await prepare(page);
  await page.clock.setFixedTime(zoned(zoneDay(0), 10, 0));
  await signIn(page, { permissions: ['inventory.view', 'inventory.manage'] });
  await mock(page, stamp);
  await page.goto('/inventory');
  const main = page.getByRole('main');
  const table = (name: string) => main.getByRole('table', { name, exact: true });
  const pinned = table('Pinned');
  const available = table('Available');
  await available.getByText('Radio Battery').first().waitFor();
  await settle(page);

  const pinButton = (name: string) => available.getByRole('button', { name: `Pin ${name}`, exact: true });
  const pinnedNames = () =>
    pinned
      .locator('tbody tr')
      .evaluateAll((rows) =>
        rows
          .map((r) => r.querySelector('a[aria-label^="View "]')?.getAttribute('aria-label')?.slice(5) ?? '')
          .filter(Boolean)
      );

  /** Scroll a card's top edge to just under the app header, so its name and its pin are both in view. */
  const showRow = async (section: Locator, name: string) => {
    const row = section.getByRole('row').filter({ has: page.getByRole('link', { name, exact: true }) });
    await row.evaluate((el) =>
      window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 76, behavior: 'smooth' })
    );
    await page.waitForTimeout(800);
  };

  await recordShots(page, '8gx-pin-your-items', async (shot) => {
    await shot('hook', async () => {
      await expect(pinned).toHaveCount(0);
      await centre(page, main.getByRole('heading', { name: 'Available', exact: true }));
      await page.waitForTimeout(700);
      // A slow pass down the cards, A to Z, so the names go by one after another.
      for (const name of [
        'Air Cylinder, 45 Minute',
        'Ceiling Hook, 6 ft',
        'Exam Gloves, Large (Box)',
        'Foam Eductor',
      ]) {
        await showRow(available, name);
        await page.waitForTimeout(500);
      }
    });

    await shot('pin', async () => {
      await showRow(available, 'Radio Battery');
      await page.waitForTimeout(600);
      await tap(page, pinButton('Radio Battery'));
      await expect.poll(() => state.pins).toEqual(['itm-battery']);
      await pinned.waitFor();
      await centre(page, main.getByRole('heading', { name: 'Pinned', exact: true }));
      await expect.poll(pinnedNames).toEqual(['Radio Battery']);
      await page.waitForTimeout(1200);
      await centre(page, main.getByRole('heading', { name: 'Available', exact: true }));
    });

    await shot('more', async () => {
      for (const name of ['Exam Gloves, Large (Box)', 'Air Cylinder, 45 Minute']) {
        await showRow(available, name);
        await page.waitForTimeout(400);
        await tap(page, pinButton(name));
        await expect(pinned.getByRole('button', { name: `Unpin ${name}`, exact: true })).toHaveCount(1);
      }
      await expect.poll(pinnedNames).toEqual(['Radio Battery', 'Exam Gloves, Large (Box)', 'Air Cylinder, 45 Minute']);
      await centre(page, main.getByRole('heading', { name: 'Pinned', exact: true }));
    });

    await shot('reorder', async () => {
      const up = pinned.getByRole('button', { name: 'Move Air Cylinder, 45 Minute up', exact: true });
      await showRow(pinned, 'Air Cylinder, 45 Minute');
      await page.waitForTimeout(500);
      await tap(page, up);
      await expect.poll(pinnedNames).toEqual(['Radio Battery', 'Air Cylinder, 45 Minute', 'Exam Gloves, Large (Box)']);
      await showRow(pinned, 'Air Cylinder, 45 Minute');
      await page.waitForTimeout(500);
      await tap(page, up);
      await expect.poll(pinnedNames).toEqual(['Air Cylinder, 45 Minute', 'Radio Battery', 'Exam Gloves, Large (Box)']);
      await expect(up).toBeDisabled();
      await centre(page, main.getByRole('heading', { name: 'Pinned', exact: true }));
    });

    await shot('yours', async () => {
      await page.waitForTimeout(800);
      await page.evaluate(() => window.scrollBy({ top: 500, behavior: 'smooth' }));
      await page.waitForTimeout(1200);
    });
  });

  expect(state.pinPosts).toEqual([
    { path: '/api/v1/inventory/items/itm-battery/pin', body: null },
    { path: '/api/v1/inventory/items/itm-gloves/pin', body: null },
    { path: '/api/v1/inventory/items/itm-cylinder/pin', body: null },
  ]);
  expect(state.orders).toEqual([
    { ordered_item_ids: ['itm-battery', 'itm-cylinder', 'itm-gloves'] },
    { ordered_item_ids: ['itm-cylinder', 'itm-battery', 'itm-gloves'] },
  ]);
  expect(state.writes).toEqual([
    'POST /api/v1/inventory/items/itm-battery/pin',
    'POST /api/v1/inventory/items/itm-gloves/pin',
    'POST /api/v1/inventory/items/itm-cylinder/pin',
    'PUT /api/v1/inventory/items/pins/order',
    'PUT /api/v1/inventory/items/pins/order',
  ]);
  expect([...state.unmocked]).toEqual([]);
});
