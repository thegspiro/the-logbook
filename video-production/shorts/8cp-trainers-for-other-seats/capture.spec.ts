import { expect, test, type Page, type Request } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { DEFAULT_SETTINGS, type ShiftSettings } from '../../../frontend/src/modules/scheduling/types/shiftSettings';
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
 * Short 8CP — "A Trainer for Your Rescue Swimmer Seat", on a phone.
 *
 * The department has its own Rescue Swimmer seat (a custom position whose
 * qualifying card is its own Rescue Swimmer qualification) and its own Rescue
 * Swimmer Trainer qualification. Scheduling Settings → General → Seat
 * trainers shows the server's defaults: Driver/Operator on Driver Trainer,
 * Officer on Officer Trainer, every other seat on No trainer card. Rescue
 * Swimmer Trainer is chosen for the Rescue Swimmer seat, and Save Settings is
 * asserted to PUT /scheduling/shift-settings with that one card added to
 * trainerQualifications and nothing else changed.
 *
 * Then Rescue 1's day shift three days out: a crew of four on a rig that seats
 * five, with one of its two Rescue Swimmer seats open. Ticking Rescue Swimmer
 * training seat is asserted to PUT .../training-seats with that one position
 * and no crew seat given up, because the trainee takes the spare seat
 * (`spare_seats` 1, then 0). From then the shift answers
 * trainer_needed on the seat, as `_add_training_trainers` sets it for a seat
 * with a trainer card and no card holder in the real seat (Lee Nakamura, in
 * the other Rescue Swimmer seat, holds Rescue Swimmer but not the trainer
 * card). Casey Morgan, who holds both, is assigned to the open seat (POST
 * body asserted); the shift then names Casey as the trainer and the notice
 * goes.
 *
 * Scheduling schemas serialize snake_case; the shift settings envelope is
 * camelCase, as DEFAULT_SETTINGS is. Every name is invented. Every GET the
 * signIn fixtures' catch-all answers with `{}` is recorded and fails the
 * capture.
 */

const ORG = 'org-1';
const ME = TEST_USER.id;
const DAY = zoneDay(3);
const STAMP = zoned(zoneDay(-30), 10, 0).toISOString();
const SHIFT_ID = 'shift-rescue1-day';

const SEAT = 'rescue_swimmer';
const SWIMMER_CODE = 'dept_rescue_swimmer';
const TRAINER_CODE = 'dept_rescue_swimmer_trainer';

const PERMISSIONS = [...TEST_USER.permissions, 'scheduling.assign', 'apparatus.view'];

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
}

const ROBIN: Person = { id: ME, first: 'Robin', last: 'Castillo' };
const SAM: Person = { id: 'u-sam', first: 'Sam', last: 'Okafor' };
const LEE: Person = { id: 'u-lee', first: 'Lee', last: 'Nakamura' };
const CASEY: Person = { id: 'u-casey', first: 'Casey', last: 'Morgan' };
const PEOPLE = [ROBIN, SAM, LEE, CASEY];
const nameOf = (p: Person) => `${p.first} ${p.last}`;
/** Holders of Rescue Swimmer Trainer on the shift's date. */
const CARD_HOLDERS = new Set([CASEY.id]);

const BUILT_IN = [
  { code: 'firefighter_i', label: 'Firefighter I', positions: ['firefighter'] },
  { code: 'firefighter_ii', label: 'Firefighter II', positions: ['firefighter'] },
  { code: 'driver_operator', label: 'Driver / Operator', positions: ['driver'] },
  { code: 'emt', label: 'EMT', positions: ['ems'] },
  { code: 'aemt', label: 'Advanced EMT', positions: ['ems'] },
  { code: 'paramedic', label: 'Paramedic', positions: ['ems', 'paramedic'] },
  { code: 'officer_in_charge', label: 'Officer in Charge', positions: ['officer', 'captain', 'lieutenant'] },
  { code: 'driver_trainer', label: 'Driver Trainer', positions: ['driver'] },
  { code: 'officer_trainer', label: 'Officer Trainer', positions: ['officer', 'captain', 'lieutenant'] },
];
const DEPARTMENT = [
  {
    id: 'dq-swimmer',
    code: SWIMMER_CODE,
    label: 'Rescue Swimmer',
    description: 'Pass the pool swim test and the Surface Water Rescue course.',
    holders: 4,
    seats: ['Rescue Swimmer'],
    courses: ['Surface Water Rescue'],
  },
  {
    id: 'dq-swimmer-trainer',
    code: TRAINER_CODE,
    label: 'Rescue Swimmer Trainer',
    description: 'Signed off to coach rescue swimmer candidates in the water.',
    holders: 1,
    seats: [],
    courses: [],
  },
];

