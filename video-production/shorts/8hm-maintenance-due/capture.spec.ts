import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
  choose,
  dayKey,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';

/**
 * Short 8HM — "Next Due Doesn't Schedule the Next Service", on a phone, as an
 * officer with full apparatus management (apparatus.view, apparatus.manage;
 * the fleet page draws its summary tiles, Maintenance Due among them, only
 * for apparatus.manage).
 *
 * Engine 3's Maintenance tab, Add Record: an Oil Change, Mark as completed,
 * Completed Date today, Next Due Date four weeks out. The fleet page's
 * Maintenance Due tile still reads 0, and its list is empty. Back on the tab,
 * Add Record again: Oil Change, unticked, Due Date four weeks out. The tile
 * now reads 1 and the list names Engine 3's oil change with that date.
 *
 * The stand-in server answers GET /apparatus/maintenance/due and the fleet
 * summary's maintenanceDueSoon with ApparatusService.get_maintenance_due's
 * rule: an open record (is_completed false) whose due_date falls on or before
 * today + days_ahead, or that is flagged overdue. A Next Due Date is read by
 * nothing there. Ladder 1's annual inspection, due in 75 days, is outside the
 * 30-day window and is not listed either time; its old completed brake
 * inspection carries a Next Due Date inside the window and is not listed.
 *
 * Asserted: the two POST /apparatus/maintenance bodies exactly (the first with
 * isCompleted true, completedDate and nextDueDate and no dueDate; the second
 * with isCompleted false and dueDate and no completion or next-due field),
 * that nothing else is written, the rows each maintenance-due request
 * returned, and that no GET is left unmocked.
 *
 * Every unit, make, vendor and figure is invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const ENGINE = 'app-engine-3';
const LADDER = 'app-ladder-1';
const OIL = 'mt-oil-change';
const BRAKES = 'mt-brake-inspection';
const ANNUAL = 'mt-annual-inspection';
/** Days from the capture day to the next oil change. */
const NEXT_IN = 28;
const VENDOR = 'Example Fleet Service';

type Rec = Record<string, unknown> & { id: string; apparatusId: string };

const state = {
  records: [] as Rec[],
  posts: [] as Record<string, unknown>[],
  writes: [] as string[],
  due: [] as { query: string; ids: string[] }[],
  unmocked: new Set<string>(),
};

