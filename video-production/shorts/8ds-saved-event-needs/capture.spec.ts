import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
  ZONE,
  centre,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8DS — "Type Your Event Needs Once", on a phone, as a member who
 * cannot manage events.
 *
 * My Account › Event Needs (EventNeedsSettings) starts empty. The member
 * reads the note headed "Shared with the people running an event", types a
 * dietary restriction and an accessibility need, and taps Save, which is
 * asserted to PUT /users/me/event-needs with both values. The Annual Awards
 * Dinner asks about food (ask_dietary_restrictions) and accepts Going, Maybe
 * and Not Going. RSVP Now opens EventRSVPModal, whose boxes useRSVPForm's
 * loadSavedNeeds fills from GET /users/me/event-needs. Not Going hides both
 * boxes; Maybe brings them back with the text kept. The accessibility box is
 * changed, and Submit RSVP is asserted to POST /events/{id}/rsvp with the
 * status, the dietary answer that was loaded and the changed accessibility
 * need. The mock then does what EventService._remember_event_needs does in
 * the RSVP's transaction: the profile takes what the RSVP sent, so Event
 * Needs reads the new text.
 *
 * Nothing on camera says how either copy is stored. Every GET the signIn
 * fixtures' catch-all answers with `{}` is recorded and fails the capture.
 * Every name and need is invented.
 */

const ME = TEST_USER.id;
const PERMISSIONS = ['events.view'];

const TODAY = zoneDay(0);
const NOW = zoned(TODAY, 10, 20);
const iso = (d: Date) => d.toISOString();
const STAMP = '2026-11-01T12:00:00Z';

const DINNER_DAY = zoneDay(9);
const START = zoned(DINNER_DAY, 18, 30);
const END = zoned(DINNER_DAY, 21, 30);
const EVENT_ID = 'evt-awards-dinner';

const DIETARY = 'Vegetarian';
const ACCESSIBILITY = 'Needs a seat near the exit';
const ADDED = ', no stairs';
const CHANGED = `${ACCESSIBILITY}${ADDED}`;

