import { test, type Locator, type Page, type Route } from '@playwright/test';

import { TEST_USER, mockApi } from '../../../frontend/src/e2e/helpers';
import { NO_WORK } from '../../lib/dashboardWork';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Member Guide, Chapters 1 and 2 — "Signing In & Your Dashboard", on a
 * landscape tablet.
 *
 * Starts signed out: the sign-in form answers with a two-step challenge that
 * offers both a passkey and an authenticator code, the code is accepted, and
 * the app lands on an ordinary member's dashboard. That dashboard is served a
 * month that exercises every panel the narration names: one certification
 * inside the sixty-day window (amber readiness and a Needs you row), a
 * department message awaiting acknowledgement, own shifts including a full
 * 24-hour one, open shifts of which one the member is not cleared for, a drill
 * to answer, three event notifications that fold into one row, a recruit
 * program in progress, this month's hours and gear to return. No real sign-in
 * happens and the code typed is not a real one.
 */

const ME = 'e2e-user-id'; // the helpers' fixture user
const SCREEN = { width: 1180, height: 820 };
const TODAY = zoneDay(0);
const NOW = zoned(TODAY, 7, 40);
const iso = (d: Date) => d.toISOString();
const ymd = (offset: number) => zoneDay(offset).toISOString().slice(0, 10);
const at = (offset: number, hour: number, minute = 0) => iso(zoned(zoneDay(offset), hour, minute));

const PERMISSIONS = [
  'members.view',
  'organization.view',
  'events.view',
  'training.view',
  'scheduling.view',
  'documents.view',
  'meetings.view',
  'elections.view',
];

const ME_USER = {
  ...TEST_USER,
  username: 'atester',
  email: 'alex.tester@your-department.invalid',
  full_name: 'Alex Tester',
  rank: 'firefighter',
  membership_type: 'member',
  must_change_password: false,
  permissions: PERMISSIONS,
  roles: [],
  positions: [],
};

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function mockSignIn(page: Page) {
  await page.route('**/api/v1/auth/login', (route) =>
    json(route, { mfa_required: true, mfa_token: 'video-temp-token' })
  );
  // Both factors on offer, so the screen shows the passkey button above the
  // code box. The options are never used: nothing in the capture presses it.
  await page.route('**/api/v1/auth/mfa/challenge', (route) =>
    json(route, {
      totp: true,
      passkey_options: {
        challenge: 'dmlkZW8tb25seS1jaGFsbGVuZ2U',
        rpId: 'localhost',
        allowCredentials: [],
        timeout: 60000,
        userVerification: 'preferred',
      },
    })
  );
  await page.route('**/api/v1/auth/mfa/login', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      // The store waits for a fresh csrf_token cookie before it trusts the
      // sign-in; without one it sits out its full settle timeout.
      headers: { 'set-cookie': 'csrf_token=video-csrf; Path=/' },
      body: JSON.stringify({ user: ME_USER }),
    })
  );
}

const MESSAGES = [
  {
    id: 'msg-ack',
    title: 'Updated SCBA cylinder fill procedure',
    body: 'Read the revised fill procedure before your next shift.',
    author_name: 'Chief Rivera',
    created_at: at(-1, 16, 5),
    is_read: false,
    is_pinned: false,
    is_persistent: false,
    requires_acknowledgment: true,
    is_acknowledged: false,
  },
  {
    id: 'msg-pinned',
    title: 'Station 1 bay door repair Thursday',
    body: 'Use the side entrance from 8 to noon.',
    author_name: 'Captain Smith',
    created_at: at(-2, 9, 30),
    is_read: false,
    is_pinned: true,
    is_persistent: false,
    requires_acknowledgment: false,
    is_acknowledged: false,
  },
];

