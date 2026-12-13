import { expect, test, type Locator, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Training Officer Part 2, Chapter 4 — "Training Events", on a landscape
 * tablet.
 *
 * Last night's "Monday Night Drill: Search and Rescue" is a Training event
 * that has ended with twelve members checked in and attendance still open.
 * The officer reads its Training details card, then selects Finalize
 * Attendance and confirms (the POST to finalize-attendance is asserted); the
 * toasts report eleven training records completed and name the one member
 * with no time to credit. Then Edit training details opens the training form
 * on Training Info, locked except Counts toward attendance; the officer ticks
 * the Drill Attendance requirement, steps through to Review and saves (the
 * PATCH is asserted to carry only the attendance links in training_details),
 * and the event page shows the link and the Counts toward attendance badge.
 * Every name, course and number is invented. Responses are snake_case, as the
 * event and training session schemas are.
 */

const SCREEN = { width: 1180, height: 820 };
const ID = 'evt-sar';
const STAMP = '2026-09-01T15:00:00Z';
const LAST_NIGHT = zoneDay(-1);
const START = zoned(LAST_NIGHT, 19, 0);
const END = zoned(LAST_NIGHT, 21, 30);
const iso = (d: Date) => d.toISOString();
const minutesAfter = (d: Date, m: number) => new Date(d.getTime() + m * 60_000);

const NO_TIME = 'Casey Dunmore';
const ROSTER = [
  NO_TIME,
  'Jordan Vellacott',
  'Priya Halvorsen',
  'Marcus Oyelaran',
  'Tess Brannagan',
  'Owen Kettleby',
  'Lena Marchetti',
  'Dev Ashcombe',
  'Rosa Quintanar',
  'Hal Pemberton',
  'Mina Thorsby',
  'Gus Ferraday',
];

// Casey tapped in and straight back out, so there is no time to credit; the
// others are still checked in and finalize derives their time to the end.
const RSVPS = ROSTER.map((name, i) => {
  const checkedIn = minutesAfter(START, i === 0 ? 70 : -10 + i);
  return {
    id: `rsvp-${i + 1}`,
    event_id: ID,
    user_id: `u-${i + 1}`,
    status: 'going',
    guest_count: 0,
    responded_at: iso(minutesAfter(START, -2 * 24 * 60)),
    updated_at: iso(checkedIn),
    checked_in: true,
    checked_in_at: iso(checkedIn),
    ...(i === 0 ? { checked_out_at: iso(checkedIn), attendance_duration_minutes: 0 } : {}),
    user_name: name,
  };
});

const REQUIREMENTS = [
  {
    id: 'req-hours',
    organization_id: 'org-1',
    name: 'Annual Training Hours',
    requirement_type: 'hours',
    source: 'department',
    frequency: 'annual',
    required_hours: 36,
    applies_to_all: true,
  },
  {
    id: 'req-drill',
    organization_id: 'org-1',
    name: 'Drill Attendance',
    requirement_type: 'session_attendance',
    source: 'department',
    frequency: 'annual',
    required_attendance_pct: 60,
    applies_to_all: true,
  },
  {
    id: 'req-probie',
    organization_id: 'org-1',
    name: 'Probationary Drill Attendance',
    requirement_type: 'session_attendance',
    source: 'department',
    frequency: 'annual',
    required_attendance_pct: 75,
    applies_to_all: false,
    required_membership_types: ['probationary'],
  },
];

const CATEGORIES = [
  {
    id: 'cat-sar',
    organization_id: 'org-1',
    name: 'Search and Rescue',
    active: true,
    created_at: STAMP,
    updated_at: STAMP,
  },
];

const COURSES = [
  {
    id: 'crs-search',
    organization_id: 'org-1',
    name: 'Primary and Secondary Search',
    code: 'SAR-210',
    training_type: 'skills_practice',
    credit_hours: 2.5,
    category_ids: ['cat-sar'],
    active: true,
    created_at: STAMP,
    updated_at: STAMP,
  },
];

const state = {
  finalizedAt: null as string | null,
  linked: [] as string[],
  finalizes: 0,
  patches: [] as Record<string, unknown>[],
};

function session() {
  return {
    id: 'ts-sar',
    organization_id: 'org-1',
    event_id: ID,
    course_id: 'crs-search',
    category_id: 'cat-sar',
    requirement_id: 'req-hours',
    attendance_requirement_ids: state.linked,
    counts_toward_attendance: state.linked.length > 0,
    course_name: 'Primary and Secondary Search',
    course_code: 'SAR-210',
    training_type: 'skills_practice',
    credit_hours: 2.5,
    issues_certification: false,
    counts_toward_certification: true,
    auto_create_records: false,
    require_completion_confirmation: false,
    approval_deadline_days: 7,
    is_finalized: Boolean(state.finalizedAt),
    ...(state.finalizedAt ? { finalized_at: state.finalizedAt } : {}),
    created_at: STAMP,
    updated_at: STAMP,
  };
}

function detail() {
  return {
    id: ID,
    organization_id: 'org-1',
    title: 'Monday Night Drill: Search and Rescue',
    description: 'Primary and secondary search in the training tower, with a mannequin rescue from the third floor.',
    event_type: 'training',
    location: 'Station 2 Training Tower',
    location_name: 'Station 2 Training Tower',
    start_datetime: iso(START),
    end_datetime: iso(END),
    requires_rsvp: true,
    allowed_rsvp_statuses: ['going', 'not_going'],
    is_mandatory: false,
    counts_toward_attendance: state.linked.length > 0,
    allow_guests: false,
    ask_dietary_restrictions: false,
    attendee_visibility: null,
    send_reminders: false,
    reminder_target: 'going',
    reminder_schedule: [],
    check_in_window_type: 'flexible',
    check_in_minutes_before: 60,
    check_in_minutes_after: 15,
    require_checkout: false,
    allow_guest_check_in: false,
    guest_check_in_creates_prospect: false,
    custom_fields: {},
    attachments: [],
    is_recurring: false,
    is_draft: false,
    is_cancelled: false,
    attendance_finalized_at: state.finalizedAt,
    attendance_finalized_by_name: state.finalizedAt ? 'Alex Tester' : null,
    organizer_name: 'Lt. Wren Calloway',
    created_by_name: 'Lt. Wren Calloway',
    can_manage_organizers: false,
    can_review_attendance_requests: false,
    attendance_access: 'events_manager',
    can_correct_attendance_times: true,
    can_edit_event: true,
    can_reopen_attendance: false,
    can_view_attendees: false,
    going_count: ROSTER.length,
    occupied_seats: ROSTER.length,
    rsvp_count: ROSTER.length,
    check_in_opens_at: iso(minutesAfter(START, -60)),
    check_in_closes_at: iso(minutesAfter(END, 15)),
    user_attended: false,
    created_at: STAMP,
    updated_at: STAMP,
  };
}

const STATS = {
  event_id: ID,
  total_rsvps: ROSTER.length,
  going_count: ROSTER.length,
  not_going_count: 0,
  maybe_count: 0,
  checked_in_count: ROSTER.length,
  total_guests: 0,
};

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route(
    (url) => url.pathname === '/api/v1/events' || url.pathname.startsWith(`/api/v1/events/${ID}`),
    async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path === '/api/v1/events') return json(route, []);
      const sub = path.slice(`/api/v1/events/${ID}`.length).replace(/^\//, '');
      if (sub === '') {
        if (req.method() === 'PATCH') {
          const body = req.postDataJSON() as { training_details?: { attendance_requirement_ids?: string[] } };
          state.patches.push(body);
          state.linked = body.training_details?.attendance_requirement_ids ?? state.linked;
        }
        return json(route, detail());
      }
      if (sub === 'rsvps') return json(route, RSVPS);
      if (sub === 'stats') return json(route, STATS);
      if (sub === 'rsvp-history') return json(route, []);
      if (sub === 'attendance-petitions') return json(route, []);
      if (sub === 'attendance-petitions/mine') {
        return json(route, { petition: null, can_request: false, unavailable_reason: null, can_withdraw: false });
      }
      if (sub === 'finalize-attendance' && req.method() === 'POST') {
        state.finalizes += 1;
        state.finalizedAt = new Date().toISOString();
        return json(route, {
          updated_count: ROSTER.length - 1,
          training_credit: true,
          training_records_completed: ROSTER.length - 1,
          training_approval_pending: false,
          training_attendees_pending: 0,
          training_attendees_uncredited: 1,
          training_uncredited_names: [NO_TIME],
          admin_hours_entries_removed: 0,
        });
      }
      return route.fallback();
    }
  );
  await page.route(
    (url) => url.pathname.startsWith(`/api/v1/training/sessions/by-event/${ID}`),
    (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/approval')) {
        return json(
          route,
          state.finalizedAt
            ? {
                approval_id: 'ap-sar',
                status: 'approved',
                approval_deadline: state.finalizedAt,
                approved_at: state.finalizedAt,
                attendee_count: ROSTER.length - 1,
                expired: false,
                token: null,
              }
            : null
        );
      }
      return json(route, session());
    }
  );
  await page.route('**/api/v1/training/sessions/mandatory-tiers', (route) =>
    json(route, { everyone: true, tier_ids: [], unmapped: [], source_ids: ['req-drill'] })
  );
  await page.route('**/api/v1/training/requirements**', (route) => json(route, REQUIREMENTS));
  await page.route('**/api/v1/training/categories**', (route) => json(route, CATEGORIES));
  await page.route('**/api/v1/training/courses**', (route) => json(route, COURSES));
  await page.route('**/api/v1/training/programs/programs**', (route) => json(route, []));
  // Nothing to excuse an officer from here: the waiver card stays empty.
  await page.route('**/api/v1/training/waivers/requests/eligibility**', (route) =>
    json(route, { detail: 'Not found' }, 404)
  );
}

