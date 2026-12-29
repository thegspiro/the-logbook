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
 * Short 8ER — "When Nobody Decides a Waiver", on a phone (handbook
 * 02-training, "Requests nobody decides close after seven days").
 *
 * Taylor Brennan asked to be excused from Hose Advancement Drill, held five
 * days ago, and nobody has decided it. The officer (the fixtures' Alex
 * Tester, a decider by position) sees it under Waiting for a decision on
 * Training › Waiver Requests (/attendance-waivers) with "Closes undecided on
 * …" (closesUndecidedText, from the server's expires_at), and on its page as
 * "If nobody decides". expires_at is expires_at_for: the department's
 * midnight that ends the seventh day after the session (the 7d_after_end
 * deadline, the session's end plus seven days, is earlier). The member sees
 * the same line on My Training's My Waiver Requests.
 *
 * Then the clock moves past that midnight. The member's email is rendered by
 * closed.py with the backend's own code (expiry_notice and
 * send_waiver_email, the "View Request" button to the session's page), with
 * the `.invalid` decoy origin as FRONTEND_URL. The mocks then answer as the
 * sweep leaves the request (attendance_waiver_expiry._expire): status
 * expired, live_key gone, an "expired" log entry with no actor, and, as the
 * response builder sends only for pending requests, no expires_at and every
 * can_* false. My Waiver Requests shows it as Expired with no closing line;
 * its title links to the session, whose eligibility answer no longer names
 * the request (the live key is cleared) and refuses deadline_passed: "The
 * deadline to ask about this session has passed."
 *
 * Nothing is written: the capture asserts no request other than a GET
 * reaches the API. Every GET the signIn fixtures' catch-all answers with
 * `{}` is recorded and fails the capture. Every name is invented, and every
 * date has a two-digit day.
 */

const BASE = '/api/v1/training/waivers/requests';
const iso = (d: Date) => d.toISOString();
const STAMP = '2026-11-01T12:00:00Z';

/** The first day from today whose session (five days before) and closing day (three after) have two-digit days. */
function startOffset(): number {
  for (let offset = 0; offset < 60; offset += 1) {
    if (zoneDay(offset - 5).getUTCDate() >= 10 && zoneDay(offset + 3).getUTCDate() >= 10) return offset;
  }
  throw new Error('no day found');
}
const D = startOffset();
const TODAY = zoneDay(D);
const NOW = zoned(TODAY, 9, 15);
const SESSION_DAY = zoneDay(D - 5);
const START = zoned(SESSION_DAY, 19, 0);
const END = zoned(SESSION_DAY, 21, 0);
// expires_at_for: the end of the seventh day after the session, local time.
const CLOSING_DAY = zoneDay(D - 5 + 8);
const EXPIRES = zoned(CLOSING_DAY, 0, 0);
// The hourly sweep runs at :35 (scheduled_tasks "attendance_waiver_expiry").
const SWEPT = zoned(CLOSING_DAY, 0, 35);
const AFTER = zoned(CLOSING_DAY, 7, 40);
const SUBMITTED = zoned(zoneDay(D - 7), 18, 30);
const SESSION_LABEL = new Date(`${dayKey(SESSION_DAY)}T00:00:00Z`).toLocaleString('en-US', {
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

const OFFICER_PERMISSIONS = ['events.view', 'training.view'];
const MEMBER_PERMISSIONS = ['events.view', 'training.view'];
const MEMBER = { id: 'u-taylor-brennan', first: 'Taylor', last: 'Brennan', email: 'taylor.brennan@example.com' };
const MEMBER_NAME = `${MEMBER.first} ${MEMBER.last}`;
const REQUEST_ID = 'twr-8er-0001';
const EVENT_ID = 'evt-hose-advancement';
const TITLE = 'Hose Advancement Drill';
const CATEGORY = 'Family';
const REASON = "My daughter's school recital is that evening.";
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
  const script = join(VIDEO_ROOT, 'shorts', '8er-undecided-requests-close', 'closed.py');
  const run = spawnSync(
    python,
    ['-I', script, SHOWN_ORIGIN, PROFILE.name, ZONE, MEMBER.email, EVENT_ID, TITLE, dayKey(SESSION_DAY)],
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
function waiverRequest(detail: boolean) {
  const officer = state.viewer === 'officer';
  const pending = !state.expired;
  return {
    id: REQUEST_ID,
    organization_id: 'org-1',
    workflow: 'training_session',
    event_id: EVENT_ID,
    event_title: TITLE,
    event_start: iso(START),
    session_date: dayKey(SESSION_DAY),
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
    can_remove_attachment: false,
    attachments: [],
    actions: actions(),
    cap: officer && detail ? 3 : null,
    cap_period: officer && detail ? 'calendar_year' : null,
    cap_used: officer && detail ? 1 : null,
    cap_remaining: officer && detail ? 2 : null,
  };
}

function session() {
  return {
    id: EVENT_ID,
    organization_id: 'org-1',
    title: TITLE,
    description: 'Stretching a dry line to the third floor of the drill tower, then a charged line.',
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
    going_count: 15,
    occupied_seats: 15,
    rsvp_count: 17,
    maybe_count: 0,
    not_going_count: 2,
    waitlist_count: 0,
    max_attendees: null,
    user_rsvp_status: null,
    user_rsvp: null,
    user_waitlist_position: null,
    user_waitlist_exceeds_capacity: false,
    user_attended: false,
    attendance_finalized_at: null,
    attendance_finalized_by_name: null,
    organizer_name: 'Capt. Dana Whitfield',
    created_by_name: 'Capt. Dana Whitfield',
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

/**
 * The eligibility answer once the request has expired: _live_request finds
 * nothing (the sweep cleared live_key), so the deadline refuses.
 */
function eligibility() {
  return {
    event_id: EVENT_ID,
    allowed: false,
    refusal_code: 'deadline_passed',
    refusal: 'The deadline to ask about this session has passed.',
    deadline: iso(START),
    deadline_preset: 'before_start',
    session_date: dayKey(SESSION_DAY),
    cap: 3,
    cap_period: 'calendar_year',
    cap_used: 1,
    cap_remaining: 2,
    on_leave: false,
    leave_notice: null,
    categories: ['Work', 'Illness or injury', 'Family', 'Travel'],
    category_required: true,
    reason_text: 'required',
    attachment: 'optional',
    attachment_max_count: 3,
    attachment_max_bytes: 10 * 1024 * 1024,
    existing_request_id: null,
    existing_request_status: null,
  };
}

const VISIBILITY = {
  show_training_history: true,
  show_training_hours: true,
  show_certification_status: false,
  show_pipeline_progress: false,
  show_requirement_details: false,
  show_shift_reports: false,
  show_shift_stats: false,
  show_officer_narrative: false,
  show_performance_rating: false,
  show_areas_of_strength: false,
  show_areas_for_improvement: false,
  show_skills_observed: false,
  show_submission_history: false,
  allow_member_report_export: false,
  report_review_required: false,
  report_review_role: '',
  rating_label: '',
  rating_scale_type: '',
};

const myTraining = () => ({
  visibility: VISIBILITY,
  hours_summary: {
    total_records: 20,
    total_hours: 58,
    completed_courses: 20,
    year_to_date_courses: 20,
    year_to_date_hours: 58,
    year: Number(dayKey(TODAY).slice(0, 4)),
  },
  requirements_summary: { total_requirements: 3, met_requirements: 2, avg_compliance: 86 },
  certifications: [],
});

function me() {
  if (state.viewer === 'officer') return { ...TEST_USER, permissions: OFFICER_PERMISSIONS };
  return {
    ...TEST_USER,
    id: MEMBER.id,
    username: 'tbrennan',
    email: MEMBER.email,
    first_name: MEMBER.first,
    last_name: MEMBER.last,
    permissions: MEMBER_PERMISSIONS,
  };
}

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page, mail: Rendered) {
  await page.route('**/closed-email', (route) => route.fulfill({ contentType: 'text/html', body: inbox(mail) }));
  await page.route('**/api/v1/auth/me', (route) => json(route, me()));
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
  await page.route('**/api/v1/meetings/waiver-requests/**', (route) => json(route, { detail: 'Not found' }, 404));
  await page.route('**/api/v1/events/missed-mandatory**', (route) => json(route, []));
  await page.route('**/api/v1/training/sessions/by-event/**', (route) => json(route, { detail: 'No session' }, 404));
  await page.route('**/api/v1/training/categories**', (route) => json(route, []));
  await page.route('**/api/v1/training/requirements**', (route) => json(route, []));
  await page.route('**/api/v1/training/programs/programs**', (route) => json(route, []));
  await page.route('**/api/v1/training/module-config/my-training**', (route) => json(route, myTraining()));
  await page.route('**/api/v1/training/cohorts/mine', (route) => json(route, []));
  await page.route('**/api/v1/training/shift-evaluations/mine', (route) => json(route, []));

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
        const all = (which === 'decided') === state.expired ? [waiverRequest(false)] : [];
        return json(route, { items: all.slice(skip, skip + limit), total: all.length, skip, limit });
      }
      if (path === 'eligibility' && method === 'GET' && !officer && state.expired) {
        expect(url.searchParams.get('event_id')).toBe(EVENT_ID);
        return json(route, eligibility());
      }
      if (path === 'mine' && method === 'GET' && !officer) return json(route, [waiverRequest(false)]);
      if (path === REQUEST_ID && method === 'GET') return json(route, waiverRequest(true));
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

test('capture 8er-undecided-requests-close', async ({ page }) => {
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
  const sentence =
    `Your request to be excused from "${TITLE}" on ${SESSION_LABEL} was not decided within seven days ` +
    'of the training session and has closed; the training session counts as missed.';
  expect(mail.to).toEqual([MEMBER.email]);
  expect(mail.subject).toBe(`Waiver request closed — ${TITLE}`);
  expect(notice).toEqual({ subject: mail.subject, message: sentence });
  expect(mail.text_body).toBe(`${sentence}\n\nView Request: ${VIEW_LINK}`);
  expect(mail.html_body).toContain(`href="${VIEW_LINK}"`);
  for (const word of [CATEGORY, REASON, 'recital']) expect(mail.text_body).not.toContain(word);
  expect(SESSION_DAY.getUTCDate()).toBeGreaterThanOrEqual(10);
  expect(CLOSING_DAY.getUTCDate()).toBeGreaterThanOrEqual(10);

  await page.clock.setFixedTime(NOW);
  await prepare(page);
  await signIn(page, { permissions: OFFICER_PERMISSIONS });
  await mock(page, mail);
  await page.goto('/attendance-waivers');

  const main = page.getByRole('main');
  const waitingHeading = main.getByRole('heading', { name: 'Waiting for a decision (1)' });
  const row = main.getByRole('link').filter({ hasText: MEMBER_NAME });
  const closes = `Closes undecided on ${CLOSING_LABEL} at 12:00 AM`;
  await waitingHeading.waitFor();
  await settle(page);

  await recordShots(page, '8er-undecided-requests-close', async (shot) => {
    await shot('hook', async () => {
      const tab = main
        .getByRole('navigation', { name: 'Training sections' })
        .getByRole('link', { name: /Waiver Requests/ });
      await expect(tab).toHaveAttribute('aria-current', 'page');
      await expect(row).toContainText(`${TITLE} ·`);
      await expect(row.getByText(closes, { exact: true })).toBeVisible();
      await expect(row.getByText('Pending', { exact: true })).toBeVisible();
      await page.waitForTimeout(3000);
    });

    const section = main.getByRole('button', { name: /My Waiver Requests/ });
    const item = main.getByRole('listitem').filter({ hasText: TITLE });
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
        await page.goto('/training/my-training');
        await section.waitFor();
        await settle(page);
      }
    );

    await shot(
      'member',
      async () => {
        await centre(page, section);
        await page.waitForTimeout(500);
        await tap(page, section);
        await expect(section).toHaveAttribute('aria-expanded', 'true');
        await expect(item.getByText('Pending', { exact: true })).toBeVisible();
        await expect(item).toContainText(CATEGORY);
        await expect(item.getByText(closes, { exact: true })).toBeVisible();
        await centre(page, item);
        await page.waitForTimeout(2500);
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
        await page.waitForTimeout(1500);
        const body = page.getByText(/was not decided within seven days of the training session/).last();
        await centre(page, body);
        await page.waitForTimeout(2000);
        await expect(page.getByRole('link', { name: 'View Request' })).toBeVisible();
      },
      async () => {
        await page.goto('/training/my-training');
        await section.waitFor();
        await settle(page);
      }
    );

    await shot('expired', async () => {
      await centre(page, section);
      await page.waitForTimeout(400);
      await tap(page, section);
      await expect(section).toHaveAttribute('aria-expanded', 'true');
      await expect(item.getByText('Expired', { exact: true })).toBeVisible();
      await expect(item.getByText(/^Closes undecided/)).toHaveCount(0);
      await centre(page, item);
      await page.waitForTimeout(2500);
    });

    await shot('session', async () => {
      await tap(page, item.getByRole('link', { name: TITLE, exact: true }));
      await expect(page).toHaveURL(new RegExp(`/events/${EVENT_ID}$`));
      const refusal = main.getByText('The deadline to ask about this session has passed.', { exact: true });
      await expect(refusal).toBeVisible();
      await expect(main.getByRole('button', { name: 'Request to be excused' })).toHaveCount(0);
      await page.waitForTimeout(600);
      await centre(page, refusal);
      await page.waitForTimeout(3000);
    });
  });

  expect(state.writes).toEqual([]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
