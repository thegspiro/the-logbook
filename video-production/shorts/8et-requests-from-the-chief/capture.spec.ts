import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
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
 * Short 8ET — "When the President Asks to Be Excused", on a phone. The id keeps
 * the short's first subject: until 2026-12-26 neither office could decide its
 * own request, and the Chief may now decide their own for training
 * (`self_excusing_slugs` in attendance_waiver_service.py).
 *
 * The department's Chief's office is vacant. Signed in as the President
 * (events.view and training.view), Ladder Operations Drill counts toward the
 * attendance requirement, but `GET /training/waivers/requests/eligibility`
 * refuses with `no_decider` and the sentence `_no_decider_refusal` in
 * backend/app/services/attendance_waiver_service.py builds for a President
 * with no Chief: "No one can decide this request: your department has no Chief
 * and no alternate is named in the waiver settings. Ask an officer to name
 * one." AttendanceWaiverCard shows that refusal (it is in SHOWN_REFUSALS) and
 * offers no Request to be excused.
 *
 * Signed in as a training officer (training.manage), Training Administration
 * › Settings & Data › Session Waivers (SessionWaiverSettingsPanel) reads the
 * policy, the positions and `GET .../policy/alternate`. Under "The Chief's and
 * President's own requests" the officer chooses Deputy Chief Marcus Ellery in
 * "Who decides the Chief's or President's own request when the other office
 * is vacant". Save is asserted to PUT /training/waivers/requests/policy once,
 * with the whole stored policy and only chief_alternate_user_id changed (the
 * endpoint replaces the policy whole), and nothing else is written.
 *
 * Back as the President, the eligibility now allows the request (the named
 * alternate is a current member, so `_officer_route` routes to them), and the
 * card offers Request to be excused.
 *
 * Every GET the signIn fixtures' catch-all answers with `{}` is recorded and
 * fails the capture. Every name is invented.
 */

const PRESIDENT = {
  ...TEST_USER,
  first_name: 'Ray',
  last_name: 'Castellano',
  permissions: ['events.view', 'training.view'],
};
const OFFICER = {
  ...TEST_USER,
  id: 'u-training-officer',
  username: 'dwhitfield',
  email: 'dwhitfield@example.com',
  first_name: 'Dana',
  last_name: 'Whitfield',
  permissions: ['training.view', 'training.manage'],
};
const ALTERNATE = { id: 'u-deputy-ellery', name: 'Marcus Ellery' };

const TODAY = zoneDay(0);
const NOW = zoned(TODAY, 10, 20);
const iso = (d: Date) => d.toISOString();
const STAMP = '2026-11-01T12:00:00Z';

const SESSION_DAY = zoneDay(4);
const START = zoned(SESSION_DAY, 19, 0);
const END = zoned(SESSION_DAY, 21, 30);
const EVENT_ID = 'evt-ladder-ops';
const TITLE = 'Ladder Operations Drill';
const BASE = '/api/v1/training/waivers/requests';

const REFUSAL =
  'No one can decide this request: your department has no Chief and no alternate is named in the waiver settings. Ask an officer to name one.';

const POSITIONS = [
  { id: 'pos-training-officer', name: 'Training Officer' },
  { id: 'pos-captain', name: 'Captain' },
  { id: 'pos-lieutenant', name: 'Lieutenant' },
];

const POLICY = {
  enabled: true,
  deadline: 'before_start',
  cap: null,
  cap_period: 'calendar_year',
  categories: ['Work', 'Illness or injury', 'Family'],
  category_required: true,
  reason_text: 'required',
  attachment: 'off',
  attachment_retention_days: 365,
  approver_position_ids: ['pos-training-officer'],
  cc_position_ids: [],
  chief_alternate_user_id: null as string | null,
};

const MEMBERS = [
  { id: 'u-brennan', name: 'Taylor Brennan' },
  { id: PRESIDENT.id, name: 'Ray Castellano' },
  ALTERNATE,
  { id: 'u-okafor', name: 'Jordan Okafor' },
  { id: OFFICER.id, name: 'Dana Whitfield' },
];

