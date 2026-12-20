import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  VIDEO_ROOT,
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
 * Short 8FY — "Mandatory For, From Your Ticks", on a phone, in a
 * Central-time department.
 *
 * Events Administration › Create Event with the type Training opens the
 * training-event form. Event Details (title, a Tuesday 7–9 PM, the
 * training ground) is filled off the record; the short opens on Training
 * Info's Counts toward attendance, which offers the department's three
 * Session Attendance requirements, each with whom it applies to
 * (AttendanceRequirementChecklist). Monthly Drills (60%, Active and
 * Probationary) and Officer Drills (50%, by rank) are ticked; Life Member
 * Drills is not.
 *
 * Each tick asks POST /training/sessions/mandatory-tiers who those
 * requirements grade (useMandatoryTierPrefill). The answers are the
 * backend's: mandatory_tiers.py runs mandatory_tiers_for_requirements over
 * the same requirements and the default ladder, which also gives the
 * Settings step's member types (visible-event-types). The capture asserts
 * each body the form sends.
 *
 * On Settings, Mandatory attendance is still off: the ticks never tick it.
 * Ticking it writes the suggestion in — Only these member types, Probationary
 * and Active Member — with the note "Pre-filled from Counts toward
 * attendance", which names Officer Drills and why it adds no one. Life
 * Member is then ticked by hand, after which the ticks stop changing Mandatory
 * for. Create Event is asserted to POST /events with is_mandatory, those three
 * member types, and both requirements in training_details; the event page
 * then carries Mandatory and Counts toward attendance.
 *
 * The browser's clock is fixed at 10 AM on the render day. Every name and
 * place is invented. Events and training serialize snake_case.
 */

const ID = '8fy-mandatory-from-the-ticks';
const ORG = 'org-1';
const iso = (d: Date) => d.toISOString();
const TODAY = zoneDay(0);
const MORNING = zoned(TODAY, 10, 0);
const STAMP = iso(zoned(zoneDay(-120), 9, 0));

/** The first Tuesday at least a week out. */
function tuesdayFrom(from: number): number {
  for (let offset = from; offset < from + 7; offset += 1) {
    if (zoneDay(offset).getUTCDay() === 2) return offset;
  }
  throw new Error('no Tuesday within a week');
}
const DRILL_DAY = zoneDay(tuesdayFrom(7));
const START = zoned(DRILL_DAY, 19, 0);
const END = zoned(DRILL_DAY, 21, 0);
const NEW_ID = 'evt-pump-drill';
const TITLE = 'Pump Operations Drill';

const GROUND = {
  id: 'loc-ground',
  organization_id: ORG,
  name: 'Station 2 Training Ground',
  address: '200 Example Avenue',
  city: 'Oakville',
  state: 'IL',
  zip: '60000',
  building: null,
  is_active: true,
  created_at: STAMP,
  updated_at: STAMP,
};

// ── The department's Session Attendance requirements ──────────────────────

// MandatoryTiersRequest reads requirement ids as UUIDs.
const MONTHLY = '6f1c2a4e-0d1b-4c6a-9a51-3b2e7d8f0a11';
const OFFICER = '6f1c2a4e-0d1b-4c6a-9a51-3b2e7d8f0a12';
const LIFE = '6f1c2a4e-0d1b-4c6a-9a51-3b2e7d8f0a13';

/** Who each applies to, as mandatory_tiers.py is given it too. */
const SCOPES = [
  {
    id: MONTHLY,
    name: 'Monthly Drills',
    pct: 60,
    applies_to_all: false,
    required_membership_types: ['active', 'probationary'],
    required_roles: null,
    required_positions: null,
  },
  {
    id: OFFICER,
    name: 'Officer Drills',
    pct: 50,
    applies_to_all: false,
    required_membership_types: null,
    required_roles: ['captain', 'lieutenant'],
    required_positions: null,
  },
  {
    id: LIFE,
    name: 'Life Member Drills',
    pct: 30,
    applies_to_all: false,
    required_membership_types: ['life'],
    required_roles: null,
    required_positions: null,
  },
];

