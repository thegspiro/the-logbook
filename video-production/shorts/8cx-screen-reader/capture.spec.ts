import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  bottomMost,
  centre,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';

/**
 * Short 8CX — "Using the App With a Screen Reader", on a phone.
 *
 * A video cannot play what a screen reader says, so two overlays, drawn by
 * the capture and not by the app, show it instead:
 *
 * - "Announced" prints the text of the app's own route announcer, the polite
 *   live region RouteAnnouncer fills (data-testid="route-announcer"). The
 *   overlay copies that element's text as it changes; it never writes its
 *   own. The capture clears the row before an action, so a row left at "—"
 *   means the region did not change.
 * - "Focus" outlines document.activeElement and names it from its role and
 *   text (a link, a tab and whether it is selected, the main region). That
 *   wording is the overlay's, in the manner of a screen reader, not one
 *   reader's exact speech.
 *
 * The keyboard's Tab and Enter stand in for a reader's swipe and double tap:
 * both move the same focus point.
 *
 * Shots: the bottom bar's Events button announces "Events" and keeps the
 * focus, since it stays on screen; the event page's own record is held until
 * the spinner and its "Event" placeholder title have been on screen, and the
 * announcer stays empty until the meeting's title is there; the meeting's row
 * went with the list, so the focus lands on the main region; the Attendance
 * tab is selected and nothing is announced; after a fresh load the first Tab
 * reveals Skip to main content and Enter puts the focus on the page.
 *
 * Not filmed: the handbook's phone-menu example. A link in the More drawer
 * does not leave the focus on the page: the drawer's focus trap
 * (useFocusTrap) hands it back to the More button that opened it, so
 * RouteAnnouncer, which only rescues a focus that fell to <body>, leaves it
 * there. The event row is the example that does what the handbook says.
 *
 * Nothing in this short writes; the capture asserts that no request but a GET
 * was sent, and that no GET reached the fixtures' catch-all.
 */

const EVENT_ID = 'evt-business-meeting';
const TITLE = 'Monthly Business Meeting';
const DAY = zoneDay(9);
const START = zoned(DAY, 19, 0).toISOString();
const END = zoned(DAY, 21, 0).toISOString();
const STAMP = zoned(zoneDay(-20), 9, 0).toISOString();

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const listItem = () => ({
  id: EVENT_ID,
  title: TITLE,
  description: 'Officer reports, the apparatus committee and the spring fundraiser.',
  event_type: 'business_meeting',
  start_datetime: START,
  end_datetime: END,
  location_name: 'Station 1 Meeting Room',
  requires_rsvp: true,
  is_mandatory: false,
  is_cancelled: false,
  is_draft: false,
  rsvp_count: 3,
  going_count: 2,
  max_attendees: null,
  occupied_seats: 2,
  waitlist_count: 0,
  allowed_rsvp_statuses: ['going', 'not_going', 'maybe'],
  rsvp_deadline: null,
  user_rsvp_status: null,
});

const detail = () => ({
  ...listItem(),
  organization_id: 'org-1',
  location: 'Station 1 Meeting Room',
  allow_guests: false,
  send_reminders: true,
  reminder_target: 'going',
  reminder_schedule: [24],
  not_going_count: 1,
  maybe_count: 0,
  custom_fields: {},
  attachments: [],
  is_recurring: false,
  user_attended: false,
  attendance_finalized_at: null,
  attendance_finalized_by_name: null,
  organizer_name: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
  created_by_name: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
  attendance_access: 'events_manager',
  can_edit_event: true,
  can_view_attendees: true,
  can_staff_event: false,
  can_record_crr: false,
  can_record_guest_headcount: false,
  created_at: STAMP,
  updated_at: STAMP,
});

const RSVPS = [
  ['rsvp-1', 'user-11', 'Jordan Avery', 'going'],
  ['rsvp-2', 'user-12', 'Priya Natarajan', 'going'],
  ['rsvp-3', 'user-13', 'Sam Whitfield', 'not_going'],
].map(([id, user_id, user_name, status]) => ({
  id,
  event_id: EVENT_ID,
  user_id,
  user_name,
  status,
  guest_count: 0,
  responded_at: STAMP,
  updated_at: STAMP,
  checked_in: false,
}));

let release = () => undefined as void;
const state = {
  /** The meeting's own record is held until the loading shot has shown the spinner. */
  gate: new Promise<void>((done) => {
    release = done;
  }),
  writes: [] as string[],
  unmocked: new Set<string>(),
};

