import { expect, test, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { DEFAULT_SETTINGS } from '../../../frontend/src/modules/scheduling/types/shiftSettings';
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
 * Short 8HJ — "A Late Fuel Receipt Never Rolls the Odometer Back", on a phone,
 * as an officer who can view and edit apparatus (apparatus.view,
 * apparatus.edit; FuelLogsTab offers Add Fuel Log for maintenance, edit or
 * manage, matching the endpoint's gate).
 *
 * Utility 4 reads 51,820 miles on its Overview. On its Fuel Logs tab, Add Fuel
 * Log takes today's fill: Diesel (the form's default), 22.4 gallons at 3.199, which
 * FuelLogModal's handlePriceChange turns into a Total Cost of 71.66, and a
 * Mileage at Fill of 52,000. Then last month's receipt: 24.1 gallons at 3.059
 * (73.72) and 48,000 miles. The table lists both, newest first, each with its
 * own reading. Edit then reads the vehicle afresh (ApparatusFormPage fetches it
 * on open), and Current Mileage is 52,000: the first fill raised it, the late
 * one did not lower it.
 *
 * The stand-in server applies the rule ApparatusService.create_fuel_log does
 * through _advance_meter: a fill's reading becomes the vehicle's only when the
 * vehicle has none or the fill's is higher. Asserted: the two POST
 * /apparatus/fuel-logs bodies field by field (fuelDate is local noon on the
 * chosen day, as the modal sends it), that nothing else is written (no
 * apparatus PATCH or PUT at all, so nothing lowers the mileage), the edit
 * page's Current Mileage, and that no GET is left unmocked.
 *
 * Every unit, make and figure is invented; no brand names.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG = 'org-1';
const UNIT_ID = 'app-utility-4';
/** How many days before the capture day the late receipt is dated. */
const LATE_DAYS_AGO = 26;

const state = {
  mileage: 51820,
  logs: [] as Record<string, unknown>[],
  posts: [] as Record<string, unknown>[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

/** Everything the capture shows, built from the capture day (read inside the test). */
function fixtures() {
  const stamp = zoned(zoneDay(-400), 9, 0).toISOString();
  const type = (id: string, name: string, code: string, sortOrder: number) => ({
    id,
    organizationId: null,
    name,
    code,
    description: null,
    category: code === 'ambulance' ? 'ems' : code === 'utility' ? 'support' : 'fire',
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
    type('type-ambulance', 'Ambulance', 'ambulance', 2),
    type('type-utility', 'Utility', 'utility', 3),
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
  /** The vehicle as the server holds it now, mileage included. */
  const unit = () => ({
    id: UNIT_ID,
    organizationId: ORG,
    unitNumber: 'Utility 4',
    name: null,
    vin: null,
    licensePlate: null,
    licenseState: null,
    radioId: null,
    assetTag: null,
    apparatusTypeId: 'type-utility',
    statusId: inService.id,
    statusReason: null,
    statusChangedAt: null,
    statusChangedBy: null,
    year: 2021,
    make: 'Example Motors',
    model: 'Crew Cab Pickup',
    bodyManufacturer: null,
    color: null,
    fuelType: 'diesel',
    fuelCapacityGallons: 26,
    seatingCapacity: 5,
    gvwr: null,
    minStaffing: 1,
    crewPositions: null,
    requiredEvocLevelId: null,
    pumpCapacityGpm: null,
    tankCapacityGallons: null,
    foamCapacityGallons: null,
    ladderLengthFeet: null,
    primaryStationId: null,
    currentLocationId: null,
    currentMileage: state.mileage,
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
    hasDeficiency: false,
    deficiencySince: null,
    description: null,
    notes: null,
    createdBy: null,
    createdAt: stamp,
    updatedAt: stamp,
    apparatusType: types[2],
    statusRecord: inService,
  });
  return { stamp, types, inService, unit };
}

/** Pydantic's Decimal form: a string with the column's scale. */
const decimal = (n: unknown, places: number) => (n == null ? null : Number(n).toFixed(places));

async function mock(page: Page, f: ReturnType<typeof fixtures>) {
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
  await page.route('**/api/v1/apparatus/evoc-levels**', (route) => json(route, []));
  // The edit page reads the department's crew seat names for Crew Positions.
  await page.route('**/api/v1/scheduling/shift-settings', (route) =>
    json(route, { settings: DEFAULT_SETTINGS, stored: false })
  );
  await page.route(
    (url) => url.pathname === `/api/v1/apparatus/${UNIT_ID}`,
    (route) => (route.request().method() === 'GET' ? json(route, f.unit()) : route.fallback())
  );
  await page.route(
    (url) => url.pathname === '/api/v1/apparatus/fuel-logs',
    (route) => {
      const req = route.request();
      if (req.method() === 'GET') {
        expect(new URL(req.url()).searchParams.get('apparatus_id')).toBe(UNIT_ID);
        const newestFirst = [...state.logs].sort((a, b) => String(b.fuelDate).localeCompare(String(a.fuelDate)));
        return json(route, newestFirst);
      }
      if (req.method() !== 'POST') return route.fallback();
      const body = req.postDataJSON() as Record<string, unknown>;
      state.posts.push(body);
      // ApparatusService._advance_meter: the fill's reading becomes the
      // vehicle's only when the vehicle has none or the fill's is higher.
      const reading = body.mileageAtFill;
      if (typeof reading === 'number' && reading > 0 && reading > state.mileage) state.mileage = reading;
      const log = {
        id: `fuel-${state.posts.length}`,
        organizationId: ORG,
        apparatusId: body.apparatusId,
        fuelDate: body.fuelDate,
        fuelType: body.fuelType,
        gallons: decimal(body.gallons, 3),
        pricePerGallon: decimal(body.pricePerGallon, 3),
        totalCost: decimal(body.totalCost, 2),
        mileageAtFill: body.mileageAtFill ?? null,
        hoursAtFill: decimal(body.hoursAtFill, 2),
        isFullTank: body.isFullTank ?? true,
        stationName: body.stationName ?? null,
        stationAddress: body.stationAddress ?? null,
        notes: body.notes ?? null,
        recordedBy: 'test-user-id',
        createdAt: new Date().toISOString(),
      };
      state.logs.push(log);
      return json(route, log, 201);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8hj-fuel-log', async ({ page }) => {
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
  const today = zoneDay(0);
  const lateDay = zoneDay(-LATE_DAYS_AGO);
  const shownDate = (day: Date) => {
    const [y, m, d] = dayKey(day).split('-').map(Number);
    return `${m}/${d}/${y}`;
  };

  await prepare(page);
  await page.clock.setFixedTime(zoned(today, 10, 0));
  await signIn(page, { permissions: ['apparatus.view', 'apparatus.edit'] });
  await mock(page, f);
  await page.goto(`/apparatus/${UNIT_ID}`);

  const main = page.getByRole('main');
  const quickStats = main.getByRole('heading', { name: 'Quick Stats' });
  await quickStats.waitFor();
  await settle(page);

  const dialog = page.getByRole('dialog', { name: 'Add Fuel Log' });
  const date = dialog.getByRole('textbox', { name: 'Date', exact: true });
  const fuelType = dialog.getByRole('combobox', { name: 'Fuel Type', exact: true });
  const gallons = dialog.getByRole('spinbutton', { name: 'Gallons', exact: true });
  const price = dialog.getByRole('spinbutton', { name: 'Price / Gallon ($)', exact: true });
  const total = dialog.getByRole('spinbutton', { name: 'Total Cost ($)', exact: true });
  const mileage = dialog.getByRole('spinbutton', { name: 'Mileage at Fill', exact: true });
  const openForm = main.getByRole('button', { name: 'Add Fuel Log', exact: true });
  const submit = dialog.getByRole('button', { name: 'Add Fuel Log', exact: true });
  const rows = main.getByRole('row').filter({ has: page.locator('td') });

  await recordShots(page, '8hj-fuel-log', async (shot) => {
    await shot('hook', async () => {
      const stat = quickStats.locator('xpath=..');
      await expect(stat).toContainText('Mileage');
      await expect(stat).toContainText('51,820');
      await centre(page, quickStats);
      await page.waitForTimeout(1300);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(700);
      const tab = main.getByRole('button', { name: 'Fuel Logs', exact: true });
      // The tab strip scrolls sideways on a phone; bring the tab fully in.
      await tab.evaluate((el) => el.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }));
      await page.waitForTimeout(600);
      await tap(page, tab);
      await openForm.waitFor();
      await settle(page);
    });

    await shot('add', async () => {
      await tap(page, openForm);
      await dialog.waitFor();
      await expect(date).toHaveValue(dayKey(today));
      await expect(fuelType).toHaveValue('diesel');
      await centre(page, fuelType);
      await page.waitForTimeout(900);
      await tap(page, gallons);
      await gallons.pressSequentially('22.4', { delay: 90 });
    });

    await shot('price', async () => {
      await tap(page, price);
      await price.pressSequentially('3.199', { delay: 90 });
      await expect(total).toHaveValue('71.66');
      await centre(page, total);
      await page.waitForTimeout(900);
    });

    await shot('save', async () => {
      await tap(page, mileage);
      await mileage.pressSequentially('52000', { delay: 70 });
      await tap(page, submit);
      await expect.poll(() => state.posts.length).toBe(1);
      await dialog.waitFor({ state: 'hidden' });
      await expect(rows).toHaveCount(1);
      await settle(page);
    });

    await shot('late', async () => {
      await tap(page, openForm);
      await dialog.waitFor();
      await date.focus();
      await date.fill(dayKey(lateDay));
      await expect(fuelType).toHaveValue('diesel');
      await gallons.focus();
      await gallons.pressSequentially('24.1', { delay: 40 });
      await price.focus();
      await price.pressSequentially('3.059', { delay: 40 });
      await expect(total).toHaveValue('73.72');
      await mileage.focus();
      await mileage.pressSequentially('48000', { delay: 50 });
      await tap(page, submit);
      await expect.poll(() => state.posts.length).toBe(2);
      await dialog.waitFor({ state: 'hidden' });
      await expect(rows).toHaveCount(2);
      await settle(page);
    });

    await shot('kept', async () => {
      const late = rows.nth(1);
      await expect(rows.nth(0).locator('td[data-label="Date"]')).toHaveText(shownDate(today));
      await expect(rows.nth(0).locator('td[data-label="Mileage"]')).toHaveText('52,000');
      await expect(late.locator('td[data-label="Date"]')).toHaveText(shownDate(lateDay));
      await expect(late.locator('td[data-label="Mileage"]')).toHaveText('48,000');
      await expect(late.locator('td[data-label="Cost"]')).toContainText('73.72');
      await centre(page, late);
      await page.waitForTimeout(1500);
    });

    const current = main.getByRole('spinbutton', { name: 'Current Mileage', exact: true });
    await shot('edit', async () => {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(700);
      await tap(page, main.getByRole('button', { name: 'Edit', exact: true }));
      await page.waitForURL(`**/apparatus/${UNIT_ID}/edit`);
      await expect(current).toHaveValue('52000');
      await settle(page);
      await centre(page, main.getByRole('heading', { name: 'Usage Tracking' }));
      await page.waitForTimeout(1200);
    });

    await shot('correct', async () => {
      await expect(current).toHaveValue('52000');
      await page.waitForTimeout(1500);
    });
  });

  const fill = (day: Date) => zoned(day, 12, 0).toISOString();
  expect(state.posts).toEqual([
    {
      apparatusId: UNIT_ID,
      fuelDate: fill(today),
      fuelType: 'diesel',
      gallons: 22.4,
      pricePerGallon: 3.199,
      totalCost: 71.66,
      mileageAtFill: 52000,
      isFullTank: true,
    },
    {
      apparatusId: UNIT_ID,
      fuelDate: fill(lateDay),
      fuelType: 'diesel',
      gallons: 24.1,
      pricePerGallon: 3.059,
      totalCost: 73.72,
      mileageAtFill: 48000,
      isFullTank: true,
    },
  ]);
  // Only the two fills were written: no PATCH or PUT touched the vehicle, so
  // nothing but the never-down rule decided its mileage.
  expect(state.writes).toEqual([]);
  expect(state.mileage).toBe(52000);
  expect([...state.unmocked]).toEqual([]);
});