/** TrainingRequirementResponse, as GET /training/requirements lists it. */
const REQUIREMENTS = SCOPES.map(({ pct, ...scope }) => ({
  ...scope,
  organization_id: ORG,
  description: null,
  requirement_type: 'session_attendance',
  source: 'department',
  registry_name: null,
  registry_code: null,
  is_editable: true,
  allows_external_credit: false,
  allows_chief_override: false,
  shift_credited: false,
  credited_seat: null,
  training_type: null,
  required_hours: null,
  required_courses: null,
  required_shifts: null,
  required_calls: null,
  required_transports: null,
  required_refusals: null,
  required_attendance_pct: pct,
  evaluation_excludes_lowest_rating: false,
  required_call_types: null,
  required_skills: null,
  checklist_items: null,
  passing_score: null,
  max_attempts: null,
  frequency: 'annual',
  year: null,
  new_member_cutoff_date: null,
  existing_member_deadline: null,
  start_date: null,
  due_date: null,
  time_limit_days: null,
  due_date_type: 'calendar_period',
  rolling_period_months: null,
  period_start_month: 1,
  period_start_day: 1,
  period_end_month: null,
  period_end_day: null,
  include_current_month: null,
  recency_days: null,
  escalate_after_days: null,
  category_ids: null,
  active: true,
  created_at: STAMP,
  updated_at: STAMP,
  created_by: null,
  applies_to_joined_before: null,
  config_warning: null,
}));

/** The two bodies the ticks send, in order: one tick, then both. */
const ASKS = [[MONTHLY], [MONTHLY, OFFICER]];

interface Tiers {
  everyone: boolean;
  tier_ids: string[];
  unmapped: { requirement_id: string; name: string; reason: string; applies_to_no_one: boolean }[];
  source_ids: string[];
}

/** mandatory_tiers.py: the endpoint's answers, and the ladder's member types. */
function backend(): { membership_types: { value: string; label: string }[]; answers: Tiers[] } {
  const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
  const script = join(VIDEO_ROOT, 'shorts', ID, 'mandatory_tiers.py');
  const args = {
    requirements: SCOPES.map(({ pct: _pct, ...scope }) => scope),
    asks: ASKS,
  };
  const run = spawnSync(python, ['-I', script, JSON.stringify(args)], { encoding: 'utf8', timeout: 120_000 });
  if (run.status !== 0) throw new Error(`mandatory_tiers.py did not run: ${run.stderr}`);
  return JSON.parse(run.stdout) as { membership_types: { value: string; label: string }[]; answers: Tiers[] };
}

const BACKEND = backend();
const BOTH = BACKEND.answers[1];

const state = {
  asked: [] as unknown[],
  created: [] as Record<string, unknown>[],
  unmocked: new Set<string>(),
};

/** EventResponse for the drill once it is created. */
function detail() {
  return {
    id: NEW_ID,
    organization_id: ORG,
    title: TITLE,
    description: null,
    event_type: 'training',
    start_datetime: iso(START),
    end_datetime: iso(END),
    location_id: GROUND.id,
    location: null,
    location_name: GROUND.name,
    requires_rsvp: false,
    rsvp_deadline: null,
    max_attendees: null,
    allowed_rsvp_statuses: ['going', 'not_going'],
    is_mandatory: true,
    mandatory_membership_types: ['probationary', 'active', 'life'],
    counts_toward_attendance: true,
    allow_guests: false,
    ask_dietary_restrictions: false,
    attendee_visibility: null,
    send_reminders: true,
    reminder_target: 'all',
    reminder_schedule: [24],
    check_in_window_type: 'flexible',
    check_in_minutes_before: 60,
    check_in_minutes_after: 15,
    check_in_opens_at: iso(zoned(DRILL_DAY, 18, 0)),
    check_in_closes_at: iso(zoned(DRILL_DAY, 21, 15)),
    require_checkout: false,
    allow_guest_check_in: false,
    guest_check_in_creates_prospect: false,
    custom_fields: {},
    attachments: [],
    is_recurring: false,
    is_draft: false,
    is_cancelled: false,
    postponed_from_start: null,
    postponement_reason: null,
    going_count: 0,
    occupied_seats: 0,
    rsvp_count: 0,
    user_rsvp_status: null,
    user_attended: false,
    attendance_finalized_at: null,
    attendance_finalized_by_name: null,
    organizer_name: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
    created_by_name: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
    can_manage_organizers: true,
    can_review_attendance_requests: true,
    attendance_access: 'events_manager',
    can_correct_attendance_times: true,
    can_edit_event: true,
    can_reopen_attendance: true,
    can_view_attendees: true,
    can_staff_event: false,
    can_record_crr: false,
    can_record_guest_headcount: false,
    created_at: iso(MORNING),
    updated_at: iso(MORNING),
  };
}

