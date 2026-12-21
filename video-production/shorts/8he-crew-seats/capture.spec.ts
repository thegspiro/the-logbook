import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { DEFAULT_SETTINGS } from '../../../frontend/src/modules/scheduling/types/shiftSettings';
import {
  DEV_SERVER,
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
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8HE — "Crew Seats", on a phone.
 *
 * Engine 2's page, **Edit**, and under Staffing & Specifications the **Crew
 * Positions / Seats** list (ApparatusFormPage). Each seat is a select offering
 * the nine built-in crew positions (`CREW_POSITION_CODES`, labelled by
 * `positionLabel`) followed by the department's own scheduling positions
 * (`getPositionOptions`, read from `GET /scheduling/shift-settings`), each
 * option followed by the ranks whose `eligible_positions` include it.
 *
 * The engine was saved with seats officer, `nozzle`, firefighter. The second
 * matches no current position, so its select shows "nozzle (legacy
 * position)" until Driver/Operator replaces it. **Add
 * Seat** adds a fourth seat, set to Firefighter again (a repeat), and a fifth,
 * set to the department's own Rescue Tech. **Save Changes** is asserted to
 * PATCH `/apparatus/{id}` with `crewPositions` in riding order (the apparatus
 * API is camelCase).
 *
 * Then Scheduling's **Create Shift** (`?create=shift`): choosing Engine 2
 * lists "Positions on Engine 2:" from `GET /scheduling/apparatus-options`,
 * which serves the saved seats normalized to slots, and **Create Shift** is
 * asserted to POST `/scheduling/shifts` with those slots as `positions`. The
 * backend does the same for a shift created with the apparatus and no seats
 * of its own (`SchedulingService.create_shift`). The board then moves to the
 * shift's day, and its seat list reads Officer, Driver/Operator, Firefighter,
 * Firefighter, Rescue Tech.
 *
 * Every name is invented. Every GET the signIn fixtures' catch-all answers
 * with `{}` is recorded and fails the capture.
 */

const ORG = 'org-1';
const ME = TEST_USER.id;
const APPARATUS_ID = 'app-engine2';
const NEW_SHIFT_ID = 'shift-engine2-new';

const PERMISSIONS = [
  ...TEST_USER.permissions,
  'apparatus.view',
  'apparatus.edit',
  'scheduling.view',
  'scheduling.manage',
];

const OFFICER = {
  ...TEST_USER,
  username: 'rcastillo',
  email: 'robin.castillo@example.com',
  first_name: 'Robin',
  last_name: 'Castillo',
  permissions: PERMISSIONS,
};

/** A position the department added under Scheduling's position names. */
const RESCUE = { value: 'rescue', label: 'Rescue Tech' };