const state = {
  needs: { dietary_restrictions: null as string | null, accessibility_needs: null as string | null },
  rsvp: null as null | { status: string; notes: string | null },
  needsBodies: [] as unknown[],
  rsvpBodies: [] as unknown[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

function dinner() {
  const answered = state.rsvp !== null;
  return {
    id: EVENT_ID,
    organization_id: 'org-1',
    title: 'Annual Awards Dinner',
    description: 'Service awards, the year in review and dinner. Families welcome.',
    event_type: 'social',
    start_datetime: iso(START),
    end_datetime: iso(END),
    location_id: null,
    location: 'Station 1 Banquet Hall',
    location_name: 'Station 1 Banquet Hall',
    requires_rsvp: true,
    rsvp_deadline: null,
    allowed_rsvp_statuses: ['going', 'maybe', 'not_going'],
    is_mandatory: false,
    counts_toward_attendance: false,
    allow_guests: false,
    ask_dietary_restrictions: true,
    check_in_window_type: 'flexible',
    check_in_minutes_before: 30,
    check_in_minutes_after: 15,
    check_in_opens_at: iso(new Date(START.getTime() - 30 * 60_000)),
    check_in_closes_at: iso(END),
    require_checkout: false,
    allow_guest_check_in: false,
    guest_check_in_creates_prospect: false,
    custom_fields: {},
    attachments: [],
    is_recurring: false,
    is_draft: false,
    is_cancelled: false,
    going_count: 34,
    occupied_seats: 34,
    rsvp_count: answered ? 41 : 40,
    maybe_count: answered ? 4 : 3,
    not_going_count: 3,
    waitlist_count: 0,
    max_attendees: null,
    user_rsvp_status: state.rsvp?.status ?? null,
    user_rsvp: state.rsvp ? { status: state.rsvp.status, guest_count: 0, notes: state.rsvp.notes } : null,
    user_waitlist_position: null,
    user_waitlist_exceeds_capacity: false,
    user_attended: false,
    attendance_finalized_at: null,
    attendance_finalized_by_name: null,
    organizer_name: 'Lt. Robin Hale',
    created_by_name: 'Lt. Robin Hale',
    can_view_attendees: false,
    can_manage_organizers: false,
    can_review_attendance_requests: false,
    can_edit_event: false,
    can_reopen_attendance: false,
    can_correct_attendance_times: false,
    can_staff_event: false,
    can_record_crr: false,
    can_record_guest_headcount: false,
    created_at: STAMP,
    updated_at: STAMP,
  };
}

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/auth/me', (route) => json(route, { ...TEST_USER, permissions: PERMISSIONS }));
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'training'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  // My Account loads the member's record and email choices whatever tab it opens on.
  await page.route('**/api/v1/users/*/with-roles**', (route) =>
    json(route, {
      ...TEST_USER,
      organization_id: 'org-1',
      full_name: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
      membership_number: '100',
      status: 'active',
      mobile: '555-0142',
      emergency_contacts: [],
      roles: [],
    })
  );
  await page.route('**/api/v1/users/me/email-choices**', (route) =>
    json(route, { email_notifications: true, choices: [], always_sent: [] })
  );
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/events/missed-mandatory**', (route) => json(route, []));
  await page.route('**/api/v1/users/me/event-needs', async (route) => {
    const req = route.request();
    if (req.method() === 'GET') return json(route, state.needs);
    if (req.method() === 'PUT') {
      const body = req.postDataJSON() as typeof state.needs;
      state.needsBodies.push(body);
      state.needs = { dietary_restrictions: body.dietary_restrictions, accessibility_needs: body.accessibility_needs };
      return json(route, state.needs);
    }
    return route.fallback();
  });
  await page.route(
    (url) => url.pathname === '/api/v1/events' || url.pathname.startsWith('/api/v1/events/'),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const method = req.method();
      if (url.pathname === '/api/v1/events') return json(route, []);
      const [id = '', ...rest] = url.pathname.replace(/^\/api\/v1\/events\//, '').split('/');
      if (id !== EVENT_ID) return route.fallback();
      const sub = rest.join('/');
      if (sub === '' && method === 'GET') return json(route, dinner());
      if (sub === 'rsvp' && method === 'POST') {
        const body = req.postDataJSON() as {
          status: string;
          notes: string | null;
          dietary_restrictions?: string | null;
          accessibility_needs?: string | null;
        };
        state.rsvpBodies.push(body);
        state.rsvp = { status: body.status, notes: body.notes };
        // EventService._remember_event_needs: a sent field becomes the saved value.
        if ('dietary_restrictions' in body) state.needs.dietary_restrictions = body.dietary_restrictions ?? null;
        if ('accessibility_needs' in body) state.needs.accessibility_needs = body.accessibility_needs ?? null;
        return json(route, {
          id: 'rsvp-8ds',
          event_id: EVENT_ID,
          user_id: ME,
          status: body.status,
          guest_count: 0,
          notes: body.notes,
          responded_at: iso(NOW),
          updated_at: iso(NOW),
          checked_in: false,
        });
      }
      if (sub === 'attendance-petitions/mine') {
        return json(route, { petition: null, can_request: false, unavailable_reason: null, can_withdraw: false });
      }
      return route.fallback();
    }
  );
}

/** Move within the app without a reload, as a tap on a link would. */
async function go(page: Page, to: string) {
  await page.evaluate((path) => {
    window.history.pushState({}, '', path);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, to);
  await settle(page);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ds-saved-event-needs', async ({ page }) => {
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
  page.on('request', (r) => {
    if (r.url().includes('/api/v1/') && r.method() !== 'GET') {
      state.writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
    }
  });
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await page.clock.setFixedTime(NOW);
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto('/account?tab=events');
  await settle(page);

  const main = page.getByRole('main');
  const heading = main.getByRole('heading', { name: 'Event Needs', level: 2 });
  const note = main.getByRole('note').filter({ hasText: 'Shared with the people running an event' });
  const savedDietary = main.getByLabel('Dietary restrictions');
  const savedAccessibility = main.getByLabel('Accessibility needs');
  const dialog = page.getByRole('dialog', { name: 'RSVP for Annual Awards Dinner' });
  const rsvpDietary = dialog.getByLabel('Dietary Restrictions (optional)');
  const rsvpAccessibility = dialog.getByLabel('Accessibility Needs (optional)');

  await recordShots(page, '8ds-saved-event-needs', async (shot) => {
    await shot('hook', async () => {
      await expect(heading).toBeVisible();
      await expect(savedDietary).toHaveValue('');
      await expect(savedAccessibility).toHaveValue('');
      await centre(page, heading);
      await page.waitForTimeout(1200);
    });

    await shot('note', async () => {
      await expect(note).toContainText('Both boxes are optional');
      await centre(page, note);
      await page.waitForTimeout(1500);
    });

    await shot(
      'save',
      async () => {
        await centre(page, savedDietary);
        await tap(page, savedDietary);
        await savedDietary.pressSequentially(DIETARY, { delay: 22 });
        await tap(page, savedAccessibility);
        await savedAccessibility.pressSequentially(ACCESSIBILITY, { delay: 20 });
        await tap(page, main.getByRole('button', { name: 'Save', exact: true }));
        await expect.poll(() => state.needsBodies.length).toBe(1);
        expect(state.needsBodies).toEqual([{ dietary_restrictions: DIETARY, accessibility_needs: ACCESSIBILITY }]);
        await expect(page.getByText('Saved', { exact: true })).toBeVisible();
      },
      async () => {
        await go(page, `/events/${EVENT_ID}`);
      }
    );

    await shot('rsvp', async () => {
      await expect(main.getByRole('heading', { name: 'Annual Awards Dinner' }).first()).toBeVisible();
      await page.waitForTimeout(600);
      await tap(page, main.getByRole('button', { name: 'RSVP Now' }));
      await expect(dialog).toBeVisible();
      await expect(rsvpDietary).toHaveValue(DIETARY);
      await expect(rsvpAccessibility).toHaveValue(ACCESSIBILITY);
      await centre(page, rsvpAccessibility);
      await page.waitForTimeout(1200);
    });

    await shot('change', async () => {
      await tap(page, dialog.getByRole('radio', { name: 'Not Going' }));
      await expect(rsvpDietary).toBeHidden();
      await expect(rsvpAccessibility).toBeHidden();
      await page.waitForTimeout(1300);
      await tap(page, dialog.getByRole('radio', { name: 'Maybe' }));
      await expect(rsvpDietary).toHaveValue(DIETARY);
      await expect(rsvpAccessibility).toHaveValue(ACCESSIBILITY);
      await tap(page, rsvpAccessibility);
      await rsvpAccessibility.press('End');
      await rsvpAccessibility.pressSequentially(ADDED, { delay: 25 });
      await expect(rsvpAccessibility).toHaveValue(CHANGED);
    });

    await shot(
      'submit',
      async () => {
        await tap(page, dialog.getByRole('button', { name: 'Submit RSVP' }));
        await expect.poll(() => state.rsvpBodies.length).toBe(1);
        expect(state.rsvpBodies).toEqual([
          {
            status: 'maybe',
            guest_count: 0,
            notes: null,
            dietary_restrictions: DIETARY,
            accessibility_needs: CHANGED,
          },
        ]);
        await expect(dialog).toBeHidden();
        await expect(main.getByRole('heading', { name: 'Your RSVP' })).toBeVisible();
      },
      async () => {
        await go(page, '/account?tab=events');
      }
    );

    await shot('profile', async () => {
      await expect(savedDietary).toHaveValue(DIETARY);
      await expect(savedAccessibility).toHaveValue(CHANGED);
      await centre(page, savedAccessibility);
      await page.waitForTimeout(1500);
    });
  });

  expect(state.writes).toEqual(['PUT /api/v1/users/me/event-needs', `POST /api/v1/events/${EVENT_ID}/rsvp`]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
