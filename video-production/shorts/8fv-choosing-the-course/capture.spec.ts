import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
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
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8FV — "Let the Course Fill In the Session", on a phone, in a
 * Central-time department.
 *
 * Events Administration › Create Event with the type Training opens the
 * training-event form. Event Details (title, a Thursday 6–10 PM, the meeting
 * hall) is filled off the record; the short opens on Training Info, where
 * Course offers its three choices with No course yet selected. From the
 * Course Library and CPR-HCP - CPR/AED Renewal fill the form from the course
 * (`applyLibraryCourse` in trainingDetailsModel.ts): the card names what it
 * took, Training Type reads Certification, Lead Instructor the member the
 * course names, and Credit Hours 4 "From the course (4 hours)". The course
 * was saved with a duration of 4 hours and no credit hours, so its duration
 * is what it is worth (#4347's fallback). Its 24-month expiry ticks "This
 * training issues a certification" with Expiration (months) 24, and its 12
 * participants fill Settings' Max Attendees ("From the course").
 *
 * Create Event is asserted to POST /events with exactly the
 * training_details toAttachPayload builds from that, and max_attendees 12;
 * the event page's Training details card then names the course, as
 * build_session_for_event (training_session_service.py) files it.
 *
 * The browser's clock is fixed at 10 AM on the render day. Every name and
 * place is invented. Events and training serialize snake_case.
 */

const ORG = 'org-1';
const iso = (d: Date) => d.toISOString();
const TODAY = zoneDay(0);
const MORNING = zoned(TODAY, 10, 0);
const STAMP = iso(zoned(zoneDay(-120), 9, 0));

/** The first Thursday at least a week out. */
function thursdayFrom(from: number): number {
  for (let offset = from; offset < from + 7; offset += 1) {
    if (zoneDay(offset).getUTCDay() === 4) return offset;
  }
  throw new Error('no Thursday within a week');
}
const CLASS_DAY = zoneDay(thursdayFrom(7));
const START = zoned(CLASS_DAY, 18, 0);
const END = zoned(CLASS_DAY, 22, 0);
const NEW_ID = 'evt-cpr-renewal';
const TITLE = 'CPR Renewal Night';

const HALL = {
  id: 'loc-hall',
  organization_id: ORG,
  name: 'Station 1 Meeting Hall',
  address: '100 Example Street',
  city: 'Oakville',
  state: 'IL',
  zip: '60000',
  building: null,
  is_active: true,
  created_at: STAMP,
  updated_at: STAMP,
};

const member = (id: string, first: string, last: string, rank: string) => ({
  id,
  organization_id: ORG,
  username: `${first[0] ?? ''}${last}`.toLowerCase(),
  first_name: first,
  last_name: last,
  email: `${first}.${last}@example.com`.toLowerCase(),
  rank,
  status: 'active',
});
const MORGAN = member('u-ellery', 'Morgan', 'Ellery', 'captain');
const USERS = [
  member(TEST_USER.id, TEST_USER.first_name, TEST_USER.last_name, 'lieutenant'),
  MORGAN,
  member('u-quill', 'Jamie', 'Quill', 'firefighter'),
  member('u-ostrander', 'Robin', 'Ostrander', 'firefighter'),
];

/** TrainingCourse, as GET /training/courses lists it. */
const course = (id: string, code: string, name: string, extra: Record<string, unknown>) => ({
  id,
  organization_id: ORG,
  code,
  name,
  active: true,
  category_ids: [],
  created_at: STAMP,
  updated_at: STAMP,
  ...extra,
});
// Saved with a duration and no credit hours: the form credits its duration.
const CPR = course('course-cpr', 'CPR-HCP', 'CPR/AED Renewal', {
  description: 'Adult, child and infant CPR with the AED, then the skills check.',
  training_type: 'certification',
  duration_hours: 4,
  instructor: 'Morgan Ellery',
  expiration_months: 24,
  max_participants: 12,
});
const COURSES = [
  CPR,
  course('course-ff204', 'FF-204', 'Hose Line Advancement', {
    training_type: 'skills_practice',
    duration_hours: 2,
    credit_hours: 2,
  }),
  course('course-hm101', 'HM-101', 'Hazmat Awareness Refresher', {
    training_type: 'continuing_education',
    duration_hours: 3,
    credit_hours: 3,
  }),
];

const state = {
  created: [] as Record<string, unknown>[],
  unmocked: new Set<string>(),
};

/** EventResponse for the class once it is created. */
function detail() {
  return {
    id: NEW_ID,
    organization_id: ORG,
    title: TITLE,
    description: null,
    event_type: 'training',
    start_datetime: iso(START),
    end_datetime: iso(END),
    location_id: HALL.id,
    location: null,
    location_name: HALL.name,
    requires_rsvp: false,
    rsvp_deadline: null,
    max_attendees: 12,
    allowed_rsvp_statuses: ['going', 'not_going'],
    is_mandatory: false,
    counts_toward_attendance: false,
    allow_guests: false,
    ask_dietary_restrictions: false,
    attendee_visibility: null,
    send_reminders: true,
    reminder_target: 'going',
    reminder_schedule: [24],
    check_in_window_type: 'flexible',
    check_in_minutes_before: 60,
    check_in_minutes_after: 15,
    check_in_opens_at: iso(zoned(CLASS_DAY, 17, 0)),
    check_in_closes_at: iso(zoned(CLASS_DAY, 22, 15)),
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

/** The session build_session_for_event files the class under. */
function session() {
  return {
    id: 'ts-cpr-renewal',
    organization_id: ORG,
    event_id: NEW_ID,
    course_id: CPR.id,
    category_id: null,
    program_id: null,
    phase_id: null,
    requirement_id: null,
    attendance_requirement_ids: [],
    counts_toward_attendance: false,
    course_name: CPR.name,
    course_code: CPR.code,
    training_type: 'certification',
    credit_hours: 4,
    instructor: 'Morgan Ellery',
    instructor_id: MORGAN.id,
    issues_certification: true,
    expiration_months: 24,
    counts_toward_certification: true,
    auto_create_records: true,
    require_completion_confirmation: false,
    approval_deadline_days: 7,
    is_finalized: false,
    created_at: iso(MORNING),
    updated_at: iso(MORNING),
  };
}

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/locations**', (route) => json(route, [HALL]));
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    (route) => json(route, USERS)
  );
  // A rank ladder, so the instructor picker prints "Captain", not the code.
  await page.route('**/api/v1/operational-ranks**', (route) =>
    json(
      route,
      [
        ['captain', 'Captain'],
        ['lieutenant', 'Lieutenant'],
        ['firefighter', 'Firefighter'],
      ].map(([code, name], i) => ({
        id: `rank-${code}`,
        organization_id: ORG,
        rank_code: code,
        display_name: name,
        description: null,
        sort_order: i,
        is_active: true,
        eligible_positions: null,
        default_permission_count: 0,
      }))
    )
  );
  await page.route('**/api/v1/training/courses**', (route) => json(route, COURSES));
  await page.route('**/api/v1/training/requirements**', (route) => json(route, []));
  await page.route('**/api/v1/training/categories**', (route) => json(route, []));
  await page.route('**/api/v1/training/programs/programs**', (route) => json(route, []));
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
          membership_types: [
            { value: 'active', label: 'Active' },
            { value: 'probationary', label: 'Probationary' },
          ],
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

test('capture 8fv-choosing-the-course', async ({ page }) => {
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
  const library = main.getByRole('radio', { name: /^From the Course Library/ });
  const none = main.getByRole('radio', { name: /^No course yet \(filed under the event title\)/ });
  const oneOff = main.getByRole('radio', { name: /^One-off course name \(not added to the Course Library\)/ });
  const picker = main.locator('#training-course');
  const card = main.locator('div.rounded-lg.border-blue-500\\/30');
  const trainingType = main.locator('#training-type');
  const instructor = main.locator('#training-instructor');
  const hours = main.locator('#training-credit-hours');
  const certifies = main.locator('#training-issues-certification');
  const expiry = main.locator('#training-expiration-months');

  // Event Details, before the recording starts.
  const type = main.locator('#event-type');
  await type.waitFor();
  await settle(page);
  await type.selectOption('training');
  await main.getByRole('status').filter({ hasText: 'Switched to the training form' }).waitFor();
  await main.getByRole('textbox', { name: 'Title', exact: true }).fill(TITLE);
  await main.locator('#start-datetime').fill(dayKey(CLASS_DAY));
  await main.getByRole('combobox', { name: 'Start time hour' }).selectOption('6');
  await main.getByRole('combobox', { name: 'Start time AM/PM' }).selectOption('PM');
  await main.locator('#end-datetime').fill(dayKey(CLASS_DAY));
  await main.getByRole('combobox', { name: 'End time hour' }).selectOption('10');
  await main.getByRole('combobox', { name: 'End time AM/PM' }).selectOption('PM');
  await main.locator('#location-select').selectOption(HALL.id);
  await next.click();
  await expect(stepLine(2, 'Training Info')).toBeAttached();
  await expect(none).toBeChecked();
  // Open on the Course choice, the Training Information heading above it.
  await none.evaluate((el) => el.closest('fieldset')?.scrollIntoView({ block: 'center' }));
  await settle(page);

  await recordShots(page, '8fv-choosing-the-course', async (shot) => {
    await shot('hook', async () => {
      await expect(oneOff).toBeVisible();
      await expect(
        main.getByText(`Members' records are filed under “${TITLE}” with the training type below.`)
      ).toBeVisible();
      await page.waitForTimeout(1500);
      await centre(page, oneOff);
      await page.waitForTimeout(600);
    });

    await shot('library', async () => {
      await centre(page, library);
      await tap(page, library);
      await expect(library).toBeChecked();
      await expect(picker).toHaveValue('');
      await page.waitForTimeout(600);
      await choose(page, picker, CPR.id);
      await expect(picker.locator('option:checked')).toHaveText('CPR-HCP - CPR/AED Renewal');
    });

    await shot('card', async () => {
      await expect(card).toContainText(
        'Code: CPR-HCP · Type: Certification · Credits: 4h · Expires: 24 months · Instructor: Morgan Ellery · Max participants: 12'
      );
      await centre(page, card);
      await page.waitForTimeout(900);
    });

    await shot('fields', async () => {
      await centre(page, trainingType);
      await expect(trainingType).toHaveValue('certification');
      await expect(instructor).toHaveValue(MORGAN.id);
      await expect(instructor.locator('option:checked')).toHaveText('Morgan Ellery (Captain)');
      await expect(hours).toHaveValue('4');
      await expect(main.getByText(/^From the course \(4 hours\)\. /)).toBeVisible();
      await page.waitForTimeout(1200);
      await centre(page, hours);
    });

    await shot('cert', async () => {
      // The wizard pulls a still-focused field back into view whenever a scroll ends, until a touch,
      // wheel or key says the officer is scrolling. The capture's scroll is none of those, so drop
      // focus first, as a tap elsewhere would, or the page snaps back to the field above.
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      // The middle of the three fields, so the ticked box above and the expiry below both show.
      await centre(page, main.locator('#training-cert-prefix'));
      await expect(certifies).toBeChecked();
      await expect(certifies).toBeInViewport();
      await expect(expiry).toBeInViewport();
      await expect(expiry).toHaveValue('24');
      await page.waitForTimeout(900);
    });

    await shot('settings', async () => {
      await tap(page, next);
      await expect(stepLine(3, 'Settings')).toBeAttached();
      await settle(page);
      const max = main.locator('#max-attendees');
      await centre(page, max);
      await expect(max).toHaveValue('12');
      await expect(main.getByText('From the course. Leave blank for unlimited.')).toBeVisible();
      await page.waitForTimeout(600);
    });

    await shot('create', async () => {
      await tap(page, next);
      await expect(stepLine(4, 'Review')).toBeAttached();
      await settle(page);
      const named = main.getByText('CPR-HCP - CPR/AED Renewal (Course Library)', { exact: true });
      await centre(page, named);
      // The admin hub's header carries a Create Event button too; this is the form's own.
      const create = main.locator('button[type="submit"]', { hasText: 'Create Event' });
      await centre(page, create);
      await tap(page, create);
      await expect.poll(() => state.created.length).toBe(1);
      expect(state.created[0]).toEqual(
        expect.objectContaining({
          title: TITLE,
          event_type: 'training',
          location_id: HALL.id,
          start_datetime: iso(START),
          end_datetime: iso(END),
          max_attendees: 12,
          training_details: {
            course_id: CPR.id,
            training_type: 'certification',
            credit_hours: 4,
            instructor: 'Morgan Ellery',
            instructor_id: MORGAN.id,
            issues_certification: true,
            expiration_months: 24,
            counts_toward_certification: true,
            auto_create_records: true,
            require_completion_confirmation: false,
            attendance_requirement_ids: [],
          },
        })
      );
    });

    await shot('page', async () => {
      await page.waitForURL(`**/events/${NEW_ID}`);
      await main.getByRole('heading', { name: TITLE }).first().waitFor();
      await settle(page);
      const details = main
        .locator('div.card', { has: page.getByRole('heading', { name: 'Training details', exact: true }) })
        .last();
      await centre(page, details);
      await expect(details).toContainText('CPR-HCP - CPR/AED Renewal');
      await page.waitForTimeout(1000);
    });
  });

  expect([...state.unmocked]).toEqual([]);
});