/** Everything the capture shows, built from the capture day (read inside the test). */
function fixtures() {
  const today = zoneDay(0);
  const stamp = zoned(zoneDay(-400), 9, 0).toISOString();
  const type = (id: string, name: string, code: string, sortOrder: number) => ({
    id,
    organizationId: null,
    name,
    code,
    description: null,
    category: 'fire',
    isSystem: true,
    defaultType: null,
    icon: null,
    color: '#991b1b',
    sortOrder,
    isActive: true,
    createdAt: stamp,
    updatedAt: stamp,
  });
  const types = [type('type-engine', 'Engine', 'engine', 1), type('type-ladder', 'Ladder/Aerial', 'ladder', 2)];
  const inService = {
    id: 'status-in-service',
    organizationId: null,
    name: 'In Service',
    code: 'in_service',
    description: null,
    isSystem: true,
    defaultStatus: null,
    isAvailable: true,
    isOperational: true,
    requiresReason: false,
    isArchivedStatus: false,
    color: '#166534',
    icon: null,
    sortOrder: 1,
    isActive: true,
    createdAt: stamp,
    updatedAt: stamp,
  };
  const mtype = (id: string, name: string, code: string, category: string, months: number, sortOrder: number) => ({
    id,
    organizationId: null,
    name,
    code,
    description: null,
    category,
    isSystem: true,
    defaultIntervalValue: months,
    defaultIntervalUnit: 'months',
    defaultIntervalMiles: null,
    defaultIntervalHours: null,
    isNfpaRequired: false,
    nfpaReference: null,
    appliesToTypes: null,
    sortOrder,
    isActive: true,
    createdAt: stamp,
    updatedAt: stamp,
  });
  const mtypes = [
    mtype(OIL, 'Oil Change', 'oil_change', 'preventive', 3, 1),
    mtype(BRAKES, 'Brake Inspection', 'brake_inspection', 'inspection', 6, 2),
    mtype(ANNUAL, 'Annual Inspection', 'annual_inspection', 'inspection', 12, 3),
  ];
  const units = {
    [ENGINE]: { unitNumber: 'Engine 3', typeIndex: 0, year: 2019, model: 'Pumper', mileage: 41250 },
    [LADDER]: { unitNumber: 'Ladder 1', typeIndex: 1, year: 2016, model: 'Aerial Ladder', mileage: 63410 },
  } as const;
  const listItem = (id: keyof typeof units) => ({
    id,
    unitNumber: units[id].unitNumber,
    name: null,
    year: units[id].year,
    make: 'Example Motors',
    model: units[id].model,
    apparatusTypeId: types[units[id].typeIndex]?.id ?? '',
    statusId: inService.id,
    primaryStationId: null,
    currentMileage: units[id].mileage,
    currentHours: null,
    minStaffing: 4,
    isArchived: false,
    hasDeficiency: false,
    deficiencySince: null,
    requiredEvocLevelId: null,
    registrationExpiration: null,
    inspectionExpiration: null,
    insuranceExpiration: null,
    warrantyExpiration: null,
    expirations: [],
    apparatusType: types[units[id].typeIndex],
    statusRecord: inService,
    requiredEvocLevel: null,
  });
  const engine = {
    ...listItem(ENGINE),
    vin: null,
    licensePlate: null,
    licenseState: null,
    radioId: null,
    assetTag: null,
    statusReason: null,
    statusChangedAt: null,
    statusChangedBy: null,
    bodyManufacturer: null,
    color: null,
    fuelType: 'diesel',
    fuelCapacityGallons: 65,
    seatingCapacity: 6,
    gvwr: null,
    crewPositions: null,
    pumpCapacityGpm: 1500,
    tankCapacityGallons: 750,
    foamCapacityGallons: null,
    ladderLengthFeet: null,
    currentLocationId: null,
    mileageUpdatedAt: null,
    hoursUpdatedAt: null,
    purchaseDate: null,
    purchasePrice: null,
    purchaseVendor: null,
    purchaseOrderNumber: null,
    inServiceDate: null,
    isFinanced: false,
    financingCompany: null,
    financingEndDate: null,
    monthlyPayment: null,
    originalValue: null,
    currentValue: null,
    valueUpdatedAt: null,
    depreciationMethod: null,
    depreciationYears: null,
    salvageValue: null,
    extendedWarrantyExpiration: null,
    warrantyProvider: null,
    warrantyNotes: null,
    insurancePolicyNumber: null,
    insuranceProvider: null,
    archivedAt: null,
    archivedBy: null,
    soldDate: null,
    soldPrice: null,
    soldTo: null,
    soldToContact: null,
    disposalDate: null,
    disposalMethod: null,
    disposalReason: null,
    disposalNotes: null,
    nfpaTrackingEnabled: false,
    description: null,
    notes: null,
    createdBy: null,
    createdAt: stamp,
    updatedAt: stamp,
  };
  return { today, stamp, types, inService, mtypes, units, listItem, engine };
}

type Fixtures = ReturnType<typeof fixtures>;

/** ApparatusMaintenanceResponse for a stored record. */
function record(
  f: Fixtures,
  fields: Record<string, unknown> & { apparatusId: string; maintenanceTypeId: string }
): Rec {
  const n = state.records.length + 1;
  return {
    id: `maint-${n}`,
    organizationId: ORG,
    componentId: null,
    serviceProviderId: null,
    scheduledDate: null,
    dueDate: null,
    completedDate: null,
    performedBy: null,
    description: null,
    workPerformed: null,
    findings: null,
    mileageAtService: null,
    hoursAtService: null,
    cost: null,
    vendor: null,
    invoiceNumber: null,
    nextDueDate: null,
    nextDueMileage: null,
    nextDueHours: null,
    notes: null,
    attachments: null,
    isCompleted: false,
    isOverdue: false,
    completedBy: null,
    createdBy: 'test-user-id',
    isHistoric: false,
    occurredDate: null,
    historicSource: null,
    createdAt: zoned(f.today, 8, n).toISOString(),
    updatedAt: zoned(f.today, 8, n).toISOString(),
    ...fields,
    maintenanceType: f.mtypes.find((t) => t.id === fields.maintenanceTypeId),
  };
}

