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
 * Short 8CA — "Volunteers Arrive Before the Public", on a phone, in a
 * Central-time department.
 *
 * Events Administration › Create Event: the Station Tour template fills a
 * Public Education event with its volunteer signup roles and a 15-minute
 * Volunteer Setup. The tour is moved to a Saturday at 10 AM (the end follows
 * to 11), Volunteer Setup is changed to 30 minutes, and the hint names the
 * 9:30 AM arrival. Create Event is asserted to POST /events with
 * volunteer_setup_minutes 30, and the event page then reads "Volunteers
 * arrive at 9:30 AM to set up" under the date and time.
 *
 * The closing line is what the code does since #5437 (credited_from in
 * backend/app/utils/volunteer_setup.py): a signup-sheet volunteer is credited
 * from the arrival time, any other early arrival from the start.
 *
 * The browser's clock is fixed at 10 AM on the render day. Every name and
 * place is invented.
 */

const ORG = 'org-1';
const iso = (d: Date) => d.toISOString();
const TODAY = zoneDay(0);
const MORNING = zoned(TODAY, 10, 0);
const STAMP = iso(zoned(zoneDay(-60), 9, 0));

/** The first Saturday at least a week out. */
function saturdayFrom(from: number): number {
  for (let offset = from; offset < from + 7; offset += 1) {
    if (zoneDay(offset).getUTCDay() === 6) return offset;
  }
  throw new Error('no Saturday within a week');
}
const TOUR_DAY = zoneDay(saturdayFrom(7));
const START = zoned(TOUR_DAY, 10, 0);
const END = zoned(TOUR_DAY, 11, 0);
const NEW_ID = 'evt-station-tour';

const HALL = {
  id: 'loc-station-1',
  organization_id: ORG,
  name: 'Station 1 Apparatus Floor',
  address: '100 Example Street',
  city: 'Oakville',
  state: 'IL',
  zip: '60000',
  building: null,
  is_active: true,
  created_at: STAMP,
  updated_at: STAMP,
};

/** The Station Tour starter, as the department added it (event_template_starters.py). */
const STATION_TOUR = {
  id: 'tpl-station-tour',
  organization_id: ORG,
  name: 'Station Tour',
  description: 'A guided walk through the station and the engines',
  event_type: 'public_education',
  default_title: 'Station Tour',
  default_description: 'A guided walk through the station, the engines and the gear.',
  default_duration_minutes: 60,
  default_location_id: HALL.id,
  default_volunteer_setup_minutes: 15,
  staffing_roles: [
    { role: 'tour_guide', count: 2, essential: true },
    { role: 'greeter', count: 1, essential: false },
  ],
  requires_rsvp: false,
  is_mandatory: false,
  allow_guests: false,
  require_checkout: false,
  send_reminders: true,
  reminder_target: 'going',
  reminder_schedule: [24],
  check_in_window_type: 'flexible',
  check_in_minutes_before: 60,
  check_in_minutes_after: 15,
  training_details: null,
  is_active: true,
  created_at: STAMP,
  updated_at: STAMP,
};

const ROLES = [
  { value: 'tour_guide', label: 'Tour Guide' },
  { value: 'greeter', label: 'Greeter' },
];

const state = { created: [] as Record<string, unknown>[] };