const SAVED_SEATS = ['officer', 'driver', 'firefighter', 'firefighter', 'rescue'];
const LEGACY = 'nozzle';

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8he-crew-seats', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);

  const DAY = zoneDay(0);
  const SHIFT_DAY = zoneDay(2);
  const STAMP = zoned(zoneDay(-90), 10, 0).toISOString();

  const TYPE = {
    id: 'type-engine',
    organizationId: null,
    name: 'Engine',
    code: 'engine',
    description: null,
    category: 'fire',
    isSystem: true,
    defaultType: 'engine',
    icon: null,
    color: '#991b1b',
    sortOrder: 1,
    isActive: true,
    createdAt: STAMP,
    updatedAt: STAMP,
  };
  const STATUS = {
    id: 'status-in-service',
    organizationId: null,
    name: 'In Service',
    code: 'in_service',
    description: null,
    isSystem: true,
    defaultStatus: 'in_service',
    isAvailable: true,
    isOperational: true,
    requiresReason: false,
    isArchivedStatus: false,
    color: '#166534',
    icon: null,
    sortOrder: 1,
    isActive: true,
    createdAt: STAMP,
    updatedAt: STAMP,
  };

  const state = {
    seats: ['officer', LEGACY, 'firefighter'] as string[],
    patches: [] as Record<string, unknown>[],
    shiftPosts: [] as Record<string, unknown>[],
    unmocked: new Set<string>(),
  };

  const engine = () => ({
    id: APPARATUS_ID,
    organizationId: ORG,
    unitNumber: 'Engine 2',
    name: 'Pumper',
    vin: null,
    licensePlate: null,
    licenseState: null,
    radioId: null,
    assetTag: null,
    apparatusTypeId: TYPE.id,
    statusId: STATUS.id,
    statusReason: null,
    statusChangedAt: null,
    statusChangedBy: null,
    year: 2019,
    make: 'Example Fire Apparatus',
    model: 'Pumper 1500',
    bodyManufacturer: null,
    color: 'Red',
    fuelType: 'diesel',
    fuelCapacityGallons: null,
    seatingCapacity: 6,
    gvwr: null,
    minStaffing: 3,
    crewPositions: [...state.seats],
    requiredEvocLevelId: null,
    pumpCapacityGpm: 1500,
    tankCapacityGallons: 750,
    foamCapacityGallons: null,
    ladderLengthFeet: null,
    primaryStationId: null,
    currentLocationId: null,
    currentMileage: null,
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
    createdBy: ME,
    createdAt: STAMP,
    updatedAt: STAMP,
    apparatusType: TYPE,
    statusRecord: STATUS,
  });

  const listItem = () => {
    const e = engine();
    return {
      id: e.id,
      unitNumber: e.unitNumber,
      name: e.name,
      year: e.year,
      make: e.make,
      model: e.model,
      apparatusTypeId: e.apparatusTypeId,
      statusId: e.statusId,
      primaryStationId: null,
      currentMileage: null,
      currentHours: null,
      minStaffing: e.minStaffing,
      isArchived: false,
      hasDeficiency: false,
      deficiencySince: null,
      requiredEvocLevelId: null,
      registrationExpiration: null,
      inspectionExpiration: null,
      insuranceExpiration: null,
      warrantyExpiration: null,
      expirations: [],
      apparatusType: TYPE,
      statusRecord: STATUS,
    };
  };

  /** `normalize_stored_positions`: one slot per seat, in order. */
  const slots = () =>
    state.seats.map((position) => ({ position, required: true, allow_administrative_members: false }));

  const RANKS = (
    [
      ['captain', 'Captain', ['officer', 'driver', 'firefighter']],
      ['engineer', 'Engineer', ['driver', 'firefighter']],
      ['firefighter', 'Firefighter', ['firefighter', 'ems', 'rescue']],
    ] as const
  ).map(([code, label, seats], i) => ({
    id: `rank-${code}`,
    organization_id: ORG,
    rank_code: code,
    display_name: label,
    description: null,
    sort_order: i + 1,
    is_active: true,
    eligible_positions: [...seats],
    default_permission_count: 0,
    is_built_in: true,
    created_at: STAMP,
    updated_at: STAMP,
  }));

  const SETTINGS = { ...DEFAULT_SETTINGS, customPositions: [RESCUE] };

  /** The shift Create Shift made, as the API returns it once it exists. */
  const created = () => {
    const sent = state.shiftPosts[0] ?? {};
    return {
      id: NEW_SHIFT_ID,
      organization_id: ORG,
      shift_date: sent.shift_date,
      start_time: sent.start_time,
      end_time: sent.end_time,
      apparatus_id: APPARATUS_ID,
      apparatus_name: 'Pumper',
      apparatus_unit_number: 'Engine 2',
      apparatus_type: 'engine',
      platoon: null,
      positions: sent.positions,
      apparatus_positions: sent.positions,
      training_positions: [],
      min_staffing: 3,
      template_id: null,
      late_signup_until: null,
      station_id: null,
      shift_officer_id: null,
      shift_officer_name: null,
      color: null,
      notes: null,
      activities: null,
      is_outreach: false,
      outreach_roles: [],
      outreach_title: null,
      duty_type: 'in_station',
      attendee_count: 0,
      roster: [],
      call_count: 0,
      total_hours: null,
      is_finalized: false,
      finalized_at: null,
      finalized_by: null,
      status: 'scheduled',
      cancelled_at: null,
      cancelled_by: null,
      cancellation_reason: null,
      created_at: STAMP,
      updated_at: STAMP,
      created_by: ME,
      checkin_open: false,
      signup_closed_reason: null,
      platoon_roster: [],
    };
  };

  // Registered after signIn's fixtures, so these answer first for their URLs.
  async function mock(p: Page) {
    await p.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
    await p.route('**/api/v1/auth/me', (route) => json(route, OFFICER));
    await p.route('**/api/v1/organization/modules', (route) =>
      json(route, { configured: true, enabled_modules: ['scheduling', 'apparatus'], module_settings: {} })
    );
    await p.route('**/api/v1/organization/settings', (route) =>
      json(route, {
        contact_info_visibility: { enabled: true, show_email: false, show_phone: false, show_mobile: false },
      })
    );
    await p.route('**/api/v1/operational-ranks**', (route) => json(route, RANKS));
    await p.route('**/api/v1/scheduling/shift-settings', (route) => json(route, { settings: SETTINGS, stored: true }));
    await p.route(
      (url) => url.pathname === '/api/v1/apparatus' || url.pathname.startsWith('/api/v1/apparatus/'),
      async (route) => {
        const req = route.request();
        const path = new URL(req.url()).pathname.replace(/^\/api\/v1\/apparatus/, '').replace(/^\//, '');
        const method = req.method();
        if (path === '' && method === 'GET') {
          return json(route, { items: [listItem()], total: 1, page: 1, pageSize: 25, totalPages: 1 });
        }
        if (path === 'types') return json(route, [TYPE]);
        if (path === 'statuses') return json(route, [STATUS]);
        if (path === 'evoc-levels') return json(route, []);
        if (path === 'nfpa-settings') {
          return json(route, { enabled: false, defaultForOrganizationType: false, explicitChoice: null });
        }
        if (path === APPARATUS_ID && method === 'GET') return json(route, engine());
        if (path === APPARATUS_ID && method === 'PATCH') {
          const sent = req.postDataJSON() as Record<string, unknown>;
          state.patches.push(sent);
          if (Array.isArray(sent.crewPositions)) state.seats = sent.crewPositions as string[];
          return json(route, engine());
        }
        return route.fallback();
      }
    );

    await p.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
    await p.route('**/api/v1/integrations/connected', (route) => json(route, []));
    await p.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
    await p.route('**/api/v1/training/waivers/requests/attention', (route) =>
      json(route, { decides: false, pending: 0 })
    );
    await p.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
      json(route, { decides: false, pending: 0 })
    );
    await p.route('**/api/v1/training/module-config/config', (route) =>
      json(route, { practical_skills_method: 'shift_signoffs' })
    );
    await p.route('**/api/v1/label-printers**', (route) => json(route, { printers: [] }));
    await p.route('**/api/v1/scheduling/templates**', (route) => json(route, []));
    await p.route(
      (url) => url.pathname === '/api/v1/scheduling/apparatus',
      (route) => json(route, [])
    );
    await p.route('**/api/v1/scheduling/apparatus-options**', (route) =>
      json(route, {
        source: 'apparatus',
        options: [
          {
            id: APPARATUS_ID,
            name: 'Pumper',
            unit_number: 'Engine 2',
            apparatus_type: 'engine',
            source: 'apparatus',
            positions: slots(),
            min_staffing: 3,
          },
        ],
      })
    );
    await p.route('**/api/v1/scheduling/time-off**', (route) =>
      json(route, { items: [], total: 0, skip: 0, limit: 50 })
    );
    await p.route(
      (url) => url.pathname === '/api/v1/users',
      (route) => json(route, [])
    );
    await p.route('**/api/v1/qualifications', (route) => json(route, { built_in: [], department: [] }));
    await p.route('**/api/v1/scheduling/calendar/**', (route) =>
      json(route, state.shiftPosts.length > 0 ? [created()] : [])
    );
    await p.route(`**/api/v1/scheduling/shifts/${NEW_SHIFT_ID}/pre-shift-work`, (route) => json(route, []));
    await p.route(`**/api/v1/scheduling/shifts/${NEW_SHIFT_ID}/calls`, (route) => json(route, []));
    await p.route(`**/api/v1/scheduling/shifts/${NEW_SHIFT_ID}/handoff`, (route) => json(route, null));
    await p.route(`**/api/v1/scheduling/shifts/${NEW_SHIFT_ID}/unavailable-members`, (route) =>
      json(route, { unavailable_user_ids: [], leave_requested_user_ids: [] })
    );
    await p.route(`**/api/v1/scheduling/shifts/${NEW_SHIFT_ID}/attendance`, (route) => json(route, []));
    await p.route(`**/api/v1/scheduling/shifts/${NEW_SHIFT_ID}/my-attendance`, (route) => json(route, null));
    await p.route(`**/api/v1/scheduling/shifts/${NEW_SHIFT_ID}/assignments`, (route) => {
      if (route.request().method() !== 'GET') return json(route, { detail: 'not expected' }, 400);
      return json(route, []);
    });
    await p.route(`**/api/v1/equipment-checks/shifts/${NEW_SHIFT_ID}/checklists`, (route) => json(route, []));
    await p.route(`**/api/v1/scheduling/shifts/${NEW_SHIFT_ID}`, (route) => json(route, created()));
    await p.route('**/api/v1/training/programs/programs**', (route) => json(route, []));
    await p.route('**/api/v1/apparatus-events/calendar**', (route) => json(route, []));
    await p.route('**/api/v1/scheduling/swap-requests**', (route) =>
      json(route, { items: [], total: 0, skip: 0, limit: 50 })
    );
    // Robin is a captain: officer, driver and firefighter.
    await p.route('**/api/v1/scheduling/eligibility/positions**', (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/bulk')) return json(route, { [NEW_SHIFT_ID]: ['officer', 'driver', 'firefighter'] });
      return json(route, { positions: ['officer', 'driver', 'firefighter'], open_positions: [], is_excluded: false });
    });
    await p.route(
      (url) => url.pathname === '/api/v1/scheduling/shifts',
      (route) => {
        const req = route.request();
        if (req.method() === 'GET') return json(route, { shifts: [], total: 0, skip: 0, limit: 10 });
        if (req.method() !== 'POST') return route.fallback();
        const sent = req.postDataJSON() as Record<string, unknown>;
        state.shiftPosts.push(sent);
        return json(route, created(), 201);
      }
    );
  }

  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await page.clock.setFixedTime(zoned(DAY, 10, 0));
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto(`/apparatus/${APPARATUS_ID}`);

  const main = page.getByRole('main');
  const edit = main.getByRole('button', { name: 'Edit', exact: true });
  await main
    .getByRole('heading', { name: /Engine 2/ })
    .first()
    .waitFor();
  await edit.waitFor();
  await settle(page);

  const seat = (n: number) => main.getByRole('combobox', { name: `Crew seat ${n} position`, exact: true });
  const addSeat = main.getByRole('button', { name: 'Add Seat' });
  const help = main.getByText(
    'List seats in riding order. Each option shows the ranks that can fill it. Repeat a position for each seat of that kind. New shifts on this apparatus start with these seats.',
    { exact: true }
  );
  const dialog = page.getByRole('dialog', { name: 'Create Shift' });

  await recordShots(page, '8he-crew-seats', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(700);
      await tap(page, edit);
      await page.waitForURL(`**/apparatus/${APPARATUS_ID}/edit`);
      await seat(3).waitFor();
      await expect(main.getByRole('textbox', { name: 'Unit Number' })).toHaveValue('Engine 2');
      await settle(page);
    });

    await shot('seats', async () => {
      await centre(page, seat(2));
      await expect(seat(1)).toHaveValue('officer');
      await expect(seat(1).locator('option:checked')).toHaveText('Officer — Captain');
      // The built-in crew positions, then the department's own.
      await expect(seat(1).locator('option')).toHaveText([
        'Select a crew position',
        'Officer — Captain',
        'Driver/Operator — Captain, Engineer',
        'Firefighter — Captain, Engineer, Firefighter',
        'EMT — Firefighter',
        'Captain',
        'Lieutenant',
        'Probationary',
        'Volunteer',
        'Other',
        'Rescue Tech — Firefighter',
      ]);
      await page.waitForTimeout(600);
    });

    await shot('ranks', async () => {
      await expect(seat(3).locator('option:checked')).toHaveText('Firefighter — Captain, Engineer, Firefighter');
      await page.waitForTimeout(1200);
    });

    await shot('legacy', async () => {
      await expect(seat(2).locator('option:checked')).toHaveText(`${LEGACY} (legacy position)`);
      await page.waitForTimeout(2600);
      await choose(page, seat(2), 'driver');
      await expect(seat(2).locator('option:checked')).toHaveText('Driver/Operator — Captain, Engineer');
      await expect(main.getByText('(legacy position)')).toHaveCount(0);
      await page.waitForTimeout(300);
    });

    await shot('add', async () => {
      await tap(page, addSeat);
      await expect(seat(4)).toHaveValue('');
      await choose(page, seat(4), 'firefighter');
      await expect(seat(4).locator('option:checked')).toHaveText('Firefighter — Captain, Engineer, Firefighter');
      await page.waitForTimeout(600);
      await tap(page, addSeat);
      await choose(page, seat(5), RESCUE.value);
      await expect(seat(5).locator('option:checked')).toHaveText('Rescue Tech — Firefighter');
      await page.waitForTimeout(300);
    });

    await shot(
      'save',
      async () => {
        await expect(help).toBeVisible();
        const save = main.getByRole('button', { name: 'Save Changes' });
        await centre(page, save);
        await tap(page, save);
        await expect.poll(() => state.patches.length).toBe(1);
        expect(state.patches[0]).toEqual(
          expect.objectContaining({
            unitNumber: 'Engine 2',
            apparatusTypeId: TYPE.id,
            statusId: STATUS.id,
            crewPositions: SAVED_SEATS,
          })
        );
        await page.getByText('Apparatus updated').first().waitFor();
        await page.waitForURL(/\/apparatus$/);
        // The list's own heading, so the shot holds on the loaded list rather
        // than its lazy chunk's spinner.
        await main.getByRole('heading', { name: 'Apparatus', exact: true }).waitFor();
        await expect(main.getByText('Engine 2').first()).toBeVisible();
        await page.waitForTimeout(400);
      },
      async () => {
        await page.goto('/scheduling?create=shift');
        await dialog.waitFor();
        await settle(page);
      }
    );

    await shot('shift', async () => {
      const start = dialog.locator('#create-shift-start-date');
      await centre(page, start);
      await start.fill(dayKey(SHIFT_DAY));
      const apparatus = dialog.locator('#create-shift-apparatus');
      await choose(page, apparatus, APPARATUS_ID);
      const listed = dialog.getByText('Positions on Engine 2:');
      await expect(listed).toBeInViewport();
      await page.waitForTimeout(900);
      await tap(page, dialog.locator('button[type="submit"]'));
      await expect.poll(() => state.shiftPosts.length).toBe(1);
      expect(state.shiftPosts[0]).toEqual(
        expect.objectContaining({
          shift_date: dayKey(SHIFT_DAY),
          apparatus_id: APPARATUS_ID,
          min_staffing: 3,
          positions: SAVED_SEATS.map((position) => ({ position, required: true, allow_administrative_members: false })),
        })
      );
    });

    await shot('board', async () => {
      await dialog.waitFor({ state: 'hidden' });
      // The board moves to the new shift's week; its day lists the seats.
      const day = main.getByRole('gridcell', { name: /5 open seats/ });
      await centre(page, day);
      await tap(page, day);
      const seats = main.getByRole('listitem').filter({ hasText: 'Open seat' });
      await expect(seats).toHaveText([/Officer$/, /Driver\/Operator$/, /Firefighter$/, /Firefighter$/, /Rescue Tech$/]);
      await centre(page, seats.nth(2));
      await page.waitForTimeout(800);
    });
  });

  expect(state.patches).toHaveLength(1);
  expect(state.shiftPosts).toHaveLength(1);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
