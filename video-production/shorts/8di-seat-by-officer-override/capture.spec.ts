import { expect, test, type Page, type Request } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { DEFAULT_SETTINGS, type ShiftSettings } from '../../../frontend/src/modules/scheduling/types/shiftSettings';
import {
  DEV_SERVER,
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
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8DI — "Seat a Member by Officer Override", on a phone.
 *
 * Rescue 1's night shift tonight, with its Rescue Technician seat open. That
 * seat is one of the department's own (`customPositions`, value
 * `rescue_tech`) with no qualification ticked, and nothing else grants it, so
 * nobody is eligible for it.
 *
 * The scheduling manager assigns Jordan Pike to it from Assign someone. The
 * POST without an override is refused as `_validate_assignment_candidate`
 * refuses it for a manager (`seat_override` False): a 400 carrying
 * LB-SCHED-004 and the service's own sentence, with the seat named by its
 * label. The panel opens Seat by officer override?; a reason is typed and
 * Assign anyway resends the POST with override_seat_eligibility and the
 * reason (asserted, and asserted not to carry the medical clearance
 * override). The answer carries the notes `_seat_override_notes` writes: the
 * marker, then the reason. The GET that refreshes the crew afterwards is
 * asserted to carry them, and the crew board shows them under Jordan's seat.
 *
 * Every name is invented. Every GET the signIn fixtures' catch-all answers
 * with `{}` is recorded and fails the capture.
 */

const ORG = 'org-1';
const ME = TEST_USER.id;
const DAY = zoneDay(0);
const STAMP = zoned(zoneDay(-30), 10, 0).toISOString();
const SHIFT_ID = 'shift-rescue1-night';
const SEAT = 'rescue_tech';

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
const JORDAN: Person = { id: 'u-jordan', first: 'Jordan', last: 'Pike' };
const PEOPLE = [ROBIN, SAM, LEE, JORDAN];
const nameOf = (p: Person) => `${p.first} ${p.last}`;

const REASON = 'Only rope-qualified member on tonight';
/** `_validate_assignment_candidate` for a manager who asked for no override. */
/** `SchedulingService._seat_override_notes`: the marker, then the reason. */
const OVERRIDE_NOTES = `[Seated with officer override] ${REASON}`;
const REFUSAL =
  'No rank, certification, training program or open position grants the Rescue Technician seat, so nobody is eligible for it. A scheduling manager can seat this member in it anyway with an override, which is recorded in the audit log.';