async function mock(page: Page) {
  // Registered after signIn's fixtures, so these answer first for their URLs.
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  // What the dashboard and the navigation ask for, answered for a member who
  // supervises no crew, holds no budget and has nothing outstanding.
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, {
      configured: true,
      enabled_modules: ['training', 'scheduling', 'events', 'documents'],
      module_settings: {},
    })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/integrations/weather/active-alerts', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/scheduling/eligibility/positions**', (route) =>
    json(route, { positions: ['firefighter'], is_excluded: false })
  );
  await page.route('**/api/v1/medical-screening/compliance/me**', (route) =>
    json(route, { total_requirements: 0, non_compliant_count: 0, days_until_next_expiration: null })
  );
  await page.route('**/api/v1/inventory/users/*/inventory**', (route) =>
    json(route, { permanent_assignments: [], issued_items: [], active_checkouts: [] })
  );
  await page.route('**/api/v1/notifications/my/unread-by-category**', (route) => json(route, { categories: {} }));
  await page.route('**/api/v1/apparatus-events/events/**', (route) => json(route, { detail: 'Not found' }, 404));
  await page.route('**/api/v1/meetings/waiver-requests/**', (route) => json(route, { detail: 'Not found' }, 404));
  await page.route('**/api/v1/nfc-activity/event-taps**', (route) => json(route, { items: [], total: 0 }));
  await page.route('**/api/v1/training/sessions/by-event/**', (route) => json(route, { detail: 'Not found' }, 404));
  await page.route(
    (url) => url.pathname === '/api/v1/events' || url.pathname.startsWith(`/api/v1/events/${EVENT_ID}`),
    async (route) => {
      const req = route.request();
      if (req.method() !== 'GET') return route.fallback();
      const path = new URL(req.url()).pathname.replace(/^\/api\/v1\/events\/?/, '');
      if (path === '') return json(route, [listItem()]);
      const sub = path.slice(EVENT_ID.length).replace(/^\//, '');
      if (sub === '') {
        await state.gate;
        return json(route, detail());
      }
      if (sub === 'stats') {
        return json(route, {
          event_id: EVENT_ID,
          total_rsvps: 3,
          going_count: 2,
          not_going_count: 1,
          maybe_count: 0,
          checked_in_count: 0,
          total_guests: 0,
        });
      }
      if (sub === 'rsvps') return json(route, RSVPS);
      if (
        [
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

/**
 * The two overlays, installed on every document so the fresh load in the last
 * shot carries them too. Drawn above the app and ignored by the pointer.
 */
function overlays() {
  const install = () => {
    if (document.getElementById('video-sr')) return;
    const font = 'font-family:Inter,"DejaVu Sans",system-ui,sans-serif';
    const ring = document.createElement('div');
    ring.id = 'video-sr-ring';
    ring.style.cssText =
      'position:fixed;z-index:2147483600;pointer-events:none;border:3px solid #f59e0b;border-radius:10px;' +
      'box-shadow:0 0 0 3px rgba(0,0,0,.45);display:none;transition:all .18s ease-out';
    const panel = document.createElement('div');
    panel.id = 'video-sr';
    panel.setAttribute('aria-hidden', 'true');
    panel.style.cssText =
      `position:fixed;left:10px;right:10px;bottom:calc(var(--bottom-nav-height, 0px) + 10px);z-index:2147483601;` +
      `pointer-events:none;background:rgba(17,24,39,.94);color:#fff;border:2px solid #f59e0b;border-radius:14px;` +
      `padding:9px 12px;${font};box-shadow:0 6px 20px rgba(0,0,0,.45)`;
    const row = (label: string, id: string) => {
      const line = document.createElement('div');
      line.style.cssText = 'display:flex;gap:8px;align-items:baseline;line-height:1.3;margin:2px 0';
      const tag = document.createElement('span');
      tag.textContent = label;
      tag.style.cssText =
        'flex:0 0 86px;font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#fcd34d';
      const text = document.createElement('span');
      text.id = id;
      text.textContent = '—';
      text.style.cssText = 'flex:1;min-width:0;font-size:16px;font-weight:600';
      line.append(tag, text);
      return line;
    };
    panel.append(row('Announced', 'video-sr-said'), row('Focus', 'video-sr-focus'));
    document.body.append(ring, panel);

    const said = document.getElementById('video-sr-said') as HTMLElement;
    const focusText = document.getElementById('video-sr-focus') as HTMLElement;
    let lastAnnounced = '';
    const describe = (el: Element | null): string => {
      if (!el || el === document.body || el === document.documentElement) return '—';
      // A card is one link around several lines; its first line names it.
      const shown = el instanceof HTMLElement ? (el.innerText.split('\n')[0] ?? '') : '';
      const text = (el.getAttribute('aria-label') || shown || el.textContent || '').replace(/\s+/g, ' ').trim();
      const role = el.getAttribute('role') || el.tagName.toLowerCase();
      if (el.id === 'main-content') return 'Main content';
      if (role === 'tab') return `${text}, tab${el.getAttribute('aria-selected') === 'true' ? ', selected' : ''}`;
      if (role === 'a') return `${text}, link`;
      if (role === 'button') return `${text}, button`;
      return text || role;
    };
    const tick = () => {
      const announcer = document.querySelector('[data-testid="route-announcer"]');
      const now = announcer?.textContent?.trim() ?? '';
      if (now && now !== lastAnnounced) said.textContent = `“${now}”`;
      lastAnnounced = now;
      const active = document.activeElement;
      focusText.textContent = describe(active);
      if (active && active !== document.body && active !== document.documentElement) {
        const r = active.getBoundingClientRect();
        const top = Math.max(r.top - 4, 2);
        const bottom = Math.min(r.bottom + 4, window.innerHeight - 2);
        ring.style.display = bottom > top ? 'block' : 'none';
        ring.style.left = `${Math.max(r.left - 4, 2)}px`;
        ring.style.width = `${Math.min(r.right + 4, window.innerWidth - 2) - Math.max(r.left - 4, 2)}px`;
        ring.style.top = `${top}px`;
        ring.style.height = `${bottom - top}px`;
      } else {
        ring.style.display = 'none';
      }
      requestAnimationFrame(tick);
    };
    (window as unknown as { __videoSrClear: () => void }).__videoSrClear = () => {
      said.textContent = '—';
    };
    tick();
  };
  if (document.body) install();
  else document.addEventListener('DOMContentLoaded', install);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8cx-screen-reader', async ({ page }) => {
  test.setTimeout(240_000);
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
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await page.addInitScript(overlays);
  await signIn(page, { permissions: ['events.view', 'events.manage'] });
  await mock(page);
  await page.goto('/dashboard');
  await settle(page);

  const announcer = page.getByTestId('route-announcer');
  const said = page.locator('#video-sr-said');
  const focus = page.locator('#video-sr-focus');
  const main = page.locator('#main-content');
  const events = await bottomMost(page.getByRole('button', { name: 'Events', exact: true }));
  const clear = () => page.evaluate(() => (window as unknown as { __videoSrClear: () => void }).__videoSrClear());
  const tabs = main.getByRole('tablist', { name: 'Event sections' });

  await recordShots(page, '8cx-screen-reader', async (shot) => {
    await shot('hook', async () => {
      await expect(announcer).toBeEmpty();
      await page.waitForTimeout(900);
      await tap(page, events);
      await expect(page).toHaveURL(/\/events$/);
      await expect(announcer).toHaveText('Events');
      await expect(said).toHaveText('“Events”');
    });

    await shot('stay', async () => {
      // The bottom bar's Events stays on screen, and so does the focus.
      await expect(events).toBeFocused();
      await expect(focus).toHaveText('Events, button');
      await page.waitForTimeout(800);
    });

    await shot('loading', async () => {
      await clear();
      await tap(page, main.getByText(TITLE).first());
      await main.getByText('Loading event details...').waitFor();
      await expect(main.locator('h1').first()).toHaveText('Event');
      // The placeholder title beside the spinner is not read out.
      await page.waitForTimeout(2200);
      await expect(announcer).toBeEmpty();
      await expect(said).toHaveText('—');
      release();
      await expect(main.locator('h1').first()).toHaveText(TITLE);
      await expect(announcer).toHaveText(TITLE);
      await expect(said).toHaveText(`“${TITLE}”`);
    });

    await shot('focus', async () => {
      // The meeting's row went with the list; the focus is on the page.
      await expect(main).toBeFocused();
      await expect(focus).toHaveText('Main content');
      await page.waitForTimeout(800);
    });

    await shot(
      'tabs',
      async () => {
        await clear();
        const attendance = tabs.getByRole('tab', { name: /^Attendance/ });
        // Up from under the overlay's panel, which takes no taps.
        await centre(page, tabs);
        await page.waitForTimeout(400);
        await tap(page, attendance);
        await expect(attendance).toHaveAttribute('aria-selected', 'true');
        await expect(page).toHaveURL(/[?&]tab=attendance/);
        // Selecting a tab scrolls the page back up; bring the tab bar back
        // above the overlay's panel so the outline shows.
        await page.waitForTimeout(300);
        await centre(page, tabs);
        await expect(focus).toHaveText(/^Attendance.*, tab, selected$/);
        // Longer than the announcer's settle time: nothing is read out.
        await page.waitForTimeout(1500);
        await expect(said).toHaveText('—');
        await expect(announcer).toHaveText(TITLE);
      },
      async () => {
        // A fresh load, so the first Tab starts from the top of the page.
        await page.goto('/dashboard');
        await settle(page);
      }
    );

    await shot('skip', async () => {
      const skip = page.getByRole('link', { name: 'Skip to main content' });
      await page.waitForTimeout(700);
      await page.keyboard.press('Tab');
      await expect(skip).toBeFocused();
      await expect(focus).toHaveText('Skip to main content, link');
      await page.waitForTimeout(1800);
      await page.keyboard.press('Enter');
      await expect(main).toBeFocused();
      await expect(focus).toHaveText('Main content');
    });
  });

  expect(state.writes).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
