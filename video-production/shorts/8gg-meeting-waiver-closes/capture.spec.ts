import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
  SHOWN_ORIGIN,
  VIDEO_ROOT,
  ZONE,
  centre,
  dayKey,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';
import { PROFILE } from '../../guides/07-secretary-08-email-templates/templates';

/**
 * Short 8GG — "When Nobody Decides a Meeting Waiver", on a phone (handbook
 * 04-events-meetings, "Meeting waiver requests nobody decides close after
 * seven days"): the business-meeting side of 8ER.
 *
 * Casey Lindqvist asked to be excused from the Monthly Business Meeting, held
 * five days ago, and nobody has decided it. The Secretary (the fixtures' Alex
 * Tester, with only events.view: a decider by position, as `attention` says)
 * sees it under Waiting for a decision on Governance › Waiver Requests
 * (/meetings/waiver-requests) with "Closes undecided on …"
 * (closesUndecidedText, from the server's expires_at), and on its page as
 * "If nobody decides". expires_at is expires_at_for: the department's
 * midnight that ends the seventh day after the meeting (the 7d_after_end term,
 * the meeting's end plus seven days, is earlier).
 *
 * The member's meeting page shows the pending request ("You asked to be
 * excused from this meeting on … It is waiting for a decision.") with
 * Withdraw request. A meeting has no list like My Training's, and this card
 * words no closing time: the capture asserts it shows none.
 *
 * Then the clock moves past that midnight. The member's email is rendered by
 * closed.py with the backend's own code (expiry_notice and
 * send_waiver_email under the meeting workflow, the "View Request" button to
 * the meeting's page), with the `.invalid` decoy origin as FRONTEND_URL. Its
 * sentence names the business meeting. The mocks then answer as the sweep leaves the request
 * (attendance_waiver_expiry._expire): status expired, an "expired" log entry
 * with no actor, and, as the response builder sends only for pending
 * requests, no expires_at and every can_* false. The Secretary's list shows it
 * under Decided and closed as Expired, with nothing waiting; its page reads
 * Expired, Expired undecided in its History, and offers no Decide.
 *
 * Nothing is written: the capture asserts no request other than a GET
 * reaches the API. Every GET the signIn fixtures' catch-all answers with
 * `{}` is recorded and fails the capture. Every name is invented, and every
 * date has a two-digit day.
 */

const ORG = 'org-1';
const BASE = '/api/v1/meetings/waiver-requests';
const iso = (d: Date) => d.toISOString();
const STAMP = '2026-11-01T12:00:00Z';

/** The first day from today whose meeting (five days before) and closing day (three after) have two-digit days. */
function startOffset(): number {
  for (let offset = 0; offset < 60; offset += 1) {
    if (zoneDay(offset - 5).getUTCDate() >= 10 && zoneDay(offset + 3).getUTCDate() >= 10) return offset;
  }
  throw new Error('no day found');
}
const D = startOffset();
const TODAY = zoneDay(D);
const NOW = zoned(TODAY, 9, 15);
const MEETING_DAY = zoneDay(D - 5);
const START = zoned(MEETING_DAY, 19, 0);
const END = zoned(MEETING_DAY, 21, 0);
// expires_at_for: the end of the seventh day after the meeting, local time.
const CLOSING_DAY = zoneDay(D - 5 + 8);
const EXPIRES = zoned(CLOSING_DAY, 0, 0);
// The hourly sweep runs at :35 (scheduled_tasks "attendance_waiver_expiry").
const SWEPT = zoned(CLOSING_DAY, 0, 35);
const AFTER = zoned(CLOSING_DAY, 7, 40);
const SUBMITTED = zoned(zoneDay(D - 7), 18, 30);
const MEETING_LABEL = new Date(`${dayKey(MEETING_DAY)}T00:00:00Z`).toLocaleString('en-US', {
  month: 'long',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});

// The department's midnight that starts the closing day, as formatDateTime words it.
const CLOSING_LABEL = new Date(`${dayKey(CLOSING_DAY)}T00:00:00Z`).toLocaleString('en-US', {
  weekday: 'long',
  month: 'long',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});