const SETTINGS: ShiftSettings = {
  ...DEFAULT_SETTINGS,
  customPositions: [{ value: SEAT, label: 'Rescue Technician', drivesApparatus: false, qualifications: [] }],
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

const SEATS = ['officer', 'driver', SEAT, 'firefighter'].map((position) => ({
  position,
  required: true,
  allow_administrative_members: false,
}));

interface Seated {
  id: string;
  person: Person;
  position: string;
  notes: string | null;
}

const state = {
  assignBodies: [] as Record<string, unknown>[],
  /** The notes on Jordan's row in each GET of the crew, in order. */
  servedNotes: [] as (string | null)[],
  assignments: [
    { id: 'a-robin', person: ROBIN, position: 'officer', notes: null },
    { id: 'a-sam', person: SAM, position: 'driver', notes: null },
    { id: 'a-lee', person: LEE, position: 'firefighter', notes: null },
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
  notes: a.notes,
  is_training: false,
  training_program_id: null,
  training_program_name: null,
  training_evaluator_id: null,
  training_evaluator_name: null,
  on_leave: false,
  created_at: STAMP,
  updated_at: STAMP,
});

function shiftOf() {
  return {
    id: SHIFT_ID,
    organization_id: ORG,
    shift_date: dayKey(DAY),
    start_time: zoned(DAY, 19, 0).toISOString(),
    end_time: zoned(zoneDay(1), 7, 0).toISOString(),
    apparatus_id: 'app-rescue1',
    apparatus_name: 'Rescue 1',
    apparatus_unit_number: 'Rescue 1',
    apparatus_type: 'rescue',
    platoon: null,
    positions: null,
    apparatus_positions: SEATS,
    training_positions: [],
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
    json(route, { configured: true, enabled_modules: ['scheduling', 'training'], module_settings: {} })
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
  await page.route('**/api/v1/scheduling/shift-settings', (route) => json(route, { settings: SETTINGS, stored: true }));
  await page.route('**/api/v1/qualifications', (route) => json(route, { built_in: [], department: [] }));
  await page.route('**/api/v1/scheduling/calendar/**', (route) => json(route, [shiftOf()]));
  await page.route('**/api/v1/apparatus-events/calendar**', (route) => json(route, []));
  await page.route('**/api/v1/scheduling/swap-requests**', (route) =>
    json(route, { items: [], total: 0, skip: 0, limit: 50 })
  );
  // Nothing grants the seat, so nobody — the officer included — is eligible for it.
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
  await page.route(`**/api/v1/scheduling/shifts/${SHIFT_ID}/assignments`, (route) => {
    const request = route.request();
    if (request.method() !== 'POST') {
      const crew = state.assignments.map(assignmentOf);
      const jordan = crew.find((a) => a.user_id === JORDAN.id);
      if (jordan) state.servedNotes.push(jordan.notes);
      return json(route, crew);
    }
    const sent = body(request);
    state.assignBodies.push(sent);
    const person = PEOPLE.find((p) => p.id === sent.user_id);
    const position = String(sent.position ?? '');
    if (!person) return json(route, { detail: 'Unable to create assignment. Member not found' }, 400);
    // The service's refusal for an ungranted department seat, offered to a
    // manager as overridable; the endpoint refuses an override with no reason.
    const overriding = sent.override_seat_eligibility === true;
    if (position === SEAT && !overriding) return json(route, { detail: REFUSAL, code: 'LB-SCHED-004' }, 400);
    if (overriding && !String(sent.override_reason ?? '').trim()) {
      return json(route, { detail: 'Give a reason for seating this member by override.' }, 400);
    }
    const seated: Seated = {
      id: `a-${person.first.toLowerCase()}`,
      person,
      position,
      notes: overriding ? `[Seated with officer override] ${String(sent.override_reason).trim()}` : null,
    };
    state.assignments.push(seated);
    return json(route, { ...assignmentOf(seated), evoc_warnings: [], overtime_warnings: [] }, 201);
  });
  await page.route(`**/api/v1/scheduling/shifts/${SHIFT_ID}`, (route) => json(route, shiftOf()));
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8di-seat-by-officer-override', async ({ page }) => {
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
  await page.goto(`/scheduling?shift=${SHIFT_ID}`);
  await settle(page);

  const panel = page.getByRole('dialog').filter({ hasText: 'Crew Board' }).first();
  const seat = panel.getByRole('button', { name: 'Assign someone as Rescue Technician', exact: true });
  const search = panel.getByRole('textbox', { name: 'Search members' });
  const picker = panel.getByRole('listbox', { name: 'Select a member' });
  const assignButton = panel.getByRole('button', { name: 'Assign', exact: true });
  const override = page.getByRole('dialog', { name: 'Seat by officer override?' });
  const seatNotes = panel.getByText(OVERRIDE_NOTES, { exact: true });

  await panel.getByText(nameOf(LEE)).first().waitFor();
  await seat.waitFor();
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });

  await recordShots(page, '8di-seat-by-officer-override', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(900);
      await centre(page, seat);
      await page.waitForTimeout(600);
    });

    await shot('assign', async () => {
      await tap(page, seat);
      await expect(panel.locator('#assign-position')).toHaveValue(SEAT);
      await tap(page, search);
      await search.pressSequentially(JORDAN.first, { delay: 60 });
      await page.waitForTimeout(300);
      await picker.selectOption(JORDAN.id);
      await page.waitForTimeout(400);
      await centre(page, assignButton);
      await tap(page, assignButton);
      await override.waitFor();
      expect(state.assignBodies).toEqual([expect.objectContaining({ user_id: JORDAN.id, position: SEAT })]);
      expect(state.assignBodies[0]).not.toHaveProperty('override_seat_eligibility');
      expect(state.assignBodies[0]).not.toHaveProperty('override_reason');
    });

    await shot('override', async () => {
      await expect(override.getByText(REFUSAL)).toBeVisible();
      await expect(override.getByRole('button', { name: 'Keep the seat open' })).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('reason', async () => {
      const reason = override.getByRole('textbox', { name: 'Reason' });
      await tap(page, reason);
      await reason.pressSequentially(REASON, { delay: 35 });
      await expect(override.getByText('Saved on the assignment and in the audit log.')).toBeVisible();
      await page.waitForTimeout(500);
      await tap(page, override.getByRole('button', { name: 'Assign anyway' }));
      await page.getByText('Member assigned').first().waitFor();
      expect(state.assignBodies).toHaveLength(2);
      expect(state.assignBodies[1]).toEqual(
        expect.objectContaining({
          user_id: JORDAN.id,
          position: SEAT,
          override_seat_eligibility: true,
          override_reason: REASON,
        })
      );
      expect(state.assignBodies[1]).not.toHaveProperty('override_medical_clearance');
      expect(state.assignBodies[1]).not.toHaveProperty('override_medical_clearance_reason');
    });

    await shot('seated', async () => {
      await seatNotes.waitFor();
      expect(state.servedNotes.at(-1)).toBe(OVERRIDE_NOTES);
      await page.waitForTimeout(400);
      await centre(page, seatNotes);
      await page.waitForTimeout(800);
    });

    await shot('limits', async () => {
      await page.waitForTimeout(1200);
    });
  });

  await expect(override).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