const NOTIFICATIONS = [
  {
    id: 'n-1',
    subject: 'New event scheduled',
    message: 'Hose testing has been added for Saturday morning.',
    category: 'events',
    read: false,
    pinned: false,
    sent_at: at(0, 6, 50),
    created_at: at(0, 6, 50),
    action_url: '/events',
  },
  {
    id: 'n-2',
    subject: 'New event scheduled',
    message: 'Pancake breakfast kitchen crew sign-ups are open.',
    category: 'events',
    read: false,
    pinned: false,
    sent_at: at(-1, 12, 10),
    created_at: at(-1, 12, 10),
    action_url: '/events',
  },
  {
    id: 'n-3',
    subject: 'New event scheduled',
    message: 'Monthly business meeting moved to the training room.',
    category: 'events',
    read: false,
    pinned: false,
    sent_at: at(-2, 15, 40),
    created_at: at(-2, 15, 40),
    action_url: '/events',
  },
  {
    id: 'n-4',
    subject: 'Training record approved',
    message: 'Your Hazmat Operations refresher hours were approved.',
    category: 'training',
    read: false,
    pinned: false,
    sent_at: at(-3, 10, 0),
    created_at: at(-3, 10, 0),
    action_url: '/training/my-training',
  },
];

const shift = (id: string, offset: number, start: string, end: string, apparatus: string, extra = {}) => ({
  id,
  organization_id: 'org-1',
  shift_date: ymd(offset),
  start_time: start,
  end_time: end,
  apparatus_name: apparatus,
  shift_officer_name: null,
  ...extra,
});

const MY_SHIFTS = [
  shift('s-mine-1', 2, '07:00', '07:00', 'Engine 1', { shift_officer_name: 'Captain Smith' }),
  shift('s-mine-2', 9, '18:00', '06:00', 'Ladder 1'),
];

const OPEN_SHIFTS = [
  shift('s-open-1', 4, '07:00', '19:00', 'Engine 1', { min_staffing: 4, attendee_count: 2 }),
  shift('s-open-2', 6, '19:00', '07:00', 'Rescue 1', { min_staffing: 3, attendee_count: 1 }),
  shift('s-open-3', 12, '07:00', '07:00', 'Engine 2', { min_staffing: 4, attendee_count: 4 }),
];

const EVENTS = [
  {
    id: 'evt-drill',
    title: 'Monday Night Drill: Ladder Operations',
    event_type: 'training',
    start_datetime: at(3, 19),
    end_datetime: at(3, 21),
    location_name: 'Station 1',
    user_rsvp_status: null,
    user_on_leave: false,
    is_cancelled: false,
    requires_rsvp: true,
    allowed_rsvp_statuses: ['going', 'not_going'],
  },
  {
    id: 'evt-meeting',
    title: 'Monthly Business Meeting',
    event_type: 'business_meeting',
    start_datetime: at(7, 19),
    end_datetime: at(7, 21),
    location_name: 'Training Room',
    user_rsvp_status: 'going',
    user_on_leave: false,
    is_cancelled: false,
    requires_rsvp: true,
    allowed_rsvp_statuses: ['going', 'not_going'],
  },
];