/** Rest the (unseen) pointer on a toast: react-hot-toast holds every toast while one is hovered. */
async function holdToast(page: Page, toast: Locator) {
  const box = await toast.boundingBox();
  if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 16-training-01-events', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, { permissions: TEST_USER.permissions });
  await mock(page);
  await page.goto(`/events/${ID}`);

  const main = page.getByRole('main');
  const finalize = main.getByRole('button', { name: 'Finalize Attendance' });
  await finalize.waitFor({ timeout: 15_000 });
  const card = main
    .locator('div.card', { has: page.getByRole('heading', { name: 'Training details', exact: true }) })
    .last();
  await card.getByText('SAR-210 - Primary and Secondary Search').waitFor();
  await settle(page);

  await recordShots(page, '16-training-01-events', async (shot) => {
    await shot('intro', async () => {
      await page.waitForTimeout(800);
    });
    await shot('card', async () => {
      await centre(page, card);
      await card.getByText('Annual Training Hours').waitFor();
    });
    await shot('finalize', async () => {
      await tap(page, finalize);
      await page
        .getByRole('dialog')
        .getByText(/writes a training record for each checked-in member/)
        .waitFor();
    });
    await shot('dialog', async () => {
      await page
        .getByRole('dialog')
        .getByText(/time comes from Edit Times first/)
        .waitFor();
      await page.waitForTimeout(600);
    });
    await shot('records', async () => {
      await tap(page, page.getByRole('dialog').getByRole('button', { name: 'Finalize and close' }));
      await expect.poll(() => state.finalizes).toBe(1);
      const done = page.getByText('Attendance finalized. 11 training records completed');
      await done.waitFor();
      await holdToast(page, done);
    });
    await shot('uncredited', async () => {
      const missed = page.getByText(new RegExp(`^No time to credit for: ${NO_TIME} `));
      await missed.waitFor();
      await holdToast(page, missed);
      await page.waitForTimeout(600);
    });
    await shot('edit', async () => {
      await card.getByText(/Attendance is finalized/).waitFor();
      const edit = card.getByRole('link', { name: 'Edit training details' });
      await centre(page, edit);
      await tap(page, edit);
      await page.waitForURL(`**/events/${ID}/edit?step=training`);
      await main.getByRole('heading', { name: /Training Information/ }).waitFor();
      await settle(page);
      await main.getByText('Locked except Counts toward attendance').waitFor();
    });
    await shot('tick', async () => {
      const counts = main.getByRole('group', { name: 'Counts toward attendance' });
      await centre(page, counts);
      const drill = counts.getByRole('checkbox', { name: 'Drill Attendance (60%)' });
      await tap(page, drill);
      await expect(drill).toBeChecked();
      await centre(page, counts.getByText(/Saving re-grades this session/));
    });
    await shot('save', async () => {
      await tap(page, main.getByRole('button', { name: 'Next', exact: true }));
      await main.getByRole('heading', { name: 'Settings', exact: true }).waitFor();
      await settle(page);
      await tap(page, main.getByRole('button', { name: 'Next', exact: true }));
      const save = main.getByRole('button', { name: 'Save Changes' });
      await save.waitFor();
      await settle(page);
      await tap(page, save);
      await expect.poll(() => state.patches.length).toBe(1);
      expect(state.patches[0]?.training_details).toEqual({ attendance_requirement_ids: ['req-drill'] });
      await page.waitForURL(`**/events/${ID}`);
      await card.getByText('Drill Attendance (60%)').waitFor();
      await settle(page);
      await centre(page, card.getByText('Drill Attendance (60%)'));
      await page.waitForTimeout(1500);
      // The header's badge comes first in the page; the card's heading of the same words after it.
      await centre(page, main.getByText('Counts toward attendance', { exact: true }).first());
    });
  });
});
