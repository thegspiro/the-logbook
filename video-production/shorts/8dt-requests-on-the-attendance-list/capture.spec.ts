import { readFile } from 'node:fs/promises';

import { expect, test, type Download, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8DT — "Members' Requests, Kept Off the Screen", on a phone, for an
 * events manager (events.manage), in a Central-time department.
 *
 * The Awards Dinner asks about food (ask_dietary_restrictions). Seven members
 * have answered; three who are coming shared a request, and Casey Ortiz, who
 * said Not Going, still has text saved from an earlier answer. The Attendance
 * tab's roster (EventRSVPSection) marks the three lines **Has a request**,
 * reads "Requests: 3 dietary, 1 accessibility" and offers the Has a request
 * (3) filter; Casey's line carries no label (standingRequests, EV2-60). Dana
 * Whitfield's **⋮** menu holds both answers under Dietary restrictions and
 * Accessibility needs, and SHARED_REQUEST_NOTE under them.
 *
 * Export CSV asks first (exportAttendanceCSV in EventDetailPage): "This file
 * includes members' requests", Export / Don't export. Export is asserted to
 * POST /events/{id}/rsvps/export-record once, with no body, before the file is
 * made, and the downloaded file to carry the three requests in its Dietary
 * Restrictions and Accessibility Needs columns and nothing of Casey's old
 * answer. The download is a browser save the recording never shows, so no
 * path from this machine is on screen. The last line's Print Roster claim is
 * printRoster's table (Name, RSVP Status, Checked In, Guests, Signature).
 *
 * The browser's clock is fixed. Every GET the fixtures' catch-all answers
 * with `{}` is recorded and fails the capture. Every name, address and
 * request is invented.
 */

const ORG = 'org-1';
const EVENT_ID = 'evt-awards-dinner';
const iso = (d: Date) => d.toISOString();
const TODAY = zoneDay(0);
const DINNER_DAY = zoneDay(3);
const NOW = zoned(TODAY, 10, 0);
const START = zoned(DINNER_DAY, 18, 0);
const END = zoned(DINNER_DAY, 21, 0);
const STAMP = iso(zoned(zoneDay(-6), 9, 0));
const FILE = 'Awards_Dinner_attendance.csv';

const DANA_DIET = 'No pork, and no shellfish (allergy)';
const DANA_ACCESS = 'A seat near the door, with no steps to it';
const AVERY_DIET = 'Vegetarian';
const SAM_DIET = 'Gluten free';
const CASEY_OLD = 'Dairy free';

const rsvp = (id: string, name: string, status: string, needs: { diet?: string; access?: string } = {}) => ({
  id: `rsvp-${id}`,
  event_id: EVENT_ID,
  user_id: `u-${id}`,
  user_name: name,
  user_email: `${id}@example.com`,
  status,
  guest_count: 0,
  ...(needs.diet ? { dietary_restrictions: needs.diet } : {}),
  ...(needs.access ? { accessibility_needs: needs.access } : {}),
  responded_at: STAMP,
  updated_at: STAMP,
  checked_in: false,
  source: 'logbook',
  source_label: 'The Logbook',
});

const RSVPS = [
  rsvp('brooks', 'Avery Brooks', 'going', { diet: AVERY_DIET }),
  rsvp('reyes', 'Jordan Reyes', 'going'),
  rsvp('whitfield', 'Dana Whitfield', 'going', { diet: DANA_DIET, access: DANA_ACCESS }),
  rsvp('okafor', 'Sam Okafor', 'going', { diet: SAM_DIET }),
  rsvp('natarajan', 'Priya Natarajan', 'maybe'),
  rsvp('lee', 'Morgan Lee', 'going'),
  rsvp('ortiz', 'Casey Ortiz', 'not_going', { diet: CASEY_OLD }),
];

const state = {
  exportRecords: [] as (string | null)[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

/** EventResponse for the dinner. */
function dinner() {
  return {
    id: EVENT_ID,
    organization_id: ORG,
    title: 'Awards Dinner',
    description: 'The annual awards dinner. Family welcome; dinner is served at 6:30.',
    event_type: 'social',
    start_datetime: iso(START),
    end_datetime: iso(END),
    location_id: null,
    location: null,
    location_name: 'Oakville Community Hall',
    requires_rsvp: true,
    rsvp_deadline: null,
    allowed_rsvp_statuses: ['going', 'not_going', 'maybe'],
    is_mandatory: false,
    counts_toward_attendance: false,
    allow_guests: false,
    ask_dietary_restrictions: true,
    attendee_visibility: null,
    send_reminders: true,
    reminder_target: 'going',
    reminder_schedule: [24],
    check_in_window_type: 'flexible',
    check_in_minutes_before: 60,
    check_in_minutes_after: 15,
    check_in_opens_at: iso(new Date(START.getTime() - 60 * 60_000)),
    check_in_closes_at: iso(END),
    require_checkout: false,
    allow_guest_check_in: false,
    guest_check_in_creates_prospect: false,
    custom_fields: {},
    attachments: [],
    is_recurring: false,
    is_draft: false,
    is_cancelled: false,
    postponed_at: null,
    postponed_from_start: null,
    postponement_reason: null,
    going_count: 5,
    occupied_seats: 5,
    rsvp_count: 7,
    maybe_count: 1,
    not_going_count: 1,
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
    created_at: STAMP,
    updated_at: STAMP,
  };
}

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/apparatus-events/events/**', (route) => json(route, { detail: 'Not found' }, 404));
  await page.route('**/api/v1/meetings/waiver-requests/**', (route) => json(route, { detail: 'Not found' }, 404));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events'], module_settings: {} })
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
  await page.route('**/api/v1/nfc-activity/event-taps**', (route) => json(route, { items: [], total: 0 }));
  await page.route('**/api/v1/training/sessions/by-event/**', (route) => json(route, { detail: 'Not found' }, 404));
  await page.route(
    (url) => url.pathname === '/api/v1/events' || url.pathname.startsWith('/api/v1/events/'),
    async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname.replace(/^\/api\/v1\/events/, '').replace(/^\//, '');
      const method = req.method();
      if (method !== 'GET') state.writes.push(`${method} ${path}`);

      if (path === '' && method === 'GET') return json(route, []);
      if (path === 'missed-mandatory') return json(route, []);
      const [id = '', ...rest] = path.split('/');
      const sub = rest.join('/');
      if (id !== EVENT_ID) return route.fallback();
      if (sub === '' && method === 'GET') return json(route, dinner());
      if (sub === 'rsvps/export-record' && method === 'POST') {
        state.exportRecords.push(req.postData());
        return route.fulfill({ status: 204, body: '' });
      }
      if (sub === 'stats') {
        return json(route, {
          event_id: EVENT_ID,
          total_rsvps: 7,
          going_count: 5,
          not_going_count: 1,
          maybe_count: 1,
          checked_in_count: 0,
          total_guests: 0,
        });
      }
      if (sub === 'rsvps') return json(route, RSVPS);
      if (sub === 'attendees') {
        return json(
          route,
          RSVPS.filter((r) => r.status === 'going').map((r) => ({
            user_id: r.user_id,
            user_name: r.user_name,
            status: r.status,
          }))
        );
      }
      if (
        ['rsvp-history', 'attachments', 'attendance-petitions', 'external-attendees', 'eligible-members'].includes(sub)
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

test('capture 8dt-requests-on-the-attendance-list', async ({ page }) => {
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
  await page.clock.setFixedTime(NOW);
  await signIn(page, { permissions: ['events.view', 'events.edit', 'events.manage'] });
  await mock(page);
  await page.goto(`/events/${EVENT_ID}`);

  const main = page.getByRole('main');
  const title = main.getByRole('heading', { name: 'Awards Dinner' }).first();
  const tab = main.getByRole('tab', { name: 'Attendance (7)' });
  await title.waitFor();
  await tab.waitFor();
  await settle(page);

  // A line's name shares its paragraph with the label, so lines are found by their menu button.
  const actions = (name: string) => page.getByRole('button', { name: `Actions for ${name}`, exact: true });
  const roster = main.locator('ul').filter({ has: actions('Avery Brooks') });
  const line = (name: string) => roster.locator('li').filter({ has: actions(name) });
  const summary = main.locator('p').filter({ has: page.getByText('Requests:', { exact: true }) });
  const danaMenu = actions('Dana Whitfield');
  const note = main.getByText(
    'The member shared this to help you plan. Please keep it to the people who need it for this event.',
    { exact: true }
  );
  const exportButton = main.getByRole('button', { name: 'Export CSV' });
  const dialog = page.getByRole('dialog');

  await recordShots(page, '8dt-requests-on-the-attendance-list', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1500);
      await centre(page, tab);
      await tap(page, tab);
      await expect(tab).toHaveAttribute('aria-selected', 'true');
      await roster.waitFor();
      await settle(page);
    });

    await shot('badge', async () => {
      for (const name of ['Avery Brooks', 'Dana Whitfield', 'Sam Okafor']) {
        await expect(line(name).getByText('Has a request', { exact: true })).toBeVisible();
      }
      // A decline keeps its old text, and none of it is a request (EV2-60).
      for (const name of ['Jordan Reyes', 'Priya Natarajan', 'Morgan Lee', 'Casey Ortiz']) {
        await expect(line(name).getByText('Has a request', { exact: true })).toHaveCount(0);
      }
      await expect(summary).toHaveText('Requests: 3 dietary, 1 accessibility');
      await expect(main.getByRole('button', { name: 'Has a request (3)' })).toBeVisible();
      await centre(page, line('Avery Brooks'));
      await page.waitForTimeout(1800);
      await centre(page, summary);
      await page.waitForTimeout(1200);
    });

    await shot('menu', async () => {
      await centre(page, line('Dana Whitfield'));
      await page.waitForTimeout(500);
      await tap(page, danaMenu);
      await expect(danaMenu).toHaveAttribute('aria-expanded', 'true');
      const panel = line('Dana Whitfield').locator('dl');
      await expect(panel.getByText('Dietary restrictions', { exact: true })).toBeVisible();
      await expect(panel.getByText(DANA_DIET, { exact: true })).toBeVisible();
      await expect(panel.getByText('Accessibility needs', { exact: true })).toBeVisible();
      await expect(panel.getByText(DANA_ACCESS, { exact: true })).toBeVisible();
      // Only the open menu carries the words.
      await expect(main.getByText(AVERY_DIET, { exact: true })).toHaveCount(0);
      await expect(main.getByText(CASEY_OLD, { exact: true })).toHaveCount(0);
      await centre(page, panel);
      await page.waitForTimeout(1500);
    });

    await shot('note', async () => {
      await expect(note).toBeVisible();
      await centre(page, note);
      await page.waitForTimeout(1500);
    });

    await shot('export', async () => {
      await page.keyboard.press('Escape');
      await expect(danaMenu).toHaveAttribute('aria-expanded', 'false');
      await centre(page, exportButton);
      await page.waitForTimeout(500);
      await tap(page, exportButton);
      await expect(dialog.getByRole('heading', { name: 'This file includes members\u2019 requests' })).toBeVisible();
      await expect(dialog).toContainText(
        'The export lists the dietary restrictions and accessibility needs attendees shared.'
      );
      await expect(dialog.getByRole('button', { name: 'Export', exact: true })).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Don\u2019t export', exact: true })).toBeVisible();
      // Nothing is recorded, and no file made, until the answer.
      expect(state.exportRecords).toEqual([]);
      await page.waitForTimeout(1200);
    });

    await shot('choose', async () => {
      await page.waitForTimeout(1800);
      const download: Promise<Download> = page.waitForEvent('download', { timeout: 30_000 });
      await tap(page, dialog.getByRole('button', { name: 'Export', exact: true }));
      const file = await download;
      expect(state.exportRecords).toEqual([null]);
      expect(file.suggestedFilename()).toBe(FILE);
      const csv = await readFile(await file.path(), 'utf8');
      expect(csv).toContain('Dietary Restrictions,Accessibility Needs,Source');
      expect(csv).toContain(AVERY_DIET);
      expect(csv).toContain(DANA_DIET);
      expect(csv).toContain(DANA_ACCESS);
      expect(csv).toContain(SAM_DIET);
      expect(csv).not.toContain(CASEY_OLD);
      await expect(dialog).toBeHidden();
      await centre(page, line('Avery Brooks'));
      await page.waitForTimeout(1500);
    });
  });

  expect(state.writes).toEqual(['POST evt-awards-dinner/rsvps/export-record']);
  expect([...state.unmocked]).toEqual([]);
});