const PERMISSIONS = ['events.view'];
const OFFICER_NAME = `${TEST_USER.first_name} ${TEST_USER.last_name}`;
const MEMBER = { id: 'u-casey-lindqvist', first: 'Casey', last: 'Lindqvist', email: 'casey.lindqvist@example.com' };
const MEMBER_NAME = `${MEMBER.first} ${MEMBER.last}`;
const REQUEST_ID = 'mwr-8gg-0001';
const EVENT_ID = 'evt-monthly-business-meeting';
const TITLE = 'Monthly Business Meeting';
const CATEGORY = 'Work';
const REASON = 'Covering an overnight shift at the plant that evening.';
const VIEW_LINK = `${SHOWN_ORIGIN}/events/${EVENT_ID}`;

const state = {
  viewer: 'officer' as 'officer' | 'member',
  expired: false,
  writes: [] as string[],
  unmocked: new Set<string>(),
};

interface Rendered {
  to: string[];
  subject: string;
  html_body: string;
  text_body: string;
}
interface Closed {
  email: Rendered;
  notice: { subject: string; message: string };
}

/** closed.py: the email and in-app wording the expiry sweep sends. */
function closed(): Closed {
  const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
  const script = join(VIDEO_ROOT, 'shorts', '8gg-meeting-waiver-closes', 'closed.py');
  const run = spawnSync(
    python,
    ['-I', script, SHOWN_ORIGIN, PROFILE.name, ZONE, MEMBER.email, EVENT_ID, TITLE, dayKey(MEETING_DAY)],
    { encoding: 'utf8', timeout: 120_000 }
  );
  if (run.status !== 0) throw new Error(`closed.py did not run: ${run.stderr}`);
  return JSON.parse(run.stdout) as Closed;
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * The email as a member's phone shows it: the backend's document, with a
 * plain message header (subject, from, to) at the top of its body. Links do
 * not navigate.
 */
function inbox(mail: Rendered): string {
  const header =
    '<section aria-label="Message headers" style="background:#ffffff;border-bottom:1px solid #d1d5db;' +
    "padding:14px 16px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#475569;font-size:13px;\">" +
    `<h1 style="margin:0 0 8px 0;font-size:17px;line-height:1.3;color:#0f172a;">${escape(mail.subject)}</h1>` +
    `<p style="margin:2px 0;"><strong>From:</strong> ${PROFILE.name} &lt;no-reply@oakville-fire.example.org&gt;</p>` +
    `<p style="margin:2px 0;"><strong>To:</strong> ${MEMBER_NAME} &lt;${MEMBER.email}&gt;</p>` +
    `<p style="margin:2px 0;"><strong>Received:</strong> today, 12:35 AM</p></section>` +
    "<script>document.addEventListener('click',(e)=>{if(e.target.closest('a'))e.preventDefault();});</script>";
  const html = mail.html_body.replace(/<body([^>]*)>/, (m) => `${m}${header}`);
  if (html === mail.html_body) throw new Error('the email has no <body> to put the header in');
  return html;
}

interface LogEntry {
  id: string;
  action: string;
  actor_id: string | null;
  actor_name: string | null;
  note: string | null;
  created_at: string;
}

function actions(): LogEntry[] {
  const log: LogEntry[] = [
    {
      id: 'act-1',
      action: 'submitted',
      actor_id: MEMBER.id,
      actor_name: MEMBER_NAME,
      note: null,
      created_at: iso(SUBMITTED),
    },
  ];
  if (state.expired) {
    log.push({
      id: 'act-2',
      action: 'expired',
      actor_id: null,
      actor_name: null,
      note: null,
      created_at: iso(SWEPT),
    });
  }
  return log;
}

/** AttendanceWaiverRequestResponse, as the response builder words it for the viewer. */
function waiverRequest() {
  const officer = state.viewer === 'officer';
  const pending = !state.expired;
  return {
    id: REQUEST_ID,
    organization_id: ORG,
    workflow: 'business_meeting',
    event_id: EVENT_ID,
    event_title: TITLE,
    event_start: iso(START),
    session_date: dayKey(MEETING_DAY),
    user_id: MEMBER.id,
    member_name: MEMBER_NAME,
    series_batch_id: null,
    category: CATEGORY,
    reason: REASON,
    status: pending ? 'pending' : 'expired',
    submitted_at: iso(SUBMITTED),
    decided_at: null,
    decided_by: null,
    decided_by_name: null,
    chief_override: false,
    // Sent for pending requests only (_expiries).
    expires_at: pending ? iso(EXPIRES) : null,
    info_requested_at: null,
    reconfirm_requested_at: null,
    can_withdraw: pending && !officer,
    can_confirm: false,
    can_respond: false,
    can_request_info: pending && officer,
    can_decide: pending && officer,
    can_override: false,
    can_attach: false,
    attachments_removed_count: 0,
    attachments_removed_at: null,
    can_remove_attachment: false,
    attachments: [],
    actions: actions(),
    // The meeting policy here sets no limit, so no usage is sent.
    cap: null,
    cap_period: null,
    cap_used: null,
    cap_remaining: null,
  };
}

/** The member's eligibility answer while the request is pending: it names the live request. */
function eligibility() {
  return {
    event_id: EVENT_ID,
    allowed: false,
    refusal_code: 'already_requested',
    refusal: 'You have already asked to be excused from this business meeting.',
    deadline: iso(START),
    deadline_preset: 'before_start',
    session_date: dayKey(MEETING_DAY),
    cap: null,
    cap_period: 'calendar_year',
    cap_used: null,
    cap_remaining: null,
    on_leave: false,
    leave_notice: null,
    categories: ['Work', 'Family', 'Medical', 'Other'],
    category_required: true,
    reason_text: 'optional',
    attachment: 'off',
    existing_request_id: REQUEST_ID,
    existing_request_status: 'pending',
    beyond_cap: false,
  };
}

/** EventResponse for the meeting, as the member sees it. */
function meeting() {
  return {
    id: EVENT_ID,
    organization_id: ORG,
    title: TITLE,
    description: 'Regular business meeting: committee reports, the apparatus fund, new business.',
    event_type: 'business_meeting',
    start_datetime: iso(START),
    end_datetime: iso(END),
    volunteer_setup_minutes: null,
    location_id: null,
    location: 'Station 1 Meeting Hall',
    location_name: null,
    requires_rsvp: true,
    rsvp_deadline: null,
    allowed_rsvp_statuses: ['going', 'not_going'],
    is_mandatory: true,
    counts_toward_attendance: true,
    allow_guests: false,
    ask_dietary_restrictions: false,
    attendee_visibility: null,
    send_reminders: true,
    reminder_target: 'all',
    reminder_schedule: [24],
    check_in_window_type: 'flexible',
    check_in_minutes_before: 30,
    check_in_minutes_after: 15,
    check_in_opens_at: iso(zoned(MEETING_DAY, 18, 30)),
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
    going_count: 14,
    occupied_seats: 14,
    rsvp_count: 16,
    user_rsvp_status: 'not_going',
    user_attended: false,
    attendance_finalized_at: null,
    attendance_finalized_by_name: null,
    organizer_name: OFFICER_NAME,
    created_by_name: OFFICER_NAME,
    can_manage_organizers: false,
    can_review_attendance_requests: false,
    attendance_access: null,
    can_correct_attendance_times: false,
    can_edit_event: false,
    can_reopen_attendance: false,
    can_view_attendees: false,
    can_staff_event: false,
    can_record_crr: false,
    can_record_guest_headcount: false,
    created_at: STAMP,
    updated_at: STAMP,
  };
}

function me() {
  if (state.viewer === 'officer') return { ...TEST_USER, permissions: PERMISSIONS };
  return {
    ...TEST_USER,
    id: MEMBER.id,
    username: 'clindqvist',
    email: MEMBER.email,
    first_name: MEMBER.first,
    last_name: MEMBER.last,
    permissions: PERMISSIONS,
  };
}

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page, mail: Rendered) {
  await page.route('**/closed-email', (route) => route.fulfill({ contentType: 'text/html', body: inbox(mail) }));
  await page.route('**/api/v1/auth/me', (route) => json(route, me()));
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'minutes'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/training/waivers/requests/**', (route) => json(route, { detail: 'Not found' }, 404));
  await page.route('**/api/v1/apparatus-events/events/**', (route) => json(route, { detail: 'Not found' }, 404));
  await page.route('**/api/v1/nfc-activity/event-taps**', (route) => json(route, { items: [], total: 0 }));
  await page.route('**/api/v1/training/sessions/by-event/**', (route) => json(route, { detail: 'Not found' }, 404));

  await page.route(
    (url) => url.pathname === BASE || url.pathname.startsWith(`${BASE}/`),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname.slice(BASE.length).replace(/^\//, '');
      const method = req.method();
      const officer = state.viewer === 'officer';

      if (path === 'attention' && method === 'GET') {
        return json(route, { decides: officer, pending: officer && !state.expired ? 1 : 0 });
      }
      if (path === '' && method === 'GET' && officer) {
        const which = url.searchParams.get('state');
        const skip = Number(url.searchParams.get('skip') ?? 0);
        const limit = Number(url.searchParams.get('limit') ?? 50);
        const all = (which === 'decided') === state.expired ? [waiverRequest()] : [];
        return json(route, { items: all.slice(skip, skip + limit), total: all.length, skip, limit });
      }
      if (path === 'eligibility' && method === 'GET' && !officer && !state.expired) {
        expect(url.searchParams.get('event_id')).toBe(EVENT_ID);
        return json(route, eligibility());
      }
      if (path === REQUEST_ID && method === 'GET') return json(route, waiverRequest());
      if (method === 'GET') state.unmocked.add(`GET ${url.pathname}`);
      return json(route, { detail: 'Not found' }, 404);
    }
  );

  await page.route(
    (url) => url.pathname.startsWith(`/api/v1/events/${EVENT_ID}`),
    async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname.replace(/^\/api\/v1\/events\//, '');
      const [id = '', ...rest] = path.split('/');
      const sub = rest.join('/');
      if (req.method() !== 'GET' || id !== EVENT_ID) return route.fallback();
      if (sub === '') return json(route, meeting());
      if (sub === 'stats') {
        return json(route, {
          event_id: EVENT_ID,
          total_rsvps: 16,
          going_count: 14,
          not_going_count: 2,
          maybe_count: 0,
          checked_in_count: 0,
          total_guests: 0,
        });
      }
      if (
        ['rsvps', 'rsvp-history', 'attachments', 'attendees', 'attendance-petitions', 'external-attendees'].includes(
          sub
        )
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

test('capture 8gg-meeting-waiver-closes', async ({ page }) => {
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

  const { email: mail, notice } = closed();
  // expiry_notice's words, with the meeting workflow's noun.
  const sentence =
    `Your request to be excused from "${TITLE}" on ${MEETING_LABEL} was not decided within seven days ` +
    'of the business meeting and has closed; the business meeting counts as missed.';
  expect(mail.to).toEqual([MEMBER.email]);
  expect(mail.subject).toBe(`Waiver request closed — ${TITLE}`);
  expect(notice).toEqual({ subject: mail.subject, message: sentence });
  expect(mail.text_body).toBe(`${sentence}\n\nView Request: ${VIEW_LINK}`);
  expect(mail.html_body).toContain(`href="${VIEW_LINK}"`);
  for (const word of [CATEGORY, REASON, 'overnight']) expect(mail.text_body).not.toContain(word);
  expect(MEETING_DAY.getUTCDate()).toBeGreaterThanOrEqual(10);
  expect(CLOSING_DAY.getUTCDate()).toBeGreaterThanOrEqual(10);

  await page.clock.setFixedTime(NOW);
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page, mail);
  await page.goto('/meetings/waiver-requests');

  const main = page.getByRole('main');
  const sections = main.getByRole('navigation', { name: 'Governance sections' });
  const waitingHeading = main.getByRole('heading', { name: /^Waiting for a decision \(\d+\)$/ });
  const row = main.getByRole('link').filter({ hasText: MEMBER_NAME });
  const closes = `Closes undecided on ${CLOSING_LABEL} at 12:00 AM`;
  await waitingHeading.waitFor();
  await settle(page);

  await recordShots(page, '8gg-meeting-waiver-closes', async (shot) => {
    await shot('hook', async () => {
      const tab = sections.getByRole('link', { name: /Waiver Requests/ });
      await expect(tab).toHaveAttribute('aria-current', 'page');
      await expect(waitingHeading).toHaveText('Waiting for a decision (1)');
      await expect(row).toContainText(`${TITLE} ·`);
      await expect(row.getByText(closes, { exact: true })).toBeVisible();
      await expect(row.getByText('Pending', { exact: true })).toBeVisible();
      await page.waitForTimeout(4000);
    });

    const card = main.getByRole('status').filter({ hasText: 'You asked to be excused from this meeting on' });
    await shot(
      'page',
      async () => {
        await tap(page, row);
        await expect(main.getByRole('heading', { name: `${MEMBER_NAME} asks to be excused` })).toBeVisible();
        const label = main.getByText('If nobody decides', { exact: true });
        await expect(label).toBeVisible();
        await expect(main.getByText(closes, { exact: true })).toBeVisible();
        await expect(main.getByRole('heading', { name: 'Decide' })).toBeAttached();
        await page.waitForTimeout(800);
        await centre(page, label);
        await page.waitForTimeout(2500);
      },
      async () => {
        state.viewer = 'member';
        await page.goto(`/events/${EVENT_ID}`);
        await card.waitFor();
        await settle(page);
      }
    );

    await shot(
      'member',
      async () => {
        await expect(card).toContainText('It is waiting for a decision.');
        await expect(card).not.toContainText('Closes undecided');
        await expect(card.getByRole('button', { name: 'Withdraw request' })).toBeVisible();
        await centre(page, card);
        await page.waitForTimeout(3000);
      },
      async () => {
        state.expired = true;
        await page.clock.setFixedTime(AFTER);
        await page.goto('/closed-email');
        await page.getByRole('region', { name: 'Message headers' }).waitFor();
        await settle(page);
      }
    );

    await shot(
      'email',
      async () => {
        const headers = page.getByRole('region', { name: 'Message headers' });
        await expect(headers.getByRole('heading', { name: mail.subject })).toBeVisible();
        // The whole message fits a phone's screen, subject to button, unscrolled.
        await expect(
          page.getByText(/was not decided within seven days of the business meeting/).last()
        ).toBeInViewport();
        await expect(page.getByRole('link', { name: 'View Request' })).toBeInViewport();
        await page.waitForTimeout(4000);
      },
      async () => {
        state.viewer = 'officer';
        await page.goto('/meetings/waiver-requests');
        await waitingHeading.waitFor();
        await settle(page);
      }
    );

    await shot('queue', async () => {
      await expect(waitingHeading).toHaveText('Waiting for a decision (0)');
      await expect(main.getByText('Nothing is waiting for you.', { exact: true })).toBeVisible();
      const decided = main.getByRole('heading', { name: 'Decided and closed' });
      await expect(decided).toBeVisible();
      await expect(row.getByText('Expired', { exact: true })).toBeVisible();
      await expect(row.getByText(/^Closes undecided/)).toHaveCount(0);
      await page.waitForTimeout(800);
      await centre(page, row);
      await page.waitForTimeout(2500);
    });

    await shot('closed', async () => {
      await tap(page, row);
      const heading = main.getByRole('heading', { name: `${MEMBER_NAME} asks to be excused` });
      await expect(heading).toBeVisible();
      await expect(main.getByText('Expired', { exact: true })).toBeVisible();
      await expect(main.getByText('If nobody decides', { exact: true })).toHaveCount(0);
      await expect(main.getByRole('heading', { name: 'Decide' })).toHaveCount(0);
      await expect(main.getByRole('heading', { name: 'Ask for more information' })).toHaveCount(0);
      const history = main.getByRole('heading', { name: 'History' });
      const entry = main.getByText('Expired undecided', { exact: true });
      await expect(entry).toBeVisible();
      await page.waitForTimeout(1500);
      await centre(page, history);
      await page.waitForTimeout(3500);
    });
  });

  expect(state.writes).toEqual([]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
