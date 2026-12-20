import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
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
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8DV — "Write Up How an Outreach Event Went", on a phone, as the
 * officer who ran yesterday's preschool station tour.
 *
 * The event is Public Education, has started and is not cancelled, so the
 * detail carries can_record_guest_headcount (events.manage, an outreach event
 * that has started), the rule that draws both the Guest headcount line and
 * the How it went line under it on the Staffing & outreach tab
 * (EventDetailPage). Nothing is recorded yet, so How it went is folded to
 * "Not written up" with Write it up (FoldedCard). The open card
 * (EventOutreachCloseoutCard) lists the department's vehicles from
 * GET /scheduling/apparatus-options. The officer types the outcome, ticks two
 * units, adds two materials with Add an item and chooses "Photos taken,
 * without consent — do not publish". The capture asserts that Save close-out
 * sends exactly one PUT /events/{id}/outreach-closeout carrying every field,
 * as the card sends it; the mock answers as the backend does and the header
 * then shows the amber Do not publish photos badge (NoPhotoConsentBadge).
 *
 * Every GET the signIn fixtures' catch-all answers with `{}` is recorded and
 * fails the capture. Every name and place is invented.
 */

const ME_NAMED = { first_name: 'Dana', last_name: 'Smith' };
const PERMISSIONS = ['events.view', 'events.manage'];

const TODAY = zoneDay(0);
const NOW = zoned(TODAY, 9, 15);
const iso = (d: Date) => d.toISOString();
const STAMP = '2026-11-01T12:00:00Z';

const TOUR = 'evt-preschool-tour';
const START = zoned(zoneDay(-1), 9, 30);
const END = zoned(zoneDay(-1), 11, 0);

const APPARATUS = [
  { id: 'app-engine-1', unit_number: 'Engine 1', name: 'Pumper', apparatus_type: 'engine', source: 'apparatus' },
  { id: 'app-ladder-2', unit_number: 'Ladder 2', name: 'Aerial', apparatus_type: 'ladder', source: 'apparatus' },
  { id: 'app-medic-3', unit_number: 'Medic 3', name: 'Ambulance', apparatus_type: 'ambulance', source: 'apparatus' },
];

const NOTE = 'Twenty-two kids, four teachers. They asked us back in the spring.';
const MATERIALS = [
  { item: 'Smoke alarms', quantity: 40 },
  { item: 'Coloring books', quantity: 60 },
];

const closeout = {
  outreach_outcome_note: null as string | null,
  outreach_apparatus_ids: null as string[] | null,
  outreach_materials: null as { item: string; quantity: number }[] | null,
  outreach_photos: null as string | null,
};