/** The session build_session_for_event attaches, with both links. */
function session() {
  return {
    id: 'ts-pump-drill',
    organization_id: ORG,
    event_id: NEW_ID,
    course_id: null,
    category_id: null,
    program_id: null,
    phase_id: null,
    requirement_id: null,
    attendance_requirement_ids: [MONTHLY, OFFICER],
    counts_toward_attendance: true,
    course_name: TITLE,
    course_code: null,
    training_type: 'continuing_education',
    credit_hours: 2,
    instructor: null,
    instructor_id: null,
    issues_certification: false,
    expiration_months: null,
    counts_toward_certification: true,
    auto_create_records: true,
    require_completion_confirmation: false,
    approval_deadline_days: 7,
    is_finalized: false,
    created_at: iso(MORNING),
    updated_at: iso(MORNING),
  };
}

const member = (id: string, first: string, last: string) => ({
  id,
  organization_id: ORG,
  username: `${first[0] ?? ''}${last}`.toLowerCase(),
  first_name: first,
  last_name: last,
  email: `${first}.${last}@example.com`.toLowerCase(),
  rank: 'firefighter',
  status: 'active',
});

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/locations**', (route) => json(route, [GROUND]));
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    (route) =>
      json(route, [
        member(TEST_USER.id, TEST_USER.first_name, TEST_USER.last_name),
        member('u-quill', 'Jamie', 'Quill'),
      ])
  );
  await page.route('**/api/v1/operational-ranks**', (route) => json(route, []));
  await page.route('**/api/v1/training/courses**', (route) => json(route, []));
  await page.route('**/api/v1/training/requirements**', (route) => json(route, REQUIREMENTS));
  await page.route('**/api/v1/training/categories**', (route) => json(route, []));
  await page.route('**/api/v1/training/programs/programs**', (route) => json(route, []));
  await page.route('**/api/v1/training/sessions/mandatory-tiers', (route) => {
    const body = route.request().postDataJSON() as { requirement_ids: string[] };
    state.asked.push(body);
    const at = ASKS.findIndex((ask) => JSON.stringify(ask) === JSON.stringify(body.requirement_ids));
    if (at < 0) return json(route, { detail: 'unexpected ask' }, 400);
    return json(route, BACKEND.answers[at]);
  });
  await page.route('**/api/v1/training/sessions/by-event/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/approval')) return json(route, null);
    return json(route, session());
  });
  await page.route('**/api/v1/apparatus-events/events/**', (route) => json(route, { detail: 'Not found' }, 404));
  await page.route('**/api/v1/meetings/waiver-requests/**', (route) => json(route, { detail: 'Not found' }, 404));
  await page.route('**/api/v1/training/waivers/requests/eligibility**', (route) =>
    json(route, { detail: 'Not found' }, 404)
  );
  await page.route('**/api/v1/nfc-activity/event-taps**', (route) => json(route, { items: [], total: 0 }));
  // The navigation's own reads.
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'training'], module_settings: {} })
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
  // Asked by the event form; a Training event has no volunteer sheet.
  await page.route('**/api/v1/event-requests/outreach-roles', (route) =>
    json(route, { roles: [], staffable_event_types: ['public_education', 'fundraiser', 'ceremony', 'social'] })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/events' || url.pathname.startsWith('/api/v1/events/'),
    async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname.replace(/^\/api\/v1\/events/, '').replace(/^\//, '');
      const method = req.method();

      if (path === '' && method === 'GET') return json(route, []);
      if (path === '' && method === 'POST') {
        state.created.push(req.postDataJSON() as Record<string, unknown>);
        return json(route, detail(), 201);
      }
      if (path === 'templates') return json(route, []);
      if (path === 'missed-mandatory') return json(route, []);
      if (path === 'visible-event-types') {
        return json(route, {
          visible_event_types: ['business_meeting', 'public_education', 'training', 'social', 'fundraiser', 'other'],
          custom_event_categories: [],
          visible_custom_categories: [],
          membership_types: BACKEND.membership_types,
        });
      }

      const [id = '', ...rest] = path.split('/');
      const sub = rest.join('/');
      if (id !== NEW_ID) return route.fallback();
      if (sub === '') return json(route, detail());
      if (sub === 'stats') {
        return json(route, {
          event_id: NEW_ID,
          total_rsvps: 0,
          going_count: 0,
          not_going_count: 0,
          maybe_count: 0,
          checked_in_count: 0,
          total_guests: 0,
        });
      }
      if (
        [
          'rsvps',
          'rsvp-history',
          'attachments',
          'attendees',
          'attendance-petitions',
          'external-attendees',
          'eligible-members',
        ].includes(sub)
      ) {
        return json(route, []);
      }
      if (sub === 'attendance-petitions/mine') {
        return json(route, { petition: null, can_request: false, unavailable_reason: null, can_withdraw: false });
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test(`capture ${ID}`, async ({ page }) => {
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
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  // The backend's answers are the ones the short narrates.
  expect(BACKEND.membership_types.map((t) => t.label)).toEqual([
    'Probationary',
    'Active Member',
    'Senior Member',
    'Life Member',
  ]);
  expect(BOTH).toEqual({
    everyone: false,
    tier_ids: ['probationary', 'active'],
    unmapped: [
      {
        requirement_id: OFFICER,
        name: 'Officer Drills',
        reason: "It applies by rank or position, which can't be chosen as a member type",
        applies_to_no_one: false,
      },
    ],
    source_ids: [MONTHLY],
  });

  await prepare(page);
  await page.clock.setFixedTime(MORNING);
  await signIn(page, {
    permissions: ['events.view', 'events.create', 'events.edit', 'events.manage', 'locations.view', 'training.view'],
  });
  await mock(page);
  await page.goto('/events/admin?tab=create');

  const main = page.getByRole('main');
  const next = main.getByRole('button', { name: 'Next', exact: true });
  const stepLine = (n: number, name: string) => main.getByText(`Step ${n} of 4 · ${name}`, { exact: true });
  const counts = main.locator('fieldset', { has: page.locator('legend', { hasText: 'Counts toward attendance' }) });
  const tick = (name: string) => counts.getByRole('checkbox', { name, exact: true });
  const monthly = tick('Monthly Drills (60%)');
  const officer = tick('Officer Drills (50%)');
  const life = tick('Life Member Drills (30%)');
  const mandatory = main.locator('#is-mandatory');
  const some = main.locator('#mandatory-scope-some');
  const type = (label: string) => main.getByRole('checkbox', { name: label, exact: true });
  const note = main.getByRole('note').filter({ hasText: 'Pre-filled from Counts toward attendance' });

  // Event Details, before the recording starts.
  const eventType = main.locator('#event-type');
  await eventType.waitFor();
  await settle(page);
  await eventType.selectOption('training');
  await main.getByRole('status').filter({ hasText: 'Switched to the training form' }).waitFor();
  await main.getByRole('textbox', { name: 'Title', exact: true }).fill(TITLE);
  await main.locator('#start-datetime').fill(dayKey(DRILL_DAY));
  await main.getByRole('combobox', { name: 'Start time hour' }).selectOption('7');
  await main.getByRole('combobox', { name: 'Start time AM/PM' }).selectOption('PM');
  await main.locator('#end-datetime').fill(dayKey(DRILL_DAY));
  await main.getByRole('combobox', { name: 'End time hour' }).selectOption('9');
  await main.getByRole('combobox', { name: 'End time AM/PM' }).selectOption('PM');
  await main.locator('#location-select').selectOption(GROUND.id);
  await next.click();
  await expect(stepLine(2, 'Training Info')).toBeAttached();
  await expect(monthly).not.toBeChecked();
  // Open on the legend and its note, the first requirement under them.
  await centre(page, main.locator('#training-attendance-note'));
  await settle(page);

  await recordShots(page, ID, async (shot) => {
    await shot('hook', async () => {
      await expect(counts).toContainText('Member categories: Active, Probationary');
      await expect(counts).toContainText('Applies to members by rank or position');
      await expect(counts).toContainText('Member categories: Life');
      await page.waitForTimeout(1500);
      await centre(page, officer);
      await page.waitForTimeout(800);
    });

    await shot('tick', async () => {
      await tap(page, monthly);
      await expect(monthly).toBeChecked();
      await expect.poll(() => state.asked.length).toBe(1);
      await page.waitForTimeout(1200);
      await tap(page, officer);
      await expect(officer).toBeChecked();
      await expect.poll(() => state.asked.length).toBe(2);
      await expect(life).not.toBeChecked();
      expect(state.asked).toEqual(ASKS.map((ids) => ({ requirement_ids: ids })));
    });

    await shot('counting', async () => {
      const line = main.locator('#training-attendance-note');
      await expect(line).toContainText(
        'It does not make attending mandatory; that is set under Mandatory attendance on the Settings step, which uses these ticks to suggest who.'
      );
      await centre(page, line);
      await page.waitForTimeout(1200);
    });

    await shot('settings', async () => {
      await tap(page, next);
      await expect(stepLine(3, 'Settings')).toBeAttached();
      await settle(page);
      await centre(page, mandatory);
      // Ticking requirements never ticks Mandatory attendance.
      await expect(mandatory).not.toBeChecked();
      await page.waitForTimeout(1200);
      await tap(page, mandatory);
      await expect(mandatory).toBeChecked();
    });

    await shot('filled', async () => {
      await expect(some).toBeChecked();
      await expect(type('Probationary')).toBeChecked();
      await expect(type('Active Member')).toBeChecked();
      await expect(type('Senior Member')).not.toBeChecked();
      await expect(type('Life Member')).not.toBeChecked();
      await expect(note).toContainText('Monthly Drills → Probationary, Active Member.');
      await centre(page, main.locator('#mandatory-scope-some'));
      await page.waitForTimeout(1500);
    });

    await shot('unmapped', async () => {
      await expect(note).toContainText(
        "Officer Drills: It applies by rank or position, which can't be chosen as a member type; choose All members if they must attend."
      );
      await centre(page, note);
      await page.waitForTimeout(1500);
    });

    await shot('own', async () => {
      await centre(page, type('Life Member'));
      await page.waitForTimeout(800);
      await tap(page, type('Life Member'));
      await expect(type('Life Member')).toBeChecked();
      const after = main.getByText('Once you change these, ticks on Training Info no longer update them.', {
        exact: false,
      });
      await centre(page, after);
      await page.waitForTimeout(1200);
      await tap(page, next);
      await expect(stepLine(4, 'Review')).toBeAttached();
      await settle(page);
    });

    await shot('create', async () => {
      // The admin hub's header carries a Create Event button too; this is the form's own.
      const create = main.locator('button[type="submit"]', { hasText: 'Create Event' });
      await centre(page, create);
      await tap(page, create);
      await expect.poll(() => state.created.length).toBe(1);
      expect(state.created[0]).toEqual(
        expect.objectContaining({
          title: TITLE,
          event_type: 'training',
          location_id: GROUND.id,
          start_datetime: iso(START),
          end_datetime: iso(END),
          is_mandatory: true,
          mandatory_membership_types: ['probationary', 'active', 'life'],
          training_details: {
            training_type: 'continuing_education',
            issues_certification: false,
            counts_toward_certification: true,
            auto_create_records: true,
            require_completion_confirmation: false,
            attendance_requirement_ids: [MONTHLY, OFFICER],
          },
        })
      );
      await page.waitForURL(`**/events/${NEW_ID}`);
      await main.getByRole('heading', { name: TITLE }).first().waitFor();
      await settle(page);
      const badges = main.getByText('Mandatory', { exact: true }).first();
      await expect(badges).toBeVisible();
      await expect(main.getByText('Counts toward attendance', { exact: true }).first()).toBeVisible();
      await page.waitForTimeout(1500);
    });
  });

  expect(state.asked).toHaveLength(2);
  expect([...state.unmocked]).toEqual([]);
});
