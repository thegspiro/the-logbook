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
 * Short 8HC — "Required EVOC Level on a Vehicle", on a phone.
 *
 * Engine 2's page, **Edit**, and under Staffing & Specifications the
 * **Required EVOC Level** select, which ApparatusFormPage draws only once
 * `GET /apparatus/evoc-levels` returns a level. It offers **No EVOC
 * requirement** and the four levels `DEFAULT_EVOC_LEVELS` seeds; Level 3 is
 * chosen and **Save Changes** is asserted to PATCH `/apparatus/{id}` with
 * `requiredEvocLevelId` set to it (the apparatus API is camelCase).
 *
 * Then tonight's shift on Engine 2. The officer assigns Casey Morgan to the
 * Driver/Operator seat; the POST (asserted: user_id, position `driver`) is
 * refused the way `_check_driver_qualification` refuses it with enforcement
 * on: a 400 carrying LB-SCHED-001 and the sentence
 * `check_driver_evoc_eligibility` and `evaluate_driver_for_apparatus` build
 * for a member whose best current operator record is Level 2. The panel opens
 * **Driver qualification required**, which lists the approvers
 * (`GET /apparatus/driver-exceptions/approvers`) and, for an officer who can
 * assign, **Request an exception**. Its form is opened and nothing is sent.
 *
 * The closing line is `evaluate_driver_for_apparatus` with `enforce_evoc` off:
 * the assignment is allowed and its warning comes back in `evoc_warnings`.
 *
 * Every name is invented. Every GET the signIn fixtures' catch-all answers
 * with `{}` is recorded and fails the capture.
 */

const ORG = 'org-1';
const ME = TEST_USER.id;
const APPARATUS_ID = 'app-engine2';
const SHIFT_ID = 'shift-engine2-night';

const PERMISSIONS = [...TEST_USER.permissions, 'apparatus.view', 'apparatus.edit', 'scheduling.assign'];

const OFFICER = {
  ...TEST_USER,
  username: 'rcastillo',
  email: 'robin.castillo@example.com',
  first_name: 'Robin',
  last_name: 'Castillo',
  permissions: PERMISSIONS,
};

interface Person {
  id: string;
  first: string;
  last: string;
  rank: string;
}

const ROBIN: Person = { id: ME, first: 'Robin', last: 'Castillo', rank: 'captain' };
const LEE: Person = { id: 'u-lee', first: 'Lee', last: 'Nakamura', rank: 'firefighter' };
const CASEY: Person = { id: 'u-casey', first: 'Casey', last: 'Morgan', rank: 'firefighter' };
const PEOPLE = [ROBIN, LEE, CASEY];
const nameOf = (p: Person) => `${p.first} ${p.last}`;

/** `DEFAULT_EVOC_LEVELS` in evoc_level_service.py, as `seed_defaults` stores them. */
const LEVELS = [
  [1, 'EVOC 1 - Light Vehicle', 'Staff cars, utility vehicles, and other light apparatus.'],
  [2, 'EVOC 2 - Ambulance', 'Ambulances and medium-duty apparatus.'],
  [3, 'EVOC 3 - Engine / Pumper', 'Engines, pumpers, tankers, and other heavy apparatus.'],
  [4, 'EVOC 4 - Aerial', 'Aerials, ladders, tillers, and specialized heavy apparatus.'],
] as const;

/** `evaluate_driver_for_apparatus`'s blocked_reason around `check_driver_evoc_eligibility`'s warning. */
const BLOCKED =
  'This apparatus requires EVOC Level 3 (EVOC 3 - Engine / Pumper). This member has EVOC Level 2 (EVOC 2 - Ambulance). ' +
  'Driver assignment is blocked until the certification is on file, or a chief approves a driver qualification exception for this member.';