/**
 * ApparatusService.get_maintenance_due: open records due on or before
 * today + daysAhead, or flagged overdue (include_overdue). A record with no
 * due date is not due, whatever its next-due fields say.
 */
function maintenanceDue(f: Fixtures, daysAhead: number, includeOverdue: boolean) {
  const today = dayKey(f.today);
  const until = dayKey(zoneDay(daysAhead));
  const due = (r: Rec) => typeof r.dueDate === 'string' && r.dueDate <= until;
  return state.records
    .filter(
      (r) =>
        r.isCompleted === false &&
        (includeOverdue ? due(r) || r.isOverdue === true : due(r) && String(r.dueDate) >= today)
    )
    .sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)))
    .map((r) => ({
      id: r.id,
      apparatusId: r.apparatusId,
      apparatusUnitNumber: f.units[r.apparatusId as keyof Fixtures['units']].unitNumber,
      maintenanceTypeName: f.mtypes.find((t) => t.id === r.maintenanceTypeId)?.name ?? '',
      dueDate: r.dueDate ?? null,
      dueMileage: null,
      dueHours: null,
      isOverdue: r.isOverdue,
    }));
}

async function mock(page: Page, f: Fixtures) {
  // Registered first, so consulted last: a request under this prefix that no
  // route below answered would otherwise get the signIn fixtures.
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/apparatus'),
    (route) => {
      const req = route.request();
      if (req.method() === 'GET') state.unmocked.add(new URL(req.url()).pathname);
      else state.writes.push(`${req.method()} ${new URL(req.url()).pathname}`);
      return route.fallback();
    }
  );
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, {
      configured: true,
      enabled_modules: ['events', 'training', 'scheduling', 'inventory', 'apparatus'],
      module_settings: {},
    })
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
  await page.route('**/api/v1/apparatus/nfpa-settings', (route) =>
    json(route, { enabled: false, defaultForOrganizationType: false, explicitChoice: null })
  );
  await page.route('**/api/v1/apparatus/types**', (route) => json(route, f.types));
  await page.route('**/api/v1/apparatus/statuses**', (route) => json(route, [f.inService]));
  await page.route('**/api/v1/apparatus/maintenance-types**', (route) => json(route, f.mtypes));
  await page.route(
    (url) => url.pathname === '/api/v1/apparatus',
    (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      return json(route, {
        items: [f.listItem(ENGINE), f.listItem(LADDER)],
        total: 2,
        page: 1,
        pageSize: 25,
        totalPages: 1,
      });
    }
  );
  await page.route('**/api/v1/apparatus/summary', (route) => {
    // get_fleet_summary counts get_maintenance_due(days_ahead=30) as it stands.
    const due = maintenanceDue(f, 30, true);
    return json(route, {
      totalApparatus: 2,
      inServiceCount: 2,
      outOfServiceCount: 0,
      inMaintenanceCount: 0,
      reserveCount: 0,
      archivedCount: 0,
      byType: { Engine: 1, 'Ladder/Aerial': 1 },
      maintenanceDueSoon: due.length,
      maintenanceOverdue: due.filter((d) => d.isOverdue).length,
      registrationsExpiringSoon: 0,
      inspectionsExpiringSoon: 0,
      insuranceExpiringSoon: 0,
    });
  });
  await page.route(
    (url) => url.pathname === `/api/v1/apparatus/${ENGINE}`,
    (route) => (route.request().method() === 'GET' ? json(route, f.engine) : route.fallback())
  );
  await page.route('**/api/v1/apparatus/maintenance/due**', (route) => {
    const url = new URL(route.request().url());
    const days = Number(url.searchParams.get('days_ahead') ?? '30');
    const overdue = url.searchParams.get('include_overdue') !== 'false';
    const rows = maintenanceDue(f, days, overdue);
    state.due.push({ query: url.search, ids: rows.map((r) => r.id) });
    return json(route, rows);
  });
  await page.route(
    (url) => url.pathname === '/api/v1/apparatus/maintenance',
    (route) => {
      const req = route.request();
      if (req.method() === 'GET') {
        const id = new URL(req.url()).searchParams.get('apparatus_id');
        expect(id).toBe(ENGINE);
        const mine = state.records.filter((r) => r.apparatusId === id);
        return json(
          route,
          mine.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
        );
      }
      if (req.method() !== 'POST') return route.fallback();
      const body = req.postDataJSON() as Record<string, unknown> & {
        apparatusId: string;
        maintenanceTypeId: string;
        isCompleted?: boolean;
        dueDate?: string;
        completedDate?: string;
      };
      state.posts.push(body);
      // create_maintenance_record: a completed record with no date gets the
      // department's today; an open one past its due date is flagged overdue.
      const completed = body.isCompleted === true;
      const stored = record(f, {
        ...body,
        isCompleted: completed,
        completedDate: completed ? (body.completedDate ?? dayKey(f.today)) : (body.completedDate ?? null),
        completedBy: completed ? 'test-user-id' : null,
        isOverdue: !completed && typeof body.dueDate === 'string' && body.dueDate < dayKey(f.today),
      });
      state.records.push(stored);
      return json(route, stored, 201);
    }
  );
}