const state = {
  saves: [] as unknown[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

function detail() {
  return {
    id: TOUR,
    organization_id: 'org-1',
    title: 'Maple Street Preschool Station Tour',
    description: 'A station tour, a look at the engine and a stop-drop-and-roll lesson for the pre-K class.',
    event_type: 'public_education',
    start_datetime: iso(START),
    end_datetime: iso(END),
    location_name: 'Station 1 Apparatus Bay',
    location: 'Station 1 Apparatus Bay',
    requires_rsvp: false,
    is_mandatory: false,
    counts_toward_attendance: false,
    is_draft: false,
    is_cancelled: false,
    is_recurring: false,
    going_count: 0,
    occupied_seats: 0,
    waitlist_count: 0,
    max_attendees: null,
    allowed_rsvp_statuses: ['going', 'not_going'],
    user_rsvp_status: null,
    rsvp_deadline: null,
    check_in_opens_at: iso(new Date(START.getTime() - 60 * 60_000)),
    check_in_closes_at: iso(END),
    user_attended: false,
    credited_hours: null,
    volunteer_seats_open: null,
    allow_guests: false,
    user_rsvp: null,
    user_waitlist_position: null,
    user_waitlist_exceeds_capacity: false,
    can_view_attendees: true,
    can_manage_organizers: false,
    can_review_attendance_requests: false,
    can_edit_event: false,
    can_reopen_attendance: false,
    can_correct_attendance_times: false,
    can_staff_event: false,
    can_record_crr: false,
    can_record_guest_headcount: true,
    guest_headcount: null,
    ...closeout,
    volunteer_signup: null,
    custom_fields: [],
    attachments: [],
    allow_guest_check_in: false,
    guest_check_in_creates_prospect: false,
    organizer_name: 'Capt. Dana Smith',
    created_by_name: 'Capt. Dana Smith',
    created_at: STAMP,
    updated_at: STAMP,
  };
}

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/auth/me', (route) =>
    json(route, { ...TEST_USER, ...ME_NAMED, permissions: PERMISSIONS })
  );
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'scheduling', 'training'], module_settings: {} })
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
  await page.route('**/api/v1/events/missed-mandatory**', (route) => json(route, []));
  await page.route('**/api/v1/training/sessions/by-event/**', (route) => json(route, { detail: 'No session' }, 404));
  await page.route('**/api/v1/nfc-activity/event-taps**', (route) => json(route, { items: [], total: 0 }));
  await page.route('**/api/v1/scheduling/apparatus-options', (route) =>
    json(route, { options: APPARATUS, source: 'apparatus' })
  );
  await page.route(
    (url) => url.pathname.startsWith(`/api/v1/events/${TOUR}`),
    async (route) => {
      const req = route.request();
      const method = req.method();
      const sub = new URL(req.url()).pathname.slice(`/api/v1/events/${TOUR}`.length).replace(/^\//, '');
      if (sub === '' && method === 'GET') return json(route, detail());
      if (sub === 'outreach-closeout' && method === 'PUT') {
        const body = req.postDataJSON() as {
          outcome_note: string | null;
          apparatus_ids: string[];
          materials: { item: string; quantity: number }[];
          photos: string | null;
        };
        state.saves.push(body);
        // As the service settles it: an empty list is stored as null.
        closeout.outreach_outcome_note = body.outcome_note;
        closeout.outreach_apparatus_ids = body.apparatus_ids.length ? body.apparatus_ids : null;
        closeout.outreach_materials = body.materials.length ? body.materials : null;
        closeout.outreach_photos = body.photos;
        return json(route, detail());
      }
      if (sub === 'stats') {
        return json(route, {
          event_id: TOUR,
          total_rsvps: 0,
          going_count: 0,
          not_going_count: 0,
          maybe_count: 0,
          checked_in_count: 0,
          total_guests: 0,
        });
      }
      // Nobody RSVPed or signed in: the class came as guests of the station.
      if (sub === 'rsvps' || sub === 'rsvp-history' || sub === 'external-attendees') return json(route, []);
      if (sub === 'attendance-petitions/mine') {
        return json(route, { petition: null, can_request: false, unavailable_reason: null, can_withdraw: false });
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8dv-outreach-close-out', async ({ page }) => {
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
  await page.goto(`/events/${TOUR}`);
  await settle(page);

  const main = page.getByRole('main');
  const staffingTab = main.getByRole('tab', { name: 'Staffing & outreach' });
  const folded = main.getByRole('region', { name: 'How it went' });
  const card = main.locator('section[aria-labelledby="event-closeout-heading"]');
  const header = main.getByRole('heading', { name: 'Maple Street Preschool Station Tour', level: 1 });

  await recordShots(page, '8dv-outreach-close-out', async (shot) => {
    await shot('hook', async () => {
      await expect(header).toBeVisible();
      await page.waitForTimeout(1500);
      await tap(page, staffingTab);
      await expect(staffingTab).toHaveAttribute('aria-selected', 'true');
      await settle(page);
    });

    await shot('line', async () => {
      const headcount = main.getByRole('region', { name: 'Guest headcount' });
      await expect(headcount).toContainText('Not recorded');
      await expect(folded).toContainText('How it went · Not written up');
      // The How it went line sits directly under Guest headcount.
      const [h, f] = await Promise.all([headcount.boundingBox(), folded.boundingBox()]);
      expect(f && h && f.y > h.y).toBe(true);
      await centre(page, folded);
      await page.waitForTimeout(1200);
      await tap(page, folded.getByRole('button', { name: 'Write it up' }));
      await card.waitFor();
    });

    await shot('outcome', async () => {
      const note = card.getByLabel('Outcome and follow-ups');
      await centre(page, note);
      await tap(page, note);
      await note.pressSequentially(NOTE, { delay: 28 });
    });

    await shot('apparatus', async () => {
      const group = card.getByRole('group', { name: 'Apparatus that attended' });
      await centre(page, group);
      await expect(group.getByRole('checkbox')).toHaveCount(3);
      for (const label of ['Engine 1 — Pumper', 'Medic 3 — Ambulance']) {
        const box = group.getByRole('checkbox', { name: label });
        await tap(page, box);
        await expect(box).toBeChecked();
        await page.waitForTimeout(400);
      }
    });

    await shot('materials', async () => {
      const add = card.getByRole('button', { name: 'Add an item' });
      for (const [index, m] of MATERIALS.entries()) {
        await centre(page, add);
        await tap(page, add);
        const item = card.getByRole('textbox', { name: `Material ${index + 1}` });
        const count = card.getByRole('spinbutton', { name: `How many of material ${index + 1}` });
        await tap(page, item);
        await item.pressSequentially(m.item, { delay: 35 });
        await tap(page, count);
        await count.fill('');
        await count.pressSequentially(String(m.quantity), { delay: 90 });
        await expect(count).toHaveValue(String(m.quantity));
      }
    });

    await shot('photos', async () => {
      const photos = card.getByLabel('Photos');
      await centre(page, photos);
      await page.waitForTimeout(600);
      await choose(page, photos, 'not_consented');
      await expect(photos.locator('option:checked')).toHaveText('Photos taken, without consent — do not publish');
      await page.waitForTimeout(800);
    });

    await shot('save', async () => {
      const save = card.getByRole('button', { name: 'Save close-out' });
      await tap(page, save);
      await expect.poll(() => state.saves.length).toBe(1);
      expect(state.saves[0]).toEqual({
        outcome_note: NOTE,
        apparatus_ids: ['app-engine-1', 'app-medic-3'],
        materials: MATERIALS,
        photos: 'not_consented',
      });
      await expect(page.getByText('Close-out saved.')).toBeVisible();
      // Saved, the card stays open with what was written.
      await expect(card.getByLabel('Outcome and follow-ups')).toHaveValue(NOTE);
      const badge = main.getByText('Do not publish photos', { exact: true });
      await expect(badge).toHaveCount(1);
      await centre(page, header);
      await expect(badge).toBeInViewport();
      await page.waitForTimeout(1500);
    });
  });

  expect(state.writes).toEqual([`PUT /api/v1/events/${TOUR}/outreach-closeout`]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
