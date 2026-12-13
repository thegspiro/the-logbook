import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, offCamera, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8BM — "Your Weekly Drill Stays at 7 PM".
 *
 * On a phone, in a Central-time department. A weekly drill series runs from
 * 24 February 2027 across the 14 March clock change; its occurrences are
 * stored an hour apart in UTC, so the list reads 7:00 PM on both sides. The
 * 17 March drill is edited to start at 7:30 and saved with This and all
 * future events; the update-future request is asserted to carry the new
 * start, and the later drills then read 7:30 PM, each on its own date.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const HOUR = 3600 * 1000;
const WEEK = 7 * 24 * HOUR;
const BASE = Date.UTC(2027, 1, 25, 1, 0); // Wed 24 Feb 2027, 7 PM CST
let shiftFrom = Number.POSITIVE_INFINITY;
const startOf = (n: number) => BASE + n * WEEK - (n >= 3 ? HOUR : 0) + (n >= shiftFrom ? HOUR / 2 : 0);

const ev = (n: number) => ({
  id: `evt-${n}`,
  organization_id: 'org-1',
  title: 'Wednesday Night Drill',
  event_type: 'training',
  start_datetime: new Date(startOf(n)).toISOString(),
  end_datetime: new Date(startOf(n) + 2 * HOUR).toISOString(),
  location: 'Station 1 Training Room',
  requires_rsvp: false,
  is_mandatory: false,
  allow_guests: false,
  ask_dietary_restrictions: false,
  send_reminders: false,
  reminder_target: 'none',
  reminder_schedule: [],
  is_recurring: n === 0,
  recurrence_pattern: 'weekly',
  recurrence_end_date: new Date(startOf(9)).toISOString(),
  ...(n === 0 ? {} : { recurrence_parent_id: 'evt-0' }),
  is_cancelled: false,
  created_at: '2026-12-01T12:00:00Z',
  updated_at: '2026-12-01T12:00:00Z',
});
const events = () => Array.from({ length: 10 }, (_, n) => ev(n));
let update: Record<string, unknown> | null = null;

async function mockSeries(page: Page) {
  await page.route('**/api/v1/events?**', (route) => json(route, events()));
  await page.route('**/api/v1/events/evt-*', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop() ?? '';
    return json(route, events().find((e) => e.id === id) ?? {});
  });
  await page.route('**/api/v1/events/evt-3/update-future', (route) => {
    update = route.request().postDataJSON() as Record<string, unknown>;
    shiftFrom = 3;
    return json(route, { updated_count: 7 });
  });
  await page.route('**/api/v1/training/sessions/by-event/*', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop() ?? '';
    return json(route, {
      id: `ts-${id}`,
      event_id: id,
      course_name: 'Wednesday Night Drill',
      training_type: 'skills_practice',
      credit_hours: 2,
      issues_certification: false,
      counts_toward_certification: true,
      auto_create_records: true,
      require_completion_confirmation: false,
      approval_deadline_days: 7,
      attendance_requirement_ids: [],
    });
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8bm-drill-time', async ({ page }) => {
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, { permissions: ['events.view', 'events.manage'] });
  await mockSeries(page);
  await page.goto('/events');
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const card = (date: string) => page.locator('article, li, .card').filter({ hasText: date }).last();
  const time = (date: string, t: string) => page.getByText(`${date} · ${t}`);

  await recordShots(page, '8bm-drill-time', async (shot) => {
    await shot('hook', async () => {
      await centre(page, seen(time('Wed, Mar 10', '7:00 – 9:00 PM')));
      await page.waitForTimeout(1200);
      await centre(page, seen(time('Wed, Mar 17', '7:00 – 9:00 PM')));
      await page.waitForTimeout(1000);
    });
    await shot('edit', async () => {
      const edit = seen(
        card('Wed, Mar 17')
          .getByRole('button', { name: /Edit/ })
          .or(card('Wed, Mar 17').getByRole('link', { name: /Edit/ }))
      );
      await tap(page, edit);
      await page.waitForURL('**/events/evt-3/edit');
      await settle(page);
      const minute = seen(page.getByRole('combobox', { name: /^Start.* minute$/ }));
      await centre(page, minute);
      await page.waitForTimeout(500);
      await minute.selectOption('30');
      await page.waitForTimeout(400);
      await tap(page, seen(page.getByRole('button', { name: '2 hours' })));
      await page.waitForTimeout(800);
    });
    await shot('scope', async () => {
      for (let i = 0; i < 3; i++) {
        await tap(page, seen(page.getByRole('button', { name: /^Next/ })));
        await page.waitForTimeout(500);
      }
      const future = seen(page.getByRole('radio', { name: /This and all future events/ }));
      await centre(page, future);
      await tap(page, future);
      await page.waitForTimeout(700);
      await tap(page, seen(page.getByRole('button', { name: 'Save Changes' })));
      await seen(page.getByText('Updated 7 event(s) in the series')).waitFor();
      if (update?.start_datetime !== '2027-03-18T00:30:00.000Z' && update?.start_datetime !== '2027-03-18T00:30:00Z')
        throw new Error(`update-future sent ${JSON.stringify(update)}`);
    });
    await shot('after', async () => {
      await offCamera(async () => {
        await page.goto('/events');
        await settle(page);
      });
      await centre(page, seen(time('Wed, Mar 17', '7:30 – 9:30 PM')));
      await page.waitForTimeout(1200);
      await centre(page, seen(time('Wed, Mar 24', '7:30 – 9:30 PM')));
      await page.waitForTimeout(800);
    });
    await shot('catch', async () => {
      await page.waitForTimeout(1500);
    });
  });
});