const seen = (l: Locator) => l.locator('visible=true').first();

async function goInApp(page: Page, path: string) {
  await page.evaluate((to) => {
    window.history.pushState({}, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
  await settle(page);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8hm-maintenance-due', async ({ page }) => {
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

  const f = fixtures();
  const today = dayKey(f.today);
  const nextDue = dayKey(zoneDay(NEXT_IN));
  const shownDate = (key: string) => {
    const [y, m, d] = key.split('-').map(Number);
    return `${m}/${d}/${y}`;
  };

  // What the department already holds: Engine 3's brake inspection from four
  // months ago, done, with a Next Due Date that now falls inside the window,
  // and Ladder 1's annual inspection, booked but 75 days out.
  state.records.push(
    record(f, {
      apparatusId: ENGINE,
      maintenanceTypeId: BRAKES,
      isCompleted: true,
      completedDate: dayKey(zoneDay(-160)),
      nextDueDate: dayKey(zoneDay(20)),
      vendor: VENDOR,
      createdAt: zoned(zoneDay(-160), 9, 0).toISOString(),
      updatedAt: zoned(zoneDay(-160), 9, 0).toISOString(),
    }),
    record(f, {
      apparatusId: LADDER,
      maintenanceTypeId: ANNUAL,
      dueDate: dayKey(zoneDay(75)),
      createdAt: zoned(zoneDay(-30), 9, 0).toISOString(),
      updatedAt: zoned(zoneDay(-30), 9, 0).toISOString(),
    })
  );

  await prepare(page);
  await page.clock.setFixedTime(zoned(f.today, 10, 0));
  await signIn(page, { permissions: ['apparatus.view', 'apparatus.manage'] });
  await mock(page, f);
  await page.goto(`/apparatus/${ENGINE}`);

  const main = page.getByRole('main');
  await main.getByRole('heading', { name: 'Quick Stats' }).waitFor();
  await settle(page);

  const dialog = page.getByRole('dialog', { name: 'Add Maintenance Record' });
  const typeSelect = dialog.getByRole('combobox', { name: /^Maintenance Type/ });
  const completedBox = dialog.getByRole('checkbox', { name: 'Mark as completed' });
  const dueDate = dialog.getByLabel('Due Date', { exact: true });
  const completedDate = dialog.getByLabel('Completed Date', { exact: true });
  const nextDueDate = dialog.getByLabel('Next Due Date', { exact: true });
  const vendor = dialog.getByRole('textbox', { name: /^Vendor/ });
  const hint = dialog.getByText(/^The Next Due fields are kept on this record\./);
  const addRecord = main.getByRole('button', { name: 'Add Record', exact: true });
  const submit = dialog.getByRole('button', { name: 'Add Record', exact: true });
  const tile = main.getByRole('link', { name: /Maintenance Due/ });
  const records = main.locator('.card-secondary');

  await recordShots(page, '8hm-maintenance-due', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(500);
      const tab = main.getByRole('button', { name: 'Maintenance', exact: true });
      await tab.evaluate((el) => el.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }));
      await page.waitForTimeout(500);
      await tap(page, tab);
      await expect(records).toHaveCount(1);
      await expect(records.first()).toContainText('Brake Inspection');
      await settle(page);
      await tap(page, addRecord);
      await dialog.waitFor();
      await settle(page);
    });

    await shot('done', async () => {
      await choose(page, typeSelect, OIL);
      await tap(page, completedBox);
      await expect(completedBox).toBeChecked();
      await tap(page, completedDate);
      await completedDate.fill(today);
      await page.waitForTimeout(200);
    });

    await shot('next', async () => {
      await tap(page, vendor);
      await vendor.fill(VENDOR);
      await tap(page, nextDueDate);
      await nextDueDate.fill(nextDue);
      // The note above the Next Due fields stays in view as the date is set.
      await expect(hint).toBeInViewport();
      await page.waitForTimeout(300);
      await tap(page, submit);
      await expect.poll(() => state.posts.length).toBe(1);
      await dialog.waitFor({ state: 'hidden' });
      await expect(records).toHaveCount(2);
      await expect(records.first()).toContainText('Oil Change');
      await expect(records.first()).toContainText(`Completed ${shownDate(today)}`);
      await settle(page);
    });

    await shot('fleet', async () => {
      await goInApp(page, '/apparatus');
      await expect(tile).toContainText('0');
      await centre(page, tile);
      await page.waitForTimeout(500);
      await tap(page, tile);
      await expect(main.getByText('0 maintenance items due in the next 30 days or overdue')).toBeVisible();
      const empty = main.getByText('No apparatus maintenance is due in the next 30 days.');
      await expect(empty).toBeVisible();
      // The list opens below the tiles, off a phone's screen.
      await centre(page, empty);
    });

    await shot('again', async () => {
      await goInApp(page, `/apparatus/${ENGINE}?tab=maintenance`);
      await expect(records).toHaveCount(2);
      await tap(page, addRecord);
      await dialog.waitFor();
      await choose(page, typeSelect, OIL);
      await expect(completedBox).not.toBeChecked();
      await tap(page, dueDate);
      await dueDate.fill(nextDue);
      await page.waitForTimeout(300);
      await tap(page, submit);
      await expect.poll(() => state.posts.length).toBe(2);
      await dialog.waitFor({ state: 'hidden' });
      await expect(records).toHaveCount(3);
      await expect(records.first()).toContainText(`Due ${shownDate(nextDue)}`);
      await expect(records.first()).toContainText('Pending');
      await settle(page);
    });

    const item = main.getByRole('link', { name: /Engine 3/ }).filter({ hasText: 'Oil Change' });
    await shot('listed', async () => {
      await goInApp(page, '/apparatus');
      await expect(tile).toContainText('1');
      await centre(page, tile);
      await page.waitForTimeout(300);
      await tap(page, tile);
      await expect(main.getByText('1 maintenance item due in the next 30 days or overdue')).toBeVisible();
      await expect(item).toContainText(shownDate(nextDue));
      await centre(page, item);
    });

    await shot('window', async () => {
      await expect(seen(item)).toBeVisible();
    });
  });

  expect(state.posts).toEqual([
    {
      apparatusId: ENGINE,
      maintenanceTypeId: OIL,
      isCompleted: true,
      completedDate: today,
      vendor: VENDOR,
      nextDueDate: nextDue,
    },
    {
      apparatusId: ENGINE,
      maintenanceTypeId: OIL,
      isCompleted: false,
      dueDate: nextDue,
    },
  ]);
  expect(state.writes).toEqual([]);
  // Every maintenance-due request asked for the tile's window, overdue
  // included; Ladder 1's inspection (75 days out) and both completed records
  // were never returned, and the next oil change only once it had a record.
  const second = state.records.find((r) => r.dueDate === nextDue)?.id;
  expect(second).toBeDefined();
  expect(state.due.length).toBeGreaterThanOrEqual(2);
  for (const d of state.due) expect(d.query).toBe('?days_ahead=30&include_overdue=true');
  expect(state.due[0]?.ids).toEqual([]);
  expect(state.due.at(-1)?.ids).toEqual([second]);
  expect([...state.unmocked]).toEqual([]);
});