/** The department's settings as stored: its own seat, the default trainer cards. */
const STORED: ShiftSettings = {
  ...DEFAULT_SETTINGS,
  customPositions: [{ value: SEAT, label: 'Rescue Swimmer', drivesApparatus: false, qualifications: [SWIMMER_CODE] }],
  enabledPositions: [...DEFAULT_SETTINGS.enabledPositions, SEAT],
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
  rank: p === ROBIN ? 'captain' : 'firefighter',
  station: 'Station 1',
  platoon: null,
}));

/** Rescue 1 seats one more than its crew. */
const SEATING_CAPACITY = 5;

const SEATS = ['officer', 'driver', SEAT, SEAT].map((position) => ({
  position,
  required: true,
  allow_administrative_members: false,
}));

interface Seated {
  id: string;
  person: Person;
  position: string;
}

const state = {
  settings: structuredClone(STORED),
  puts: [] as Record<string, unknown>[],
  trainingSeats: [] as string[],
  seatBodies: [] as Record<string, unknown>[],
  assignBodies: [] as Record<string, unknown>[],
  assignments: [
    { id: 'a-robin', person: ROBIN, position: 'officer' },
    { id: 'a-sam', person: SAM, position: 'driver' },
    { id: 'a-lee', person: LEE, position: SEAT },
  ] as Seated[],
  unmocked: new Set<string>(),
};

