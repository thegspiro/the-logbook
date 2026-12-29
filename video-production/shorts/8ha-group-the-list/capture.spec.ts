import { expect, test, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
  choose,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';

/**
 * Short 8HA — "Grouping the List", as a quartermaster (inventory.manage) on
 * Inventory, the items list.
 *
 * On a phone the list opens ungrouped, A to Z. Group by is set to Category:
 * each category gets a heading with its count, and the cards lose their
 * Category line and gain a Size line. Breathing Air and EMS Supplies are
 * collapsed; Radios then reads (64) under an Available section that says
 * (50 so far) (Load More, further down, reads 50 of 85, and the 41st radio is
 * the last loaded): the heading's count is the backend's whole-set tally
 * (get_item_group_counts), not the loaded page.
 *
 * Export is hidden below 640px (`hidden sm:inline-flex`), so the viewport
 * changes off camera to 640x1050, the phone's shape at the narrowest width
 * that shows it, as 8BJ changes screens. There the list is narrowed to Fair
 * condition and Export pressed, all at the top of the page: below it, at that
 * width, the cards are a grid and each group heading is squeezed into one of
 * its columns (the heading's <th> is not an rwd-table-lead cell), so the list
 * itself stays off camera there.
 *
 * Asserted: every list request (GET /inventory/items, the label count aside)
 * in order: ungrouped, group_by=category, then group_by=category with
 * condition=fair, each sorted by name ascending from row 0, 50 at a time.
 * Export is one GET /inventory/items/export carrying condition=fair and the
 * sort, and no group_by, skip or limit: the page drops group_by from the
 * export on purpose (exportCsv), and the endpoint does not accept it. The
 * mock orders rows as _run_items_page does (available first, then the group
 * key, then the sort), so Radios runs across the page boundary. No GET may
 * reach the signIn fixtures for inventory or locations, and none may come back
 * as the fixtures' catch-all `{}`.
 *
 * Every item, serial number and place is invented; no brand names.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const WIDE = { width: 640, height: 1050 };
const STATION = { id: 'loc-st1', name: 'Station 1 Supply Room' };
// Ids in the same order as the names: the backend orders a grouped list by
// the category id and labels it by name, so the mock does the same and the
// two agree.
const CATEGORIES = [
  { id: 'cat-1-air', name: 'Breathing Air', item_type: 'equipment' },
  { id: 'cat-2-ems', name: 'EMS Supplies', item_type: 'consumable' },
  { id: 'cat-3-radio', name: 'Radios', item_type: 'electronics' },
  { id: 'cat-4-tools', name: 'Tools', item_type: 'tool' },
];

type Row = {
  id: string;
  name: string;
  category_id: string;
  condition: string;
  quantity?: number;
  size?: string;
  serial?: string;
};

const RADIOS: Row[] = Array.from({ length: 64 }, (_, i) => {
  const n = String(i + 1).padStart(2, '0');
  return {
    id: `itm-radio-${n}`,
    name: `Portable Radio ${n}`,
    category_id: 'cat-3-radio',
    // Every seventh radio is in fair condition: nine of the 64.
    condition: (i + 1) % 7 === 0 ? 'fair' : 'good',
    serial: `PR-10${n}`,
  };
});

const ROWS: Row[] = [
  { id: 'itm-cyl-1', name: 'Air Cylinder, 45 Minute', category_id: 'cat-1-air', condition: 'good', serial: 'AC-0101' },
  { id: 'itm-cyl-2', name: 'Air Cylinder, 45 Minute', category_id: 'cat-1-air', condition: 'fair', serial: 'AC-0102' },
  { id: 'itm-mask-m', name: 'Face Piece', category_id: 'cat-1-air', condition: 'good', size: 'M', serial: 'FP-0201' },
  { id: 'itm-mask-l', name: 'Face Piece', category_id: 'cat-1-air', condition: 'good', size: 'L', serial: 'FP-0202' },
  {
    id: 'itm-gloves-l',
    name: 'Exam Gloves, Large (Box)',
    category_id: 'cat-2-ems',
    condition: 'good',
    quantity: 30,
    size: 'L',
  },
  {
    id: 'itm-gloves-m',
    name: 'Exam Gloves, Medium (Box)',
    category_id: 'cat-2-ems',
    condition: 'good',
    quantity: 24,
    size: 'M',
  },
  { id: 'itm-mask-o2', name: 'Oxygen Mask, Adult', category_id: 'cat-2-ems', condition: 'good', quantity: 40 },
  { id: 'itm-shears', name: 'Bandage Shears', category_id: 'cat-2-ems', condition: 'good', quantity: 12 },
  { id: 'itm-dressing', name: 'Trauma Dressing, 10 in', category_id: 'cat-2-ems', condition: 'good', quantity: 60 },
  ...RADIOS,
  { id: 'itm-axe', name: 'Flat-Head Axe', category_id: 'cat-4-tools', condition: 'good' },
  { id: 'itm-bolt', name: 'Bolt Cutters', category_id: 'cat-4-tools', condition: 'fair' },
  { id: 'itm-hook', name: 'Ceiling Hook, 6 ft', category_id: 'cat-4-tools', condition: 'good' },
  { id: 'itm-wedge', name: 'Door Wedges (Set)', category_id: 'cat-4-tools', condition: 'good' },
  { id: 'itm-hydrant', name: 'Hydrant Wrench', category_id: 'cat-4-tools', condition: 'good' },
  { id: 'itm-pike-6', name: 'Pike Pole, 6 ft', category_id: 'cat-4-tools', condition: 'good' },
  { id: 'itm-pike-8', name: 'Pike Pole, 8 ft', category_id: 'cat-4-tools', condition: 'fair' },
  { id: 'itm-rope', name: 'Rope Bag, 150 ft', category_id: 'cat-4-tools', condition: 'good' },
  { id: 'itm-cover', name: 'Salvage Cover', category_id: 'cat-4-tools', condition: 'good' },
  { id: 'itm-spanner', name: 'Spanner Wrench', category_id: 'cat-4-tools', condition: 'good' },
  { id: 'itm-fan', name: 'Ventilation Fan', category_id: 'cat-4-tools', condition: 'fair' },
  { id: 'itm-clamp', name: 'Hose Clamp', category_id: 'cat-4-tools', condition: 'good' },
];

const state = {
  lists: [] as Record<string, string>[],
  exports: [] as Record<string, string>[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

/** InventoryItemResponse, every field at its unset value unless the row says otherwise. */
function itemResponse(row: Row, stamp: string, groupBy: string | null) {
  const pool = row.quantity !== undefined;
  return {
    id: row.id,
    organization_id: ORG,
    name: row.name,
    description: null,
    manufacturer: null,
    model_number: null,
    also_called: null,
    serial_number: row.serial ?? null,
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
    size: row.size ?? null,
    color: null,
    weight: null,
    storage_location: null,
    station: null,
    status: 'available',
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
    pin_position: null,
    // _attach_group_keys stamps the category id for a category grouping.
    group_key: groupBy === 'category' ? row.category_id : null,
    created_at: stamp,
    updated_at: stamp,
  };
}

/** The rows GET /inventory/items returns for these parameters, in the backend's order. */
function matching(q: URLSearchParams): Row[] {
  if (q.get('label_printed') === 'false') return [];
  const condition = q.get('condition');
  const rows = ROWS.filter((r) => !condition || r.condition === condition);
  // Every row is available, so _run_items_page's availability key ties; then
  // the group key when grouped, then the sort (name), then the id.
  const grouped = q.get('group_by') === 'category';
  return rows.sort(
    (a, b) =>
      (grouped ? a.category_id.localeCompare(b.category_id) : 0) ||
      a.name.localeCompare(b.name) ||
      a.id.localeCompare(b.id)
  );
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
  const units = ROWS.reduce((n, r) => n + (r.quantity ?? 1), 0);
  await page.route('**/api/v1/inventory/summary', (route) =>
    json(route, {
      total_items: units,
      items_by_status: { available: ROWS.length },
      items_by_condition: {
        good: ROWS.filter((r) => r.condition === 'good').length,
        fair: ROWS.filter((r) => r.condition === 'fair').length,
      },
      items_by_type: { equipment: 4, consumable: 5, electronics: 64, tool: 12 },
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
        total_quantity: units,
        total_value: 0,
      },
    ])
  );
  await page.route(
    (url) => url.pathname === '/api/v1/inventory/items',
    (route) => {
      const q = new URL(route.request().url()).searchParams;
      if (q.get('label_printed') !== 'false') state.lists.push(Object.fromEntries(q));
      const rows = matching(q);
      const groupBy = q.get('group_by');
      const skip = Number(q.get('skip') ?? 0);
      const limit = Number(q.get('limit') ?? 50);
      // get_item_group_counts: every matching item, not the page, sorted by label.
      const groups =
        groupBy === 'category'
          ? CATEGORIES.map((c) => ({
              key: c.id,
              label: c.name,
              available_count: rows.filter((r) => r.category_id === c.id).length,
              unavailable_count: 0,
            })).filter((g) => g.available_count > 0)
          : [];
      return json(route, {
        items: rows.slice(skip, skip + limit).map((r) => itemResponse(r, stamp, groupBy)),
        total: rows.length,
        skip,
        limit,
        groups,
      });
    }
  );
  await page.route(
    (url) => url.pathname === '/api/v1/inventory/items/export',
    (route) => {
      state.exports.push(Object.fromEntries(new URL(route.request().url()).searchParams));
      const rows = matching(new URL(route.request().url()).searchParams);
      const csv = ['Name,Category,Condition,Serial Number']
        .concat(
          rows.map(
            (r) =>
              `"${r.name}",${CATEGORIES.find((c) => c.id === r.category_id)?.name ?? ''},${r.condition},${r.serial ?? ''}`
          )
        )
        .join('\n');
      return route.fulfill({
        status: 200,
        contentType: 'text/csv',
        headers: { 'Content-Disposition': 'attachment; filename=inventory_items.csv' },
        body: csv,
      });
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ha-group-the-list', async ({ page }) => {
  test.setTimeout(300_000);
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
  const available = main.getByRole('table', { name: 'Available', exact: true });
  const groupBy = main.getByRole('combobox', { name: 'Group by:' });
  const heading = (name: string) => available.getByRole('button', { name: new RegExp(`^${name}\\s*\\(`) });
  await available.getByText('Air Cylinder, 45 Minute').first().waitFor();
  await settle(page);

  await recordShots(page, '8ha-group-the-list', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: 'Available', exact: true })).toBeVisible();
      await centre(page, main.getByRole('heading', { name: 'Available', exact: true }));
      await page.waitForTimeout(500);
      // A pass down the A-to-Z cards: cylinders, shears, cutters, gloves.
      for (const name of ['Bandage Shears', 'Exam Gloves, Large (Box)']) {
        await centre(page, available.getByRole('link', { name, exact: true }));
        await page.waitForTimeout(300);
      }
    });

    await shot('group', async () => {
      await centre(page, groupBy);
      await page.waitForTimeout(600);
      await choose(page, groupBy, 'category');
      await expect(heading('Breathing Air')).toHaveText('Breathing Air(4)');
      await expect(
        available.getByRole('columnheader', { name: 'Category', exact: true, includeHidden: true })
      ).toHaveCount(0);
      await expect(available.getByRole('columnheader', { name: 'Size', exact: true, includeHidden: true })).toHaveCount(
        1
      );
      await centre(page, heading('Breathing Air'));
      await page.waitForTimeout(500);
      // The second face piece: its card's Size line reads L.
      await centre(page, available.getByRole('row').filter({ hasText: 'FP-0202' }));
      await page.waitForTimeout(600);
    });

    await shot('collapse', async () => {
      await centre(page, heading('Breathing Air'));
      await tap(page, heading('Breathing Air'));
      await expect(heading('Breathing Air')).toHaveAttribute('aria-expanded', 'false');
      await expect(heading('EMS Supplies')).toHaveText('EMS Supplies(5)');
      await page.waitForTimeout(500);
      await tap(page, heading('EMS Supplies'));
      await expect(heading('EMS Supplies')).toHaveAttribute('aria-expanded', 'false');
      await expect(available.getByRole('link', { name: 'Exam Gloves, Large (Box)', exact: true })).toHaveCount(0);
      await page.waitForTimeout(400);
    });

    await shot(
      'total',
      async () => {
        await expect(heading('Radios')).toHaveText('Radios(64)');
        await expect(main.getByText('(50 so far)', { exact: true }).first()).toBeVisible();
        await expect(main.getByRole('button', { name: 'Load More (50 of 85)', exact: true })).toHaveCount(1);
        // The last radio loaded is the 41st: the group runs on past the page.
        await expect(available.getByRole('link', { name: 'Portable Radio 41', exact: true })).toHaveCount(1);
        await expect(available.getByRole('link', { name: 'Portable Radio 42', exact: true })).toHaveCount(0);
        await centre(page, main.getByRole('heading', { name: 'Available', exact: true }));
      },
      async () => {
        // Export is hidden below 640px: the same page on the narrowest screen that shows it.
        await page.setViewportSize(WIDE);
        await page.evaluate(() => window.scrollTo({ top: 0 }));
        await settle(page);
      }
    );

    const exportButton = main.getByRole('button', { name: 'Export', exact: true });
    await shot('narrow', async () => {
      await expect(exportButton).toBeVisible();
      await page.waitForTimeout(700);
      const condition = main.getByRole('combobox', { name: 'Filter by condition' });
      await choose(page, condition, 'fair');
      await expect.poll(() => state.lists.at(-1)?.condition).toBe('fair');
      await expect(heading('Radios')).toHaveText('Radios(9)');
      await expect(main.getByRole('button', { name: /^Load More/ })).toHaveCount(0);
    });

    await shot('export', async () => {
      const download = page.waitForEvent('download');
      await tap(page, exportButton);
      await expect.poll(() => state.exports.length).toBe(1);
      expect((await download).suggestedFilename()).toMatch(/^inventory-items-\d{4}-\d{2}-\d{2}\.csv$/);
      await expect(page.getByText('CSV exported', { exact: true })).toBeVisible();
      await page.waitForTimeout(800);
    });

    await shot('plain', async () => {
      // At the top, with Group by still on Category at the foot of the
      // screen. Below it, at this width, the cards are laid out as a grid
      // whose group headings squeeze into one column (reported, not filmed).
      await expect(groupBy).toHaveValue('category');
      await expect(groupBy).toBeInViewport();
      await page.waitForTimeout(1000);
    });
  });

  const list = { sort_by: 'name', sort_order: 'asc', skip: '0', limit: '50' };
  // The dev server mounts under React.StrictMode, which runs the first load's
  // effects twice, so the opening request arrives twice. Repeats collapse;
  // the order and the parameters are what is asserted.
  const distinct = state.lists.filter((q, i) => JSON.stringify(q) !== JSON.stringify(state.lists[i - 1]));
  expect(distinct).toEqual([
    list,
    { ...list, group_by: 'category' },
    { ...list, condition: 'fair', group_by: 'category' },
  ]);
  expect(state.exports).toEqual([{ condition: 'fair', sort_by: 'name', sort_order: 'asc' }]);
  expect(state.writes).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