const APPROVERS = [
  { userId: 'u-dana', userName: 'Dana Whitfield', rank: 'chief' },
  { userId: 'u-avery', userName: 'Avery Lund', rank: 'deputy_chief' },
];

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8hc-evoc-on-a-vehicle', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);

  const DAY = zoneDay(0);
  const STAMP = zoned(zoneDay(-90), 10, 0).toISOString();

  const levels = LEVELS.map(([n, name, description]) => ({
    id: `evoc-${n}`,
    organizationId: ORG,
    levelNumber: n,
    name,
    code: `EVOC${n}`,
    description,
    isCumulative: true,
    trainingProgramId: null,
    isSystem: false,
    sortOrder: n,
    isActive: true,
    createdAt: STAMP,
    updatedAt: STAMP,
  }));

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
    requiredLevel: null as string | null,
    patches: [] as Record<string, unknown>[],
    assignBodies: [] as Record<string, unknown>[],
    exceptionRequests: 0,
    unmocked: new Set<string>(),
  };

  const engine = () => {
    const level = levels.find((l) => l.id === state.requiredLevel);
    return {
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
      crewPositions: ['officer', 'driver', 'firefighter'],
      requiredEvocLevelId: state.requiredLevel,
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
      ...(level
        ? { requiredEvocLevel: { id: level.id, levelNumber: level.levelNumber, name: level.name, code: level.code } }
        : {}),
    };
  };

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
      requiredEvocLevelId: e.requiredEvocLevelId,
      registrationExpiration: null,
      inspectionExpiration: null,
      insuranceExpiration: null,
      warrantyExpiration: null,
      expirations: [],
      apparatusType: TYPE,
      statusRecord: STATUS,
    };
  };

  const USERS = PEOPLE.map((p) => ({
    id: p.id,
    organization_id: ORG,
    username: `${p.first[0] ?? ''}${p.last}`.toLowerCase(),
    email: `${p.first}.${p.last}@example.com`.toLowerCase(),
    first_name: p.first,
    middle_name: null,
    last_name: p.last,
    preferred_name: null,
    full_name: nameOf(p),
    display_name: null,
    membership_number: null,
    photo_url: null,
    status: 'active',
    membership_type: 'active',
    member_class: null,
    member_status: null,
    compliance_exempt: false,
    hire_date: null,
    rank: p.rank,
    station: 'Station 1',
    platoon: null,
  }));

  const RANKS = [
    ['chief', 'Chief'],
    ['deputy_chief', 'Deputy Chief'],
    ['captain', 'Captain'],
    ['firefighter', 'Firefighter'],
  ].map(([code, label], i) => ({
    id: `rank-${code}`,
    organization_id: ORG,
    rank_code: code,
    display_name: label,
    description: null,
    sort_order: i + 1,
    is_active: true,
    eligible_positions: code === 'firefighter' ? ['driver', 'firefighter'] : ['officer', 'driver', 'firefighter'],
    default_permission_count: 0,
    is_built_in: true,
    created_at: STAMP,
    updated_at: STAMP,
  }));

  const crew = [
    { id: 'a-robin', person: ROBIN, position: 'officer' },
    { id: 'a-lee', person: LEE, position: 'firefighter' },
  ];
  const SEATS = ['officer', 'driver', 'firefighter'].map((position) => ({
    position,
    required: true,
    allow_administrative_members: false,
  }));
  const assignmentOf = (a: (typeof crew)[number]) => ({
    id: a.id,
    organization_id: ORG,
    shift_id: SHIFT_ID,
    user_id: a.person.id,
    user_name: nameOf(a.person),
    position: a.position,
    outreach_role: null,
    outreach_role_label: null,
    assignment_status: 'confirmed',
    assigned_by: ME,
    confirmed_at: STAMP,
    notes: null,
    is_training: false,
    training_program_id: null,
    training_program_name: null,
    training_evaluator_id: null,
    training_evaluator_name: null,
    on_leave: false,
    created_at: STAMP,
    updated_at: STAMP,
  });
  const shiftOf = () => ({
    id: SHIFT_ID,
    organization_id: ORG,
    shift_date: dayKey(DAY),
    start_time: zoned(DAY, 19, 0).toISOString(),
    end_time: zoned(zoneDay(1), 7, 0).toISOString(),
    apparatus_id: APPARATUS_ID,
    apparatus_name: 'Pumper',
    apparatus_unit_number: 'Engine 2',
    apparatus_type: 'engine',
    platoon: null,
    positions: null,
    apparatus_positions: SEATS,
    training_positions: [],
    min_staffing: 3,
    template_id: null,
    late_signup_until: null,
    station_id: 'station-1',
    shift_officer_id: ME,
    shift_officer_name: nameOf(ROBIN),
    color: null,
    notes: null,
    activities: null,
    is_outreach: false,
    outreach_roles: [],
    outreach_title: null,
    duty_type: 'in_station',
    attendee_count: crew.length,
    roster: crew.map((a) => ({
      assignment_id: a.id,
      user_id: a.person.id,
      user_name: nameOf(a.person),
      position: a.position,
      outreach_role: null,
      outreach_role_label: null,
      status: 'confirmed',
      is_training: false,
    })),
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
  });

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
        if (path === 'evoc-levels') return json(route, levels);
        if (path === 'nfpa-settings') {
          return json(route, { enabled: false, defaultForOrganizationType: false, explicitChoice: null });
        }
        if (path === 'driver-exceptions/approvers') return json(route, APPROVERS);
        if (path === 'driver-exceptions' && method === 'POST') {
          state.exceptionRequests += 1;
          return json(route, { detail: 'not expected' }, 500);
        }
        if (path === APPARATUS_ID && method === 'GET') return json(route, engine());
        if (path === APPARATUS_ID && method === 'PATCH') {
          const sent = req.postDataJSON() as Record<string, unknown>;
          state.patches.push(sent);
          state.requiredLevel = (sent.requiredEvocLevelId as string | null | undefined) ?? state.requiredLevel;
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
    await p.route('**/api/v1/scheduling/time-off**', (route) =>
      json(route, { items: [], total: 0, skip: 0, limit: 50 })
    );
    await p.route(`**/api/v1/scheduling/shifts/${SHIFT_ID}/pre-shift-work`, (route) => json(route, []));
    await p.route(`**/api/v1/scheduling/shifts/${SHIFT_ID}/calls`, (route) => json(route, []));
    await p.route(`**/api/v1/scheduling/shifts/${SHIFT_ID}/handoff`, (route) => json(route, null));
    await p.route(
      (url) => url.pathname === '/api/v1/users',
      (route) => json(route, USERS)
    );
    await p.route('**/api/v1/scheduling/shift-settings', (route) =>
      json(route, { settings: DEFAULT_SETTINGS, stored: true })
    );
    await p.route('**/api/v1/qualifications', (route) => json(route, { built_in: [], department: [] }));
    await p.route('**/api/v1/scheduling/calendar/**', (route) => json(route, [shiftOf()]));
    await p.route('**/api/v1/apparatus-events/calendar**', (route) => json(route, []));
    await p.route('**/api/v1/scheduling/swap-requests**', (route) =>
      json(route, { items: [], total: 0, skip: 0, limit: 50 })
    );
    await p.route('**/api/v1/scheduling/eligibility/positions**', (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/bulk')) return json(route, { [SHIFT_ID]: ['officer', 'driver', 'firefighter'] });
      return json(route, {
        positions: ['officer', 'driver', 'firefighter'],
        open_positions: [],
        is_excluded: false,
      });
    });
    await p.route('**/api/v1/training/programs/programs**', (route) => json(route, []));
    await p.route(`**/api/v1/scheduling/shifts/${SHIFT_ID}/unavailable-members`, (route) =>
      json(route, { unavailable_user_ids: [], leave_requested_user_ids: [] })
    );
    await p.route(`**/api/v1/scheduling/shifts/${SHIFT_ID}/attendance`, (route) => json(route, []));
    await p.route(`**/api/v1/scheduling/shifts/${SHIFT_ID}/my-attendance`, (route) => json(route, null));
    await p.route(`**/api/v1/equipment-checks/shifts/${SHIFT_ID}/checklists`, (route) => json(route, []));
    await p.route(`**/api/v1/scheduling/shifts/${SHIFT_ID}/assignments`, (route) => {
      const request = route.request();
      if (request.method() !== 'POST') return json(route, crew.map(assignmentOf));
      const sent = request.postDataJSON() as Record<string, unknown>;
      state.assignBodies.push(sent);
      // With Enforce EVOC for drivers on and no approved exception, the
      // service refuses Level 2 for a Level 3 vehicle.
      if (sent.user_id === CASEY.id && sent.position === 'driver' && state.requiredLevel === 'evoc-3') {
        return json(route, { detail: BLOCKED, code: 'LB-SCHED-001' }, 400);
      }
      return json(route, { detail: 'not expected in this capture' }, 400);
    });
    await p.route(`**/api/v1/scheduling/shifts/${SHIFT_ID}`, (route) => json(route, shiftOf()));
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

  const required = main.getByRole('combobox', { name: 'Required EVOC Level' });
  const panel = page.getByRole('dialog').filter({ hasText: 'Crew Board' }).first();
  const seat = panel.getByRole('button', { name: 'Assign someone as Driver/Operator', exact: true });
  const picker = panel.getByRole('listbox', { name: 'Select a member' });
  const assignButton = panel.getByRole('button', { name: 'Assign', exact: true });
  const blocked = page.getByRole('dialog', { name: 'Driver qualification required' });

  await recordShots(page, '8hc-evoc-on-a-vehicle', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(700);
      await tap(page, edit);
      await page.waitForURL(`**/apparatus/${APPARATUS_ID}/edit`);
      await required.waitFor();
      await expect(main.getByRole('textbox', { name: 'Unit Number' })).toHaveValue('Engine 2');
      await settle(page);
    });

    await shot('level', async () => {
      await centre(page, required);
      await expect(required.locator('option')).toHaveText([
        'No EVOC requirement',
        'Level 1 — EVOC 1 - Light Vehicle',
        'Level 2 — EVOC 2 - Ambulance',
        'Level 3 — EVOC 3 - Engine / Pumper',
        'Level 4 — EVOC 4 - Aerial',
      ]);
      await expect(required).toHaveValue('');
      await page.waitForTimeout(600);
      await choose(page, required, 'evoc-3');
      await expect(required.locator('option:checked')).toHaveText('Level 3 — EVOC 3 - Engine / Pumper');
      await page.waitForTimeout(300);
    });

    await shot(
      'save',
      async () => {
        const save = main.getByRole('button', { name: 'Save Changes' });
        await centre(page, save);
        await tap(page, save);
        await expect.poll(() => state.patches.length).toBe(1);
        expect(state.patches[0]).toEqual(
          expect.objectContaining({
            unitNumber: 'Engine 2',
            apparatusTypeId: TYPE.id,
            statusId: STATUS.id,
            requiredEvocLevelId: 'evoc-3',
          })
        );
        await page.getByText('Apparatus updated').first().waitFor();
        // The form returns to the apparatus list.
        await page.waitForURL(/\/apparatus$/);
        await main.getByText('Engine 2').first().waitFor();
        await settle(page);
      },
      async () => {
        await page.goto(`/scheduling?shift=${SHIFT_ID}`);
        await panel.getByText(nameOf(LEE)).first().waitFor();
        await seat.waitFor();
        await page.evaluate(() => {
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        });
        await settle(page);
      }
    );

    await shot('assign', async () => {
      await centre(page, seat);
      await tap(page, seat);
      await expect(panel.locator('#assign-position')).toHaveValue('driver');
      await picker.selectOption(CASEY.id);
      await page.waitForTimeout(150);
      await centre(page, assignButton);
      await tap(page, assignButton);
      await blocked.waitFor();
      expect(state.assignBodies).toEqual([expect.objectContaining({ user_id: CASEY.id, position: 'driver' })]);
    });

    await shot('blocked', async () => {
      await expect(blocked.getByText('Casey Morgan was not assigned as driver of Engine 2.')).toBeVisible();
      await expect(blocked.getByText(BLOCKED)).toBeVisible();
      await page.waitForTimeout(600);
    });

    await shot('exception', async () => {
      const who = blocked.getByText('Who can approve an exception');
      await centre(page, who);
      await expect(blocked.getByText('Dana Whitfield')).toBeVisible();
      await expect(blocked.getByText('· Chief', { exact: true })).toBeVisible();
      await page.waitForTimeout(300);
      await tap(page, blocked.getByRole('button', { name: 'Request an exception' }));
      const covers = blocked.getByText(/It grants nothing until a chief other than you approves it\./);
      await covers.waitFor();
      await centre(page, covers);
      await page.waitForTimeout(600);
    });

    await shot('setting', async () => {
      await centre(
        page,
        blocked.getByText('The member stays off this shift as driver until the exception is approved.')
      );
      await page.waitForTimeout(1500);
    });
  });

  expect(state.patches).toHaveLength(1);
  expect(state.assignBodies).toHaveLength(1);
  expect(state.exceptionRequests).toBe(0);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
