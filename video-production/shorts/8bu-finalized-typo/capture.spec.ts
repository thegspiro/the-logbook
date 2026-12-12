import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8BU — "Fix a Typo on a Finalized Event".
 *
 * On a phone, as an events manager: last week's business meeting, whose
 * attendance is finalized, is titled "Montly Business Meeting". Edit opens
 * the form with the finalized notice, and the type, category, times and
 * check-in rules disabled (`EventForm`'s `attendanceLocked`). The title is
 * corrected and Save changes sends a PUT without the locked fields, as
 * `withoutAttendanceLockedFields` strips them; the capture asserts that.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const DAY = zoneDay(-6);
const EVENT = {
  id: 'evt-meeting',
  organization_id: 'org-1',
  title: 'Montly Business Meeting',
  description: 'Officer reports, the apparatus committee update and the budget vote.',
  event_type: 'business_meeting',
  location: 'Training Room',
  start_datetime: zoned(DAY, 19, 0).toISOString(),
  end_datetime: zoned(DAY, 21, 0).toISOString(),
  created_by_id: 'e2e-user-id',
  requires_rsvp: true,
  max_attendees: null,
  is_mandatory: true,
  is_cancelled: false,
  allowed_rsvp_statuses: ['going', 'not_going'],
  check_in_window_type: 'flexible',
  check_in_minutes_before: 30,
  check_in_minutes_after: 15,
  require_checkout: false,
  attendance_finalized_at: zoned(DAY, 21, 20).toISOString(),
  attendance_finalized_by: 'e2e-user-id',
  created_at: zoned(zoneDay(-30), 10, 0).toISOString(),
  updated_at: zoned(DAY, 21, 20).toISOString(),
};

let saved: Record<string, unknown> | null = null;

async function mockEvent(page: Page) {
  await page.route('**/api/v1/events/evt-meeting/stats', (route) =>
    json(route, {
      event_id: EVENT.id,
      total_rsvps: 18,
      going_count: 16,
      not_going_count: 2,
      maybe_count: 0,
      checked_in_count: 15,
      total_guests: 0,
    })
  );
  await page.route('**/api/v1/events/evt-meeting', (route) => {
    if (route.request().method() === 'PUT' || route.request().method() === 'PATCH') {
      saved = route.request().postDataJSON() as Record<string, unknown>;
      Object.assign(EVENT, saved);
      return json(route, EVENT);
    }
    return json(route, EVENT);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE });

test('capture 8bu-finalized-typo', async ({ page }) => {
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
  await signIn(page, { permissions: ['events.view', 'events.manage'] });
  await mockEvent(page);
  await page.goto('/events/evt-meeting');
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const notice = page.getByText(/attendance for this event is finalized/i);
  const title = page.getByLabel(/^Title/);

  await recordShots(page, '8bu-finalized-typo', async (shot) => {
    await shot('hook', async () => {
      await seen(page.getByRole('heading', { name: 'Montly Business Meeting' })).waitFor();
      await page.waitForTimeout(1200);
      const edit = seen(page.getByRole('button', { name: /^Edit/ }).or(page.getByRole('link', { name: /^Edit/ })));
      await tap(page, edit);
      await notice.waitFor();
      await page.waitForTimeout(500);
    });
    await shot('locked', async () => {
      await centre(page, notice);
      await page.waitForTimeout(800);
      const type = page.getByLabel(/event type/i);
      await centre(page, type);
      if (!(await type.isDisabled())) throw new Error('event type should be locked');
      await page.waitForTimeout(600);
      await centre(page, page.getByLabel(/start date & time/i));
      await page.waitForTimeout(600);
      await centre(page, page.getByLabel(/check-in window/i));
    });
    await shot('fix', async () => {
      await centre(page, title);
      await tap(page, title);
      await title.press('End');
      await title.fill('');
      await title.pressSequentially('Monthly Business Meeting', { delay: 45 });
    });
    await shot('reopen', async () => {
      const save = page.getByRole('button', { name: /save changes/i });
      await centre(page, save);
      await tap(page, save);
      await page.getByText('Event updated').waitFor();
      if (!saved || saved.title !== 'Monthly Business Meeting' || 'start_datetime' in saved || 'event_type' in saved) {
        throw new Error(`unexpected save payload ${JSON.stringify(saved)}`);
      }
      await seen(page.getByRole('heading', { name: 'Monthly Business Meeting' })).waitFor();
      await page.waitForTimeout(600);
    });
  });
});
