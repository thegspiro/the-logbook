import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, choose, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Fire Chief & Department Leadership, August 14 insert for Chapter 3 — who
 * receives an event's reminders, on a landscape tablet. Script 07's insert
 * asks for the same beats.
 *
 * Create Event, as a business meeting: Notifications reads Members who sign
 * up. Ticking Mandatory attendance moves it to All active members, as
 * useEventFormModel does while the audience has not been chosen by hand.
 * Choosing Members who sign up by hand then survives unticking and re-ticking
 * Mandatory. No reminders hides the schedule. Nothing is saved.
 *
 * Then Forms & Comms › Member Emails & Texts: "Require Event reminders for
 * every member" is switched on (the PUT is asserted to carry event_reminders).
 * The page's list is the backend's own EMAIL_POLICIES, dumped to
 * member-email-policy.json by the endpoint's serializer. Every name is
 * invented. The browser clock is fixed at 10 AM.
 */

const SCREEN = { width: 1180, height: 820 };
const MORNING = zoned(zoneDay(0), 10, 0);
const STAMP = zoned(zoneDay(-200), 10, 0).toISOString();

const PERMISSIONS = [
  'events.view',
  'events.create',
  'events.edit',
  'events.manage',
  'locations.view',
  'members.view',
  'users.view',
  'settings.manage',
  'organization.update_settings',
  'notifications.manage',
];

const POLICY = JSON.parse(readFileSync(join(__dirname, 'member-email-policy.json'), 'utf8')) as {
  emails: { key: string; department_required: boolean }[];
};

const location = (id: string, name: string, address: string) => ({
  id,
  organization_id: 'org-1',
  name,
  address,
  city: 'Oakville',
  state: 'NY',
  zip: '00000',
  is_active: true,
  created_at: STAMP,
  updated_at: STAMP,
});
const HALL = location('loc-hall', 'Station 1 Meeting Hall', '100 Example Street');

const SETTINGS = {
  enabled_event_types: ['business_meeting', 'public_education', 'training', 'social', 'other'],
  visible_event_types: ['business_meeting', 'public_education', 'training', 'other'],
  event_type_labels: {},
  custom_event_categories: [],
  visible_custom_categories: [],
  defaults: {
    event_type: 'business_meeting',
    check_in_window_type: 'flexible',
    check_in_minutes_before: 60,
    check_in_minutes_after: 15,
    require_checkout: false,
    requires_rsvp: false,
    allowed_rsvp_statuses: ['going', 'not_going'],
    allow_guests: false,
    attendee_visibility: 'managers',
    is_mandatory: false,
    send_reminders: true,
    reminder_target: 'going',
    reminder_schedule: [24],
    default_reminder_time: '09:00',
    default_duration_minutes: 120,
  },
  qr_code: { show_event_description: true, show_location_details: true, custom_instructions: '' },
  cancellation: { require_reason: false, notify_attendees: true },
  attendance_request_fallback_positions: {},
  mandatory_rsvp_window_days: 60,
};

const state = { policyPuts: [] as unknown[] };

async function mock(page: Page) {
  await page.route('**/api/v1/locations**', (route) => json(route, [HALL]));
  await page.route(
    (url) => url.pathname === '/api/v1/events' || url.pathname.startsWith('/api/v1/events/'),
    (route) => {
      const path = new URL(route.request().url()).pathname.replace(/^\/api\/v1\/events\/?/, '');
      if (path === '') return json(route, []);
      if (path === 'templates') return json(route, []);
      if (path === 'missed-mandatory') return json(route, []);
      if (path === 'settings') return json(route, SETTINGS);
      if (path === 'settings/position-options') return json(route, []);
      if (path === 'visible-event-types') {
        return json(route, {
          visible_event_types: SETTINGS.visible_event_types,
          custom_event_categories: [],
          visible_custom_categories: [],
          membership_types: [
            { value: 'active', label: 'Active' },
            { value: 'probationary', label: 'Probationary' },
          ],
        });
      }
      return route.fallback();
    }
  );
  await page.route('**/api/v1/email-templates/member-email-policy', (route) => {
    if (route.request().method() !== 'PUT') return json(route, POLICY);
    const sent = route.request().postDataJSON() as { required_kinds: string[] };
    state.policyPuts.push(sent);
    POLICY.emails = POLICY.emails.map((e) => ({ ...e, department_required: sent.required_kinds.includes(e.key) }));
    return json(route, POLICY);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 04-chief-09-reminders', async ({ page }) => {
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
  await page.clock.setFixedTime(MORNING);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto('/events/admin?tab=create');

  const main = page.getByRole('main');
  const target = main.locator('#reminder-target');
  const mandatory = main.locator('#is-mandatory');
  await target.waitFor({ state: 'attached', timeout: 15_000 });
  await expect(main.locator('#event-type')).toHaveValue('business_meeting');
  await settle(page);

  await recordShots(page, '04-chief-09-reminders', async (shot) => {
    await shot('where', async () => {
      await centre(page, target);
      await expect(target).toHaveValue('going');
      await expect(mandatory).not.toBeChecked();
    });
    await shot('signups', async () => {
      await expect(target.locator('option')).toHaveText(['Members who sign up', 'All active members', 'No reminders']);
      await page.waitForTimeout(600);
    });
    await shot('mandatory', async () => {
      await centre(page, mandatory);
      await tap(page, mandatory);
      await expect(mandatory).toBeChecked();
      await centre(page, target);
      await expect(target).toHaveValue('all');
    });
    await shot('all', async () => {
      await page.waitForTimeout(600);
    });
    await shot('choose', async () => {
      await choose(page, target, 'going');
      await centre(page, mandatory);
      await tap(page, mandatory);
      await expect(mandatory).not.toBeChecked();
      await tap(page, mandatory);
      await expect(mandatory).toBeChecked();
      await centre(page, target);
      await expect(target).toHaveValue('going');
    });
    await shot(
      'none',
      async () => {
        await expect(main.locator('#add-reminder')).toBeVisible();
        await choose(page, target, 'none');
        await expect(main.locator('#add-reminder')).toHaveCount(0);
      },
      async () => {
        await page.goto('/communications/member-emails');
        await main.getByRole('switch', { name: 'Require Event reminders for every member' }).waitFor();
        await settle(page);
      }
    );

    const card = main
      .locator('li.card-secondary')
      .filter({ has: page.getByRole('heading', { name: 'Event reminders' }) });
    const toggle = card.getByRole('switch', { name: 'Require Event reminders for every member' });
    await shot('email', async () => {
      await centre(page, card);
      await expect(card.getByText('On unless turned off', { exact: true })).toBeVisible();
    });
    await shot('require', async () => {
      await tap(page, toggle);
      await expect.poll(() => state.policyPuts).toEqual([{ required_kinds: ['event_reminders'] }]);
      await expect(card.getByText('Required by your department', { exact: true })).toBeVisible();
    });
  });
});
