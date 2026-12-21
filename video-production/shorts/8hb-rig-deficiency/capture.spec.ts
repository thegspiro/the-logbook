import { expect, test, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
  dayKey,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';

/**
 * Short 8HB — "Why a Rig Shows Deficiency", on a phone, as an officer who can
 * view apparatus and equipment check results (apparatus.view,
 * inventory.check_view).
 *
 * The apparatus list's Engine 3 row carries the Deficiency badge beside its
 * In Service status (has_deficiency). The engine's page carries it in the
 * header too, and under the header the sentence ApparatusDetailHeader writes:
 * the day the check found the problem (deficiency_since, the day
 * EquipmentCheckService._update_apparatus_deficiency set it), and that the
 * badge clears on the next passing check while logging a repair does not.
 * See what was found → opens Check Reports at
 * /inventory/admin/checklists/reports?tab=failures&from=<that day>, which
 * starts the range there because the day is older than the page's default
 * 30 days, and lists the morning check's failures under that day.
 *
 * Asserted: the list request (page 1 of 25, unarchived), the engine's GET,
 * the link's URL, and the failure log's query (date_from the deficiency day,
 * date_to today, 25 from row 0, no apparatus filter: the link does not pass
 * one, so the log is the fleet's). Nothing is written, and no GET under the
 * apparatus or equipment-check prefixes reaches the signIn fixtures.
 *
 * Every unit, name and note is invented; no brand names.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const ENGINE_ID = 'app-engine-3';
/** How long ago the check found the problem: past the reports page's default 30 days. */
const DAYS_AGO = 34;

const state = {
  lists: [] as Record<string, string>[],
  engineReads: 0,
  failures: [] as Record<string, string>[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

/** Everything the capture shows, built from the capture day (read inside the test). */
function fixtures() {
  const stamp = zoned(zoneDay(-400), 9, 0).toISOString();
  const foundDay = zoneDay(-DAYS_AGO);
  const found = zoned(foundDay, 7, 42);
  const type = (id: string, name: string, code: string, sortOrder: number) => ({
    id,
    organizationId: null,
    name,
    code,
    description: null,
    category: code === 'ambulance' ? 'ems' : 'fire',
    isSystem: true,
    defaultType: null,
    icon: null,
    color: '#991b1b',
    sortOrder,
    isActive: true,
    createdAt: stamp,
    updatedAt: stamp,
  });
  const types = [
    type('type-engine', 'Engine', 'engine', 1),
    type('type-ladder', 'Ladder', 'ladder', 2),
    type('type-ambulance', 'Ambulance', 'ambulance', 3),
  ];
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
  const unit = (
    id: string,
    unitNumber: string,
    typeIndex: number,
    year: number,
    model: string,
    deficient: boolean,
    mileage: number
  ) => ({
    id,
    organizationId: ORG,
    unitNumber,
    name: null,
    vin: null,
    licensePlate: null,
    licenseState: null,
    radioId: null,
    assetTag: null,
    apparatusTypeId: types[typeIndex]?.id ?? '',
    statusId: inService.id,
    statusReason: null,
    statusChangedAt: null,
    statusChangedBy: null,
    year,
    make: 'Example Coachworks',
    model,
    bodyManufacturer: null,
    color: null,
    fuelType: 'diesel',
    fuelCapacityGallons: 65,
    seatingCapacity: 6,
    gvwr: null,
    minStaffing: 4,
    crewPositions: null,
    requiredEvocLevelId: null,
    pumpCapacityGpm: null,
    tankCapacityGallons: null,
    foamCapacityGallons: null,
    ladderLengthFeet: null,
    primaryStationId: null,
    currentLocationId: null,
    currentMileage: mileage,
    currentHours: null,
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
    warrantyExpiration: null,
    extendedWarrantyExpiration: null,
    warrantyProvider: null,
    warrantyNotes: null,
    insurancePolicyNumber: null,
    insuranceProvider: null,
    insuranceExpiration: null,
    registrationExpiration: null,
    inspectionExpiration: null,
    expirations: [],
    isArchived: false,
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
    // Set by the failed check, as _update_apparatus_deficiency does.
    hasDeficiency: deficient,
    deficiencySince: deficient ? found.toISOString() : null,
    description: null,
    notes: null,
    createdBy: null,
    createdAt: stamp,
    updatedAt: stamp,
    apparatusType: types[typeIndex],
    statusRecord: inService,
  });
  const units = [
    unit('app-engine-1', 'Engine 1', 0, 2019, 'Pumper 1500', false, 41250),
    unit(ENGINE_ID, 'Engine 3', 0, 2016, 'Pumper 1250', true, 68420),
    unit('app-ladder-2', 'Ladder 2', 1, 2021, 'Aerial 100', false, 22310),
    unit('app-medic-2', 'Medic 2', 2, 2022, 'Type III Box', false, 30875),
  ];
  // FailureLogRecord rows for the morning check that set the flag.
  const failure = (n: number, compartment: string, item: string, extra: Record<string, unknown>) => ({
    id: `res-e3-${n}`,
    checkId: 'chk-e3-0001',
    checkedAt: found.toISOString(),
    apparatusId: ENGINE_ID,
    apparatusName: 'Engine 3',
    compartmentName: compartment,
    itemName: item,
    status: 'fail',
    checkedByName: 'Jordan Ellery',
    ...extra,
  });
  const failures = [
    failure(1, 'Cab — Officer Side', 'SCBA Cylinder, Seat 2', {
      checkType: 'level',
      notes: 'Gauge reads below half',
    }),
    failure(2, 'Driver Side Compartment 2', 'Hydraulic Spreader Battery', {
      checkType: 'function',
      notes: 'Will not hold a charge',
    }),
    failure(3, 'Officer Side Compartment 1', 'Portable Scene Light', {
      checkType: 'function',
      notes: 'Does not switch on',
    }),
  ];
  return { stamp, foundDay, types, inService, units, failures };
}

async function mock(page: Page, f: ReturnType<typeof fixtures>) {
  // Registered first, so consulted last: a request under these prefixes that
  // no route below answered would otherwise get the signIn fixtures.
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/apparatus') || url.pathname.startsWith('/api/v1/equipment-checks'),
    (route) => {
      const req = route.request();
      if (req.method() === 'GET') state.unmocked.add(new URL(req.url()).pathname);
      else state.writes.push(`${req.method()} ${new URL(req.url()).pathname}`);
      return route.fallback();
    }
  );
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  // The app shell's own reads, answered as for an officer who leads nothing else.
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
  await page.route(
    (url) => url.pathname === '/api/v1/apparatus',
    (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      state.lists.push(Object.fromEntries(new URL(route.request().url()).searchParams));
      return json(route, { items: f.units, total: f.units.length, page: 1, pageSize: 25, totalPages: 1 });
    }
  );
  await page.route(
    (url) => url.pathname === `/api/v1/apparatus/${ENGINE_ID}`,
    (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      state.engineReads += 1;
      return json(route, f.units[1]);
    }
  );
  await page.route(
    (url) => url.pathname === '/api/v1/equipment-checks/reports/failures',
    (route) => {
      const q = new URL(route.request().url()).searchParams;
      state.failures.push(Object.fromEntries(q));
      return json(route, { items: f.failures, total: f.failures.length });
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8hb-rig-deficiency', async ({ page }) => {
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
  const today = dayKey(zoneDay(0));
  const from = dayKey(f.foundDay);
  const [y, m, d] = from.split('-').map(Number);
  const foundText = `${m}/${d}/${y}`;

  await prepare(page);
  await page.clock.setFixedTime(zoned(zoneDay(0), 10, 0));
  await signIn(page, { permissions: ['apparatus.view', 'inventory.view', 'inventory.check_view'] });
  await mock(page, f);
  await page.goto('/apparatus');

  const main = page.getByRole('main');
  const row = main.getByRole('row').filter({ hasText: 'Engine 3' });
  const badge = row.locator('td[data-label="Status"]').getByText('Deficiency', { exact: true });
  await badge.waitFor();
  await settle(page);

  await recordShots(page, '8hb-rig-deficiency', async (shot) => {
    await shot('hook', async () => {
      await expect(row.locator('td[data-label="Status"]')).toContainText('IN SERVICE');
      await expect(main.getByRole('row').filter({ hasText: 'Engine 1' }).getByText('Deficiency')).toHaveCount(0);
      await centre(page, row);
      await page.waitForTimeout(1200);
    });

    const notice = main.getByText(/^An equipment check on this apparatus found a problem/);
    await shot('open', async () => {
      await page.waitForTimeout(1200);
      await tap(page, row.getByRole('button', { name: 'View Engine 3', exact: true }));
      await page.waitForURL(`**/apparatus/${ENGINE_ID}`);
      await notice.waitFor();
      await settle(page);
      const heading = main.getByRole('heading', { name: /Engine 3/ }).first();
      await expect(heading).toContainText('IN SERVICE');
      await expect(heading).toContainText('Deficiency');
      await page.evaluate(() => window.scrollTo({ top: 0 }));
      await page.waitForTimeout(600);
    });

    await shot('when', async () => {
      await expect(notice).toContainText(`An equipment check on this apparatus found a problem on ${foundText}.`);
      await centre(page, notice);
      await page.waitForTimeout(1200);
    });

    const link = notice.getByRole('link', { name: 'See what was found →', exact: true });
    await shot('repair', async () => {
      await expect(notice).toContainText(
        'The Deficiency badge clears when the next check passes; logging a repair does not clear it.'
      );
      await page.waitForTimeout(1500);
    });

    await shot('link', async () => {
      await expect(link).toHaveAttribute('href', `/inventory/admin/checklists/reports?tab=failures&from=${from}`);
      await page.waitForTimeout(900);
      await tap(page, link);
      await page.waitForURL(`**/inventory/admin/checklists/reports?tab=failures&from=${from}`);
      await main.getByRole('region', { name: 'Failure log' }).waitFor();
      await settle(page);
    });

    await shot('failures', async () => {
      await expect(main.getByRole('heading', { name: 'Equipment Check Reports' })).toBeVisible();
      await expect(main.getByRole('button', { name: 'Failures', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(main.getByText('3 total failures', { exact: true })).toBeVisible();
      await page.waitForTimeout(1200);
      await centre(page, main.getByText('Hydraulic Spreader Battery', { exact: true }));
      await page.waitForTimeout(1500);
    });
  });

  const distinctLists = state.lists.filter((q, i) => JSON.stringify(q) !== JSON.stringify(state.lists[i - 1]));
  expect(distinctLists).toEqual([{ is_archived: 'false', page: '1', page_size: '25' }]);
  expect(state.engineReads).toBeGreaterThan(0);
  const distinctFailures = state.failures.filter((q, i) => JSON.stringify(q) !== JSON.stringify(state.failures[i - 1]));
  expect(distinctFailures).toEqual([{ date_from: from, date_to: today, limit: '25', offset: '0' }]);
  expect(state.writes).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