const state = {
  user: PRESIDENT as typeof PRESIDENT | typeof OFFICER,
  policy: { ...POLICY },
  saves: [] as unknown[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

function session() {
  return {
    id: EVENT_ID,
    organization_id: 'org-1',
    title: TITLE,
    description: 'Ground ladder throws, a roof ladder carry and a ladder bail-out.',
    event_type: 'training',
    start_datetime: iso(START),
    end_datetime: iso(END),
    volunteer_setup_minutes: null,
    location_id: null,
    location: 'Station 1 Drill Tower',
    location_name: null,
    requires_rsvp: true,
    rsvp_deadline: null,
    allowed_rsvp_statuses: ['going', 'not_going'],
    is_mandatory: true,
    counts_toward_attendance: true,
    allow_guests: false,
    ask_dietary_restrictions: false,
    attendee_visibility: null,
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
    postponed_from_start: null,
    postponement_reason: null,
    going_count: 11,
    occupied_seats: 11,
    rsvp_count: 12,
    maybe_count: 0,
    not_going_count: 1,
    waitlist_count: 0,
    max_attendees: null,
    user_rsvp_status: null,
    user_rsvp: null,
    user_waitlist_position: null,
    user_waitlist_exceeds_capacity: false,
    user_attended: false,
    attendance_finalized_at: null,
    attendance_finalized_by_name: null,
    organizer_name: 'Dana Whitfield',
    created_by_name: 'Dana Whitfield',
    can_view_attendees: false,
    can_manage_organizers: false,
    can_review_attendance_requests: false,
    attendance_access: null,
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

/** The President's eligibility: refused until a current member is named. */
function eligibility() {
  const routed = state.policy.chief_alternate_user_id === ALTERNATE.id;
  return {
    event_id: EVENT_ID,
    allowed: routed,
    refusal_code: routed ? null : 'no_decider',
    refusal: routed ? null : REFUSAL,
    deadline: iso(START),
    deadline_preset: 'before_start',
    session_date: dayKey(SESSION_DAY),
    cap: null,
    cap_period: 'calendar_year',
    cap_used: null,
    cap_remaining: null,
    on_leave: false,
    leave_notice: null,
    categories: POLICY.categories,
    category_required: true,
    reason_text: 'required',
    attachment: 'off',
    attachment_max_count: 3,
    attachment_max_bytes: 10 * 1024 * 1024,
    existing_request_id: null,
    existing_request_status: null,
  };
}

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/auth/me', (route) => json(route, state.user));
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'training'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/users/me/event-needs', (route) =>
    json(route, { dietary_restrictions: null, accessibility_needs: null })
  );
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/events/missed-mandatory**', (route) => json(route, []));
  await page.route('**/api/v1/training/sessions/by-event/**', (route) => json(route, { detail: 'No session' }, 404));
  await page.route('**/api/v1/training/categories**', (route) => json(route, []));
  await page.route('**/api/v1/training/requirements**', (route) => json(route, []));
  await page.route('**/api/v1/training/programs/programs**', (route) => json(route, []));
  await page.route('**/api/v1/admin-hub/training/summary**', (route) =>
    json(route, {
      moduleKey: 'training',
      generatedAt: iso(NOW),
      timezone: ZONE,
      metrics: [
        { key: 'compliance_rate', label: 'Compliance', value: '92%', context: '23 of 25 members current', fixed: true },
      ],
      attention: [],
    })
  );
  await page.route(
    (url) => url.pathname === BASE || url.pathname.startsWith(`${BASE}/`),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const sub = url.pathname.slice(BASE.length).replace(/^\//, '');
      const method = req.method();
      if (method === 'GET' && sub === 'attention') return json(route, { decides: false, pending: 0 });
      if (method === 'GET' && sub === '') {
        return json(route, { items: [], total: 0, skip: 0, limit: Number(url.searchParams.get('limit') ?? 50) });
      }
      if (method === 'GET' && sub === 'eligibility') {
        expect(url.searchParams.get('event_id')).toBe(EVENT_ID);
        return json(route, eligibility());
      }
      if (sub === 'policy' && method === 'GET') return json(route, state.policy);
      if (sub === 'policy' && method === 'PUT') {
        const body = req.postDataJSON() as typeof POLICY;
        state.saves.push(body);
        state.policy = { ...body };
        return json(route, state.policy);
      }
      if (sub === 'policy/positions' && method === 'GET') return json(route, { positions: POSITIONS });
      if (sub === 'policy/alternate' && method === 'GET') {
        const named = state.policy.chief_alternate_user_id;
        return json(route, {
          members: MEMBERS,
          alternate: named ? { id: named, name: ALTERNATE.name, current: true } : null,
        });
      }
      if (method === 'GET') state.unmocked.add(`GET ${url.pathname}`);
      return json(route, { detail: 'Not found' }, 404);
    }
  );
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
      if (sub === '' && method === 'GET') return json(route, session());
      if (sub === 'attendance-petitions/mine') {
        return json(route, { petition: null, can_request: false, unavailable_reason: null, can_withdraw: false });
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8et-requests-from-the-chief', async ({ page }) => {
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
  await signIn(page, { permissions: PRESIDENT.permissions });
  await mock(page);
  await page.goto(`/events/${EVENT_ID}`);
  await settle(page);

  const main = page.getByRole('main');
  const refusal = main.getByText(REFUSAL, { exact: true });
  const askButton = main.getByRole('button', { name: 'Request to be excused' });
  const heading = main.getByRole('heading', { name: "The Chief's and President's own requests" });
  const alternate = main.getByLabel(
    "Who decides the Chief's or President's own request when the other office is vacant"
  );

  await recordShots(page, '8et-requests-from-the-chief', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: TITLE })).toBeVisible();
      await expect(refusal).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('route', async () => {
      await centre(page, refusal);
      await page.waitForTimeout(1200);
    });

    await shot(
      'vacant',
      async () => {
        await expect(askButton).toHaveCount(0);
        await page.waitForTimeout(1200);
      },
      async () => {
        state.user = OFFICER;
        await page.goto('/training/admin?page=settings&tab=session-waivers');
        await heading.waitFor();
        await expect(alternate).toHaveValue('');
        await settle(page);
      }
    );

    await shot('settings', async () => {
      await expect(main.getByRole('tab', { name: /^Settings & Data/ })).toHaveAttribute('aria-selected', 'true');
      await expect(main.getByRole('tab', { name: 'Session Waivers', exact: true })).toHaveAttribute(
        'aria-selected',
        'true'
      );
      await expect(main.getByRole('heading', { name: 'Session waiver requests' })).toBeVisible();
      await page.waitForTimeout(1800);
    });

    await shot('choose', async () => {
      await centre(page, heading);
      await page.waitForTimeout(900);
      await expect(alternate.locator('option')).toHaveText(['No one named', ...MEMBERS.map((m) => m.name)]);
      await choose(page, alternate, ALTERNATE.id);
      await expect(alternate).toHaveValue(ALTERNATE.id);
      await page.waitForTimeout(900);
    });

    await shot(
      'save',
      async () => {
        const save = main.getByRole('button', { name: 'Save', exact: true });
        await tap(page, save);
        await expect.poll(() => state.saves.length).toBe(1);
        expect(state.saves).toEqual([{ ...POLICY, chief_alternate_user_id: ALTERNATE.id }]);
        await expect(page.getByText('Waiver request settings saved')).toBeVisible();
        await expect(main.getByText('No unsaved changes')).toBeVisible();
        await page.waitForTimeout(800);
      },
      async () => {
        state.user = PRESIDENT;
        await page.goto(`/events/${EVENT_ID}`);
        await askButton.waitFor();
        await settle(page);
      }
    );

    await shot('after', async () => {
      await expect(refusal).toHaveCount(0);
      const counts = main.getByText(
        "This session counts toward your attendance requirement. Can't make it? Ask to be excused.",
        { exact: true }
      );
      await expect(counts).toBeVisible();
      await centre(page, askButton);
      await page.waitForTimeout(1500);
    });
  });

  expect(state.writes).toEqual(['PUT /api/v1/training/waivers/requests/policy']);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