async function mockDashboard(page: Page) {
  const messages = MESSAGES.map((m) => ({ ...m }));
  await page.route('**/api/v1/dashboard/work', (route) => json(route, NO_WORK));
  await page.route('**/api/v1/messages/inbox**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/unread-count')) return json(route, { unread_count: messages.filter((m) => !m.is_read).length });
    return json(route, messages);
  });
  await page.route('**/api/v1/messages/*/acknowledge', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2) ?? '';
    const msg = messages.find((m) => m.id === id);
    if (msg) {
      msg.is_acknowledged = true;
      msg.is_read = true;
    }
    return json(route, { ok: true });
  });
  await page.route('**/api/v1/messages/*/read', (route) => json(route, { ok: true }));

  await page.route('**/api/v1/notifications/my?**', (route) =>
    json(route, { logs: NOTIFICATIONS, total: NOTIFICATIONS.length, skip: 0, limit: 10 })
  );
  await page.route('**/api/v1/notifications/my/unread-count**', (route) =>
    json(route, { unread_count: NOTIFICATIONS.length })
  );
  await page.route('**/api/v1/notifications/my/unread-by-category**', (route) =>
    json(route, { categories: { events: 3, training: 1 } })
  );

  await page.route('**/api/v1/scheduling/my-shifts**', (route) =>
    json(route, { shifts: MY_SHIFTS, total: MY_SHIFTS.length })
  );
  await page.route('**/api/v1/scheduling/shifts/open**', (route) => json(route, OPEN_SHIFTS));
  await page.route('**/api/v1/scheduling/eligibility/positions**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/bulk')) {
      const ids = (url.searchParams.get('shift_ids') ?? '').split(',').filter(Boolean);
      // Rescue 1 wants a technical rescue seat this member does not hold.
      return json(route, Object.fromEntries(ids.map((id) => [id, id === 's-open-2' ? [] : ['firefighter']])));
    }
    return json(route, { positions: ['firefighter', 'driver'], is_excluded: false });
  });
  await page.route('**/api/v1/scheduling/my-hours-history**', (route) =>
    json(route, { current_month: { hours: 48, shifts: 2, calls: 9 }, months: [], years: [], all_time: { hours: 2310 } })
  );

  await page.route(
    (url) => url.pathname === '/api/v1/events',
    (route) => json(route, EVENTS)
  );

  await page.route('**/api/v1/training/module-config/my-training**', (route) =>
    json(route, {
      hours_summary: { hours_this_month: 6, total_hours: 412 },
      certifications: [
        {
          id: 'cert-cpr',
          course_name: 'CPR / BLS Provider',
          expiration_date: ymd(24),
          is_expired: false,
          days_until_expiry: 24,
        },
        {
          id: 'cert-emt',
          course_name: 'EMT-Basic',
          expiration_date: ymd(410),
          is_expired: false,
          days_until_expiry: 410,
        },
        {
          id: 'cert-ff1',
          course_name: 'Firefighter I',
          expiration_date: null,
          is_expired: false,
          days_until_expiry: null,
        },
      ],
    })
  );
  await page.route('**/api/v1/medical-screening/compliance/me**', (route) =>
    json(route, { total_requirements: 0, non_compliant_count: 0, days_until_next_expiration: null })
  );
  await page.route('**/api/v1/admin-hours/summary**', (route) => json(route, { totalHours: 3.5 }));
  await page.route('**/api/v1/prospective-members/my-sign-offs**', (route) => json(route, []));

  await page.route('**/api/v1/training/programs/enrollments/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/enrollments/me')) {
      return json(route, [
        {
          id: 'enr-recruit',
          program: { id: 'prog-recruit', name: 'Recruit Academy, Spring Class' },
          status: 'active',
          progress_percentage: 45,
        },
      ]);
    }
    return json(route, {
      id: 'enr-recruit',
      progress_percentage: 45,
      time_remaining_days: 62,
      requirement_progress: [
        { status: 'completed', requirement: { name: 'Hose Evolutions' } },
        { status: 'in_progress', requirement: { name: 'Ladder Raises' } },
        { status: 'not_started', requirement: { name: 'Live Fire Evolutions' } },
      ],
    });
  });

  await page.route(`**/api/v1/inventory/users/${ME}/inventory**`, (route) =>
    json(route, {
      permanent_assignments: [{ id: 'g-1' }, { id: 'g-2' }, { id: 'g-3' }, { id: 'g-4' }],
      issued_items: [{ id: 'g-5' }, { id: 'g-6' }],
      active_checkouts: [{ id: 'c-1', is_overdue: false }],
    })
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 6-member-02-dashboard', async ({ page }) => {
  test.setTimeout(600_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await page.clock.setFixedTime(NOW);
  await prepare(page);
  // Signed out: the routes, but no has_session flag, so /login stays put.
  await mockApi(page, { permissions: PERMISSIONS });
  await mockSignIn(page);
  await mockDashboard(page);
  await page.goto('/login');
  await settle(page);

  const main = page.getByRole('main');
  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const toTop = async () => {
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
    await page.waitForTimeout(700);
  };

  await recordShots(page, '6-member-02-dashboard', async (shot) => {
    await shot('hook', async () => {
      await page.getByRole('heading', { name: /^Sign in to/ }).waitFor();
      await page.waitForTimeout(800);
    });
    await shot('can', async () => {
      await page.waitForTimeout(400);
    });
    await shot('cannot', async () => {
      await page.waitForTimeout(400);
    });
    await shot('address', async () => {
      await page.waitForTimeout(400);
    });
    await shot('credentials', async () => {
      const user = page.getByPlaceholder('Username or Email');
      await tap(page, user);
      await user.pressSequentially('atester', { delay: 60 });
      const pass = page.getByPlaceholder('Password');
      await tap(page, pass);
      await pass.pressSequentially('not-a-real-password', { delay: 35 });
      await tap(page, page.getByRole('button', { name: 'Sign in', exact: true }));
      await page.getByRole('heading', { name: 'Two-factor authentication' }).waitFor();
    });
    await shot('twostep', async () => {
      await page.waitForTimeout(500);
    });
    await shot('passkey', async () => {
      await page.getByRole('button', { name: 'Use your passkey' }).waitFor();
      await page.waitForTimeout(600);
    });
    await shot('addpasskey', async () => {
      const code = page.getByLabel('Authenticator code');
      await tap(page, code);
      await code.pressSequentially('123456', { delay: 90 });
      await page.waitForTimeout(400);
    });
    await shot('home', async () => {
      await tap(page, page.getByRole('button', { name: 'Verify', exact: true }));
      await page.waitForURL((url) => !url.pathname.startsWith('/login'));
      await seen(main.getByRole('heading', { name: 'Next 30 Days' })).waitFor();
      await settle(page);
    });
    await shot('greeting', async () => {
      await centre(page, seen(main.getByRole('heading', { name: /^Hi, Alex/ })));
    });
    await shot('readiness', async () => {
      await centre(page, seen(main.getByText('Clear, with conditions')));
    });
    await shot('needs', async () => {
      await centre(page, seen(main.getByText('CPR / BLS Provider expires in 24 days')));
    });
    await shot('acknowledge', async () => {
      const row = seen(main.getByRole('button', { name: 'Acknowledge' }));
      await centre(page, row);
      await tap(page, row);
      // Only from Needs you: once acknowledged, the message joins My Updates.
      await main
        .getByRole('region', { name: 'Needs you' })
        .getByText('Updated SCBA cylinder fill procedure', { exact: true })
        .waitFor({ state: 'hidden' });
      await settle(page);
    });
    await shot('actions', async () => {
      await centre(page, seen(main.getByText('Take a Shift')));
    });
    await shot('next30', async () => {
      await centre(page, seen(main.getByRole('heading', { name: 'Next 30 Days' })));
    });
    await shot('eligible', async () => {
      await centre(page, seen(main.getByText('Not eligible')));
    });
    await shot('fullday', async () => {
      await centre(page, seen(main.getByText(/7:00 AM · 24 hr/)));
    });
    await shot('updates', async () => {
      await toTop();
      await centre(page, seen(main.getByRole('heading', { name: 'My Updates' })));
    });
    await shot('fold', async () => {
      await centre(page, seen(main.getByText('3 event notifications')));
    });
    await shot('training', async () => {
      await centre(page, seen(main.getByText('Recruit Academy, Spring Class')));
    });
    await shot('hours', async () => {
      await centre(page, seen(main.getByText(/^My Hours/)));
    });
    await shot('gear', async () => {
      await centre(page, seen(main.getByRole('heading', { name: 'Gear to Return' })));
    });
    await shot('outro', async () => {
      await toTop();
    });
  });
});