const assignmentOf = (a: Seated) => ({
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

/**
 * The training seats as `_enrich_shift_dict` and `_add_training_trainers`
 * build them, under the trainer card the department saved for the seat: the
 * first seated holder of the card is the trainer, and with none the seat is
 * flagged. No trainee is aboard, so there is no report to offer.
 */
function trainingPositions() {
  return state.trainingSeats.map((position) => {
    const carded = Boolean(state.settings.trainerQualifications[position]);
    const trainer = carded
      ? state.assignments.find((a) => a.position === position && CARD_HOLDERS.has(a.person.id))
      : undefined;
    return {
      position,
      seat: `training:${position}`,
      in_place_of: null,
      trainer_needed: carded && !trainer,
      trainer_user_id: trainer ? trainer.person.id : null,
      trainer_name: trainer ? nameOf(trainer.person) : null,
      trainer_can_evaluate: false,
    };
  });
}

function shiftOf() {
  return {
    id: SHIFT_ID,
    organization_id: ORG,
    shift_date: dayKey(DAY),
    start_time: zoned(DAY, 7, 0).toISOString(),
    end_time: zoned(DAY, 19, 0).toISOString(),
    apparatus_id: 'app-rescue1',
    apparatus_name: 'Rescue 1',
    apparatus_unit_number: 'Rescue 1',
    apparatus_type: 'rescue',
    platoon: null,
    positions: null,
    apparatus_positions: SEATS,
    training_positions: trainingPositions(),
    spare_seats: SEATING_CAPACITY - SEATS.length - state.trainingSeats.length,
    min_staffing: 4,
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
    attendee_count: state.assignments.length,
    roster: state.assignments.map((a) => ({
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
  };
}

const body = (request: Request) => request.postDataJSON() as Record<string, unknown>;

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/auth/me', (route) => json(route, OFFICER));
  // The navigation and the app shell ask these on every page.
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, {
      configured: true,
      enabled_modules: ['scheduling', 'training'],
      module_settings: {},
    })
  );
  await page.route('**/api/v1/organization/settings', (route) =>
    json(route, {
      contact_info_visibility: { enabled: true, show_email: false, show_phone: false, show_mobile: false },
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
  await page.route('**/api/v1/training/module-config/config', (route) =>
    json(route, { practical_skills_method: 'shift_signoffs' })
  );
  await page.route('**/api/v1/label-printers**', (route) => json(route, { printers: [] }));
  await page.route('**/api/v1/scheduling/templates**', (route) => json(route, []));
  await page.route(
    (url) => url.pathname === '/api/v1/scheduling/apparatus',
    (route) => json(route, [])
  );
  await page.route('**/api/v1/scheduling/time-off**', (route) =>
    json(route, { items: [], total: 0, skip: 0, limit: 50 })
  );
  await page.route(`**/api/v1/scheduling/shifts/${SHIFT_ID}/pre-shift-work`, (route) => json(route, []));
  await page.route(`**/api/v1/scheduling/shifts/${SHIFT_ID}/calls`, (route) => json(route, []));
  await page.route(`**/api/v1/scheduling/shifts/${SHIFT_ID}/handoff`, (route) => json(route, null));
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    (route) => json(route, USERS)
  );
  await page.route('**/api/v1/scheduling/shift-settings', (route) => {
    const request = route.request();
    if (request.method() === 'PUT') {
      const sent = body(request);
      state.puts.push(sent);
      state.settings = sent as unknown as ShiftSettings;
    }
    return json(route, { settings: state.settings, stored: true });
  });
  await page.route(
    (url) => url.pathname === '/api/v1/qualifications',
    (route) => json(route, { built_in: BUILT_IN, department: DEPARTMENT })
  );
  await page.route('**/api/v1/scheduling/calendar/**', (route) => json(route, [shiftOf()]));
  await page.route('**/api/v1/apparatus-events/calendar**', (route) => json(route, []));
  await page.route('**/api/v1/scheduling/swap-requests**', (route) =>
    json(route, { items: [], total: 0, skip: 0, limit: 50 })
  );
  // The officer is already on the shift, so nothing here is theirs to claim.
  await page.route('**/api/v1/scheduling/eligibility/positions**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/bulk')) return json(route, { [SHIFT_ID]: [] });
    return json(route, { positions: [], open_positions: [], is_excluded: false });
  });
  await page.route('**/api/v1/training/programs/programs**', (route) => json(route, []));
  await page.route(`**/api/v1/scheduling/shifts/${SHIFT_ID}/unavailable-members`, (route) =>
    json(route, { unavailable_user_ids: [], leave_requested_user_ids: [] })
  );
  await page.route(`**/api/v1/scheduling/shifts/${SHIFT_ID}/attendance`, (route) => json(route, []));
  await page.route(`**/api/v1/scheduling/shifts/${SHIFT_ID}/my-attendance`, (route) => json(route, null));
  await page.route(`**/api/v1/equipment-checks/shifts/${SHIFT_ID}/checklists`, (route) => json(route, []));
  await page.route(`**/api/v1/scheduling/shifts/${SHIFT_ID}/training-seats`, (route) => {
    const sent = body(route.request());
    state.seatBodies.push(sent);
    state.trainingSeats = (sent.positions as { position: string }[]).map(({ position }) => position);
    return json(route, shiftOf());
  });
  await page.route(`**/api/v1/scheduling/shifts/${SHIFT_ID}/assignments`, (route) => {
    const request = route.request();
    if (request.method() !== 'POST') return json(route, state.assignments.map(assignmentOf));
    const sent = body(request);
    state.assignBodies.push(sent);
    const person = PEOPLE.find((p) => p.id === sent.user_id);
    if (!person) return json(route, { detail: 'Unable to create assignment. Member not found' }, 400);
    const seated: Seated = { id: `a-${person.first.toLowerCase()}`, person, position: String(sent.position ?? '') };
    state.assignments.push(seated);
    return json(route, { ...assignmentOf(seated), evoc_warnings: [], overtime_warnings: [] }, 201);
  });
  await page.route(`**/api/v1/scheduling/shifts/${SHIFT_ID}`, (route) => json(route, shiftOf()));
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8cp-trainers-for-other-seats', async ({ page }) => {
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
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await page.clock.setFixedTime(zoned(zoneDay(0), 10, 0));
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto('/scheduling/admin/settings/general');
  await settle(page);

  const card = page
    .locator('div.card-secondary')
    .filter({ has: page.getByRole('heading', { name: 'Seat trainers', exact: true }) });
  const heading = card.getByRole('heading', { name: 'Seat trainers', exact: true });
  const driverCard = card.getByRole('combobox', { name: 'Driver/Operator trainer card' });
  const officerCard = card.getByRole('combobox', { name: 'Officer trainer card' });
  const swimmerCard = card.getByRole('combobox', { name: 'Rescue Swimmer trainer card' });
  await heading.waitFor();
  await expect(driverCard).toHaveValue('driver_trainer');
  await expect(officerCard).toHaveValue('officer_trainer');
  await expect(swimmerCard).toHaveValue('');
  // The department's own qualifications are offered once the catalogue lands.
  await expect(swimmerCard.locator(`option[value="${TRAINER_CODE}"]`)).toHaveCount(1);

  const panel = page.getByRole('dialog').filter({ hasText: 'Crew Board' }).first();
  const seats = panel.locator('section').filter({ has: page.getByRole('heading', { name: 'Training seats' }) });
  const note = seats.getByText('Rescue Swimmer trainer needed.');
  const search = panel.getByRole('textbox', { name: 'Search members' });
  const picker = panel.getByRole('listbox', { name: 'Select a member' });
  const assignButton = panel.getByRole('button', { name: 'Assign', exact: true });

  await recordShots(page, '8cp-trainers-for-other-seats', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(900);
      await centre(page, heading);
      await page.waitForTimeout(600);
    });

    await shot('defaults', async () => {
      await centre(page, driverCard);
      await page.waitForTimeout(2600);
      await centre(page, swimmerCard);
      await expect(swimmerCard.locator('option:checked')).toHaveText('No trainer card');
    });

    await shot('choose', async () => {
      await page.waitForTimeout(500);
      await choose(page, swimmerCard, TRAINER_CODE);
      await expect(swimmerCard.locator('option:checked')).toHaveText('Rescue Swimmer Trainer');
      await page.waitForTimeout(600);
    });

    await shot(
      'save',
      async () => {
        const save = page.getByRole('button', { name: 'Save Settings', exact: true });
        await centre(page, save);
        await tap(page, save);
        await expect.poll(() => state.puts.length).toBe(1);
        expect(state.puts[0]).toEqual({
          ...STORED,
          trainerQualifications: {
            driver: 'driver_trainer',
            officer: 'officer_trainer',
            [SEAT]: TRAINER_CODE,
          },
        });
        await page.getByRole('status').filter({ hasText: 'Settings saved' }).waitFor();
      },
      async () => {
        await page.goto(`/scheduling?shift=${SHIFT_ID}`);
        await settle(page);
        await panel.getByText(nameOf(LEE)).first().waitFor();
        await page.evaluate(() => {
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        });
        await page.waitForTimeout(500);
      }
    );

    await shot('tick', async () => {
      const box = seats.getByRole('checkbox', { name: 'Rescue Swimmer training seat' });
      await centre(page, box);
      await page.waitForTimeout(700);
      await tap(page, box);
      await expect(box).toBeChecked();
      expect(state.seatBodies).toEqual([{ positions: [{ position: SEAT }] }]);
      await expect(panel.getByText('Rescue Swimmer Candidate').first()).toBeVisible();
      await note.waitFor();
      await expect(seats.getByText('No designated trainer is in the Rescue Swimmer seat.')).toBeVisible();
      await centre(page, note);
    });

    await shot('assign', async () => {
      const realSeat = panel.getByRole('button', { name: 'Assign someone as Rescue Swimmer', exact: true });
      await centre(page, realSeat);
      await tap(page, realSeat);
      await expect(panel.locator('#assign-position')).toHaveValue(SEAT);
      await tap(page, search);
      await search.pressSequentially(CASEY.first, { delay: 40 });
      await picker.selectOption(CASEY.id);
      await page.waitForTimeout(250);
      await centre(page, assignButton);
      await tap(page, assignButton);
      await page.getByText('Member assigned').first().waitFor();
      expect(state.assignBodies).toEqual([expect.objectContaining({ user_id: CASEY.id, position: SEAT })]);
    });

    await shot('named', async () => {
      const trainer = seats.getByText(`Rescue Swimmer trainer: ${nameOf(CASEY)}`);
      await trainer.waitFor();
      await expect(note).toHaveCount(0);
      await centre(page, trainer);
      await page.waitForTimeout(800);
    });
  });

  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