/** EventResponse for the tour once it is created. */
function tour() {
  return {
    id: NEW_ID,
    organization_id: ORG,
    title: 'Station Tour',
    description: STATION_TOUR.default_description,
    event_type: 'public_education',
    start_datetime: iso(START),
    end_datetime: iso(END),
    volunteer_setup_minutes: 30,
    location_id: HALL.id,
    location: null,
    location_name: HALL.name,
    requires_rsvp: false,
    rsvp_deadline: null,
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
    check_in_opens_at: iso(zoned(TOUR_DAY, 9, 0)),
    check_in_closes_at: iso(END),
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

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/locations**', (route) => json(route, [HALL]));
  await page.route('**/api/v1/event-requests/outreach-roles', (route) =>
    json(route, { roles: ROLES, staffable_event_types: ['public_education', 'fundraiser', 'ceremony', 'social'] })
  );
  await page.route('**/api/v1/apparatus-events/events/**', (route) => json(route, { detail: 'Not found' }, 404));
  await page.route('**/api/v1/meetings/waiver-requests/**', (route) => json(route, { detail: 'Not found' }, 404));
  await page.route('**/api/v1/nfc-activity/event-taps**', (route) => json(route, { items: [], total: 0 }));
  await page.route('**/api/v1/training/sessions/by-event/**', (route) => json(route, { detail: 'Not found' }, 404));
  await page.route(
    (url) => url.pathname === '/api/v1/events' || url.pathname.startsWith('/api/v1/events/'),
    async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname.replace(/^\/api\/v1\/events/, '').replace(/^\//, '');
      const method = req.method();

      if (path === '' && method === 'GET') return json(route, []);
      if (path === '' && method === 'POST') {
        state.created.push(req.postDataJSON() as Record<string, unknown>);
        return json(route, tour(), 201);
      }
      if (path === 'templates') return json(route, [STATION_TOUR]);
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
      if (sub === '') return json(route, tour());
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

test('capture 8ca-volunteer-setup', async ({ page }) => {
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
  await prepare(page);
  await page.clock.setFixedTime(MORNING);
  await signIn(page, {
    permissions: ['events.view', 'events.create', 'events.edit', 'events.manage', 'locations.view'],
  });
  await mock(page);
  await page.goto('/events/admin?tab=create');

  const main = page.getByRole('main');
  const templates = main.getByRole('combobox', { name: 'Start from a template' });
  const setup = main.getByRole('combobox', { name: 'Volunteer Setup', exact: true });
  const hint = main.locator('#volunteer-setup-hint');
  await templates.waitFor();
  await settle(page);

  await recordShots(page, '8ca-volunteer-setup', async (shot) => {
    await shot('hook', async () => {
      await centre(page, templates);
      await page.waitForTimeout(900);
      await choose(page, templates, STATION_TOUR.id);
      await expect(main.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue('Station Tour');
      await expect(main.locator('#event-type')).toHaveValue('public_education');
      await expect(setup).toHaveValue('15');
      await page.waitForTimeout(600);
    });

    await shot('setup', async () => {
      const startDate = main.locator('#start-datetime');
      await centre(page, startDate);
      await tap(page, startDate);
      await startDate.fill(dayKey(TOUR_DAY));
      await choose(page, main.getByRole('combobox', { name: 'Start time hour' }), '10');
      await choose(page, main.getByRole('combobox', { name: 'Start time AM/PM' }), 'AM');
      await expect(main.locator('#end-datetime')).toHaveValue(dayKey(TOUR_DAY));
      await expect(main.getByRole('combobox', { name: 'End time hour' })).toHaveValue('11');
      await expect(main.getByRole('combobox', { name: 'End time AM/PM' })).toHaveValue('AM');
      await centre(page, setup);
      await expect(setup.locator('option:checked')).toHaveText('15 minutes before the start');
      await page.waitForTimeout(900);
      await choose(page, setup, '30');
      await expect(setup.locator('option:checked')).toHaveText('30 minutes before the start');
      await page.waitForTimeout(400);
    });

    await shot('hint', async () => {
      await expect(hint).toHaveText(
        'Volunteers arrive at 9:30 AM. The public is told the start time, and the volunteer signup sheet starts at the arrival time.'
      );
      await centre(page, hint);
      await page.waitForTimeout(1200);
    });

    await shot('save', async () => {
      const sheet = main.getByRole('heading', { name: 'Volunteer Sign-Up' });
      await centre(page, sheet);
      await page.waitForTimeout(900);
      // The admin hub's header carries a Create Event button too; this is the form's own.
      const create = main.locator('button[type="submit"]', { hasText: 'Create Event' });
      await centre(page, create);
      await tap(page, create);
      await expect.poll(() => state.created.length).toBe(1);
      expect(state.created[0]).toEqual(
        expect.objectContaining({
          title: 'Station Tour',
          event_type: 'public_education',
          location_id: HALL.id,
          start_datetime: iso(START),
          end_datetime: iso(END),
          volunteer_setup_minutes: 30,
          staffing_roles: [
            { role: 'tour_guide', count: 2, essential: true },
            { role: 'greeter', count: 1, essential: false },
          ],
        })
      );
      await page.waitForURL(`**/events/${NEW_ID}`);
      await main.getByRole('heading', { name: 'Station Tour' }).first().waitFor();
      await settle(page);
    });

    const arrives = main.getByText('Volunteers arrive at 9:30 AM to set up', { exact: true });
    await shot('page', async () => {
      await centre(page, arrives);
      await page.waitForTimeout(1500);
    });

    await shot('credit', async () => {
      await expect(arrives).toBeVisible();
      await page.waitForTimeout(1500);
    });
  });
});
