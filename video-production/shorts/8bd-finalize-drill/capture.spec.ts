import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn, TEST_USER } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
  choose,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';

/**
 * Short 8BD — "Did the Drill Count? Finalize It".
 *
 * On a phone, as the training officer: last night's Training event, ended,
 * attendance not yet finalized, six members checked in. One left an hour
 * early: Edit Times on her row sets her check-out to 8:00 PM. The check-out
 * box opens empty, so the hour and PM are both picked (the period defaults to
 * AM, and 8 AM is before her check-in); the time lands on the check-in's date.
 * The check-in box is left as it opened, so the
 * `PATCH /events/{id}/rsvps/{user}/override` is asserted to carry only
 * `override_check_out_at`. Then Finalize
 * Attendance, through its confirmation; the toast reports the training records
 * completed, built from the finalize response (`toastTrainingCredit`).
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });

const DAY = zoneDay(-1);
const START = zoned(DAY, 19, 0).toISOString();
const END = zoned(DAY, 21, 0).toISOString();

let finalizedAt: string | null = null;
let override: Record<string, unknown> | null = null;

const event = () => ({
  id: 'evt-drill',
  organization_id: 'org-1',
  title: 'Thursday Drill: Ladder Throws',
  description: 'Single and two-firefighter ladder throws on the tower, then a short debrief.',
  event_type: 'training',
  location: 'Training Tower',
  start_datetime: START,
  end_datetime: END,
  created_by_id: 'e2e-user-id',
  created_by_name: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
  requires_rsvp: true,
  max_attendees: null,
  is_mandatory: false,
  is_cancelled: false,
  allowed_rsvp_statuses: ['going', 'not_going'],
  check_in_window_type: 'flexible',
  check_in_minutes_before: 30,
  check_in_minutes_after: 15,
  check_in_opens_at: zoned(DAY, 18, 30).toISOString(),
  check_in_closes_at: zoned(DAY, 21, 15).toISOString(),
  require_checkout: false,
  attendance_finalized_at: finalizedAt,
  attendance_finalized_by: finalizedAt ? 'e2e-user-id' : null,
  created_at: zoned(zoneDay(-20), 10, 0).toISOString(),
  updated_at: zoned(DAY, 21, 0).toISOString(),
});

const MEMBERS = [
  ['u-avery', 'Avery Collins'],
  ['u-priya', 'Priya Natarajan'],
  ['u-marco', 'Marco Reyes'],
  ['u-jordan', 'Jordan Lee'],
  ['u-sam', 'Sam Ortiz'],
  ['u-dana', 'Dana Whitfield'],
] as const;

// Mirrors the backend: a member who only checked in has no duration until
// Finalize computes one (scheduled start to scheduled end here), and an
// edited time is kept as an override whose duration the PATCH derives from
// the submitted check-in and check-out. A corrected check-out alone stores no
// minutes: it is credited from the credited check-in (override_span).
const overrideFor = (id: string) => {
  if (id !== 'u-priya' || !override) return {};
  const inAt = override['override_check_in_at'] as string | undefined;
  const outAt = override['override_check_out_at'] as string | undefined;
  const minutes = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 60000);
  return {
    override_check_in_at: inAt,
    override_check_out_at: outAt,
    override_duration_minutes: inAt && outAt ? minutes(inAt, outAt) : undefined,
    credited_duration_minutes: outAt ? minutes(inAt ?? START, outAt) : undefined,
  };
};

const rsvps = () =>
  MEMBERS.map(([id, name], i) => {
    return {
      id: `rsvp-${id}`,
      event_id: 'evt-drill',
      user_id: id,
      user_name: name,
      user_email: null,
      status: 'going',
      guest_count: 0,
      responded_at: zoned(zoneDay(-5), 12, i).toISOString(),
      updated_at: zoned(DAY, 19, i).toISOString(),
      checked_in: true,
      checked_in_at: zoned(DAY, 18, 50 + i).toISOString(),
      credited_check_in_at: START,
      attendance_duration_minutes: finalizedAt ? 120 : null,
      ...overrideFor(id),
      source_label: 'The Logbook',
    };
  });

async function mockDrill(page: Page) {
  await page.route('**/api/v1/events/evt-drill/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/v1/events/evt-drill', '');
    if (path === '/stats')
      return json(route, {
        event_id: 'evt-drill',
        total_rsvps: 7,
        going_count: 6,
        not_going_count: 1,
        maybe_count: 0,
        checked_in_count: 6,
        total_guests: 0,
      });
    if (path === '/rsvps') return json(route, rsvps());
    if (path === '/rsvps/u-priya/override' && req.method() === 'PATCH') {
      override = req.postDataJSON() as Record<string, unknown>;
      return json(route, rsvps()[1]);
    }
    if (path === '/finalize-attendance' && req.method() === 'POST') {
      finalizedAt = new Date().toISOString();
      return json(route, {
        event_id: 'evt-drill',
        updated_count: 6,
        training_credit: true,
        training_records_completed: 6,
        training_approval_pending: false,
        training_attendees_pending: 0,
        training_attendees_uncredited: 0,
        training_uncredited_names: [],
      });
    }
    return json(route, []);
  });
  await page.route(
    (url) => url.pathname === '/api/v1/events/evt-drill',
    (route) => json(route, event())
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8bd-finalize-drill', async ({ page }) => {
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
  await signIn(page, {
    permissions: [
      ...TEST_USER.permissions,
      'events.view',
      'events.manage',
      'training.view',
      'training.manage',
      'events.reopen_attendance',
    ],
  });
  await mockDrill(page);
  await page.goto('/events/evt-drill');
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const finalize = seen(page.getByRole('button', { name: 'Finalize Attendance' }));

  await recordShots(page, '8bd-finalize-drill', async (shot) => {
    await shot('hook', async () => {
      await finalize.waitFor();
      await page.waitForTimeout(800);
      await centre(page, finalize);
    });
    await shot('times', async () => {
      await tap(page, seen(page.getByRole('tab', { name: /^Attendance/ })));
      const actions = seen(page.getByRole('button', { name: 'Actions for Priya Natarajan' }));
      await actions.waitFor();
      await centre(page, actions);
      await page.waitForTimeout(700);
      await tap(page, actions);
      const editTimes = seen(page.getByRole('button', { name: 'Edit Times' }));
      await editTimes.waitFor();
      await page.waitForTimeout(700);
      await tap(page, editTimes);
      const dialog = page.getByRole('dialog', {
        name: 'Edit Attendance Times',
      });
      await dialog.waitFor();
      const out = dialog.locator('#override_check_out').locator('xpath=..');
      const hour = out.getByRole('combobox', { name: 'Check-out time hour' });
      // The box opens empty, and its period on AM.
      if ((await hour.inputValue()) !== '') throw new Error('the check-out box did not open empty');
      await choose(page, hour, '8');
      await page.waitForTimeout(300);
      await choose(page, out.getByRole('combobox', { name: 'Check-out time AM/PM' }), 'PM');
      await page.waitForTimeout(500);
      await tap(page, dialog.getByRole('button', { name: 'Save Times' }));
      await seen(page.getByText('Attendance times updated')).waitFor();
      if (!override) throw new Error('the corrected time was not sent');
      const sent = JSON.stringify(override);
      const want = JSON.stringify({ override_check_out_at: zoned(DAY, 20, 0).toISOString() });
      if (sent !== want) throw new Error(`the correction sent ${sent}, not ${want}`);
    });
    await shot('finalize', async () => {
      await centre(page, finalize);
      await tap(page, finalize);
      const confirm = page.getByRole('dialog', {
        name: 'Finalize attendance?',
      });
      await confirm.waitFor();
      await page.waitForTimeout(900);
      await tap(page, confirm.getByRole('button', { name: 'Finalize and close' }));
      await seen(page.getByText('Attendance finalized. 6 training records completed')).waitFor();
      if (!finalizedAt) throw new Error('finalize was not sent');
    });
    await shot('reopen', async () => {
      const reopen = seen(page.getByRole('button', { name: 'Reopen Attendance', exact: true }));
      await reopen.waitFor();
      await centre(page, reopen);
      await page.waitForTimeout(600);
    });
  });
});
