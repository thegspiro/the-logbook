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
import { PROFILE } from '../../guides/07-secretary-08-email-templates/templates';

/**
 * Short 8GF — "Declined the Meeting? A Reminder to Ask", on a phone, as a
 * member who cannot manage events or decide waiver requests (handbook
 * 04-events-meetings, "A reminder when you declined a meeting and have not
 * asked"). The business-meeting twin of 8FB, which covers training.
 *
 * Jamie Novak's RSVP to the Monthly Business Meeting, which counts toward
 * meeting attendance (the meeting waiver policy is on, its deadline is the
 * meeting's start, the cap three a calendar year with one used), says Not
 * going, and Jamie has not asked to be excused. The event page's
 * AttendanceWaiverCard offers "Request to be excused".
 *
 * The reminder is rendered by decline_reminder.py with the backend's own
 * code: `AttendanceWaiverDeclineReminders._remind`, run unchanged with the
 * meeting workflow against stand-ins for its reads, sends nothing 25 hours
 * before the deadline and, inside the last 24 hours, writes the in-app row
 * (category attendance_waiver_decline_reminder, reminder_notice's subject and
 * sentences, action_url the meeting's page) and sends the Waiver Reminder
 * email under the Event reminders kind, with the "Ask to Be Excused" button to
 * `${FRONTEND_URL}/events/{id}`. The inbox shows that row; the email is shown
 * as a phone shows it, with the `.invalid` decoy origin as FRONTEND_URL.
 *
 * The button leads to the meeting's page, where Request to be excused opens
 * AttendanceWaiverRequestDialog. Send request is asserted to POST
 * /meetings/waiver-requests with exactly { event_id, category, reason }, and
 * nothing else is written. The card then reads the eligibility again and
 * shows "waiting for a decision". Last, My Account › Notifications, whose
 * email-choices list is built by the helper as get_my_email_choices builds
 * it, shows the Event reminders switch (left on).
 *
 * Every GET the signIn fixtures' catch-all answers with `{}` is recorded and
 * fails the capture. Every name is invented, every link on screen is the
 * `.invalid` decoy origin, and every date shown has a two-digit day.
 */

const BASE = '/api/v1/meetings/waiver-requests';
const iso = (d: Date) => d.toISOString();
const STAMP = '2026-11-01T12:00:00Z';
const PERMISSIONS = ['events.view', 'meetings.view'];

/** The first day from today on which the meeting, tomorrow, has a two-digit day. */
function startOffset(): number {
  for (let offset = 0; offset < 60; offset += 1) {
    if (zoneDay(offset + 1).getUTCDate() >= 10) return offset;
  }
  throw new Error('no day found');
}
const D = startOffset();
const TODAY = zoneDay(D);
const MEETING_DAY = zoneDay(D + 1);
const START = zoned(MEETING_DAY, 19, 30);
const END = zoned(MEETING_DAY, 21, 0);
// The window opened at 7:30 PM today; the sweep runs every 15 minutes.
const SWEPT = zoned(TODAY, 19, 45);
const NOW = zoned(TODAY, 20, 5);

const EVENT_ID = 'evt-business-meeting';
const TITLE = 'Monthly Business Meeting';
const REQUEST_ID = 'mwr-8gf-0001';
const CATEGORY = 'Work';
const REASON = 'Covering a night shift at my day job that evening.';

const MEMBER = {
  ...TEST_USER,
  id: 'u-jamie-novak',
  username: 'jnovak',
  email: 'jamie.novak@example.com',
  first_name: 'Jamie',
  last_name: 'Novak',
  permissions: PERMISSIONS,
};
const MEMBER_NAME = `${MEMBER.first_name} ${MEMBER.last_name}`;

const state = {
  request: null as null | Record<string, unknown>,
  requestBodies: [] as unknown[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

interface Rendered {
  to: string[];
  subject: string;
  html_body: string;
  text_body: string;
}
interface Choices {
  email_notifications: boolean;
  choices: { key: string; label: string; audience: string; includes: string[]; enabled: boolean }[];
  always_sent: string[];
}
interface Reminded {
  early: boolean;
  notice: { subject: string; message: string; category: string; action_url: string };
  email: Rendered;
  kind: string;
  choices: Choices;
}

/** decline_reminder.py: what the decline-reminder sweep sends for the meeting. */
function reminded(): Reminded {
  const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
  const script = join(VIDEO_ROOT, 'shorts', '8gf-declined-meeting-reminder', 'decline_reminder.py');
  const args = {
    link: SHOWN_ORIGIN,
    org_name: PROFILE.name,
    zone: ZONE,
    now: iso(SWEPT),
    deadline: iso(START),
    session_date: dayKey(MEETING_DAY),
    event_id: EVENT_ID,
    title: TITLE,
    member: { id: MEMBER.id, email: MEMBER.email },
  };
  const run = spawnSync(python, ['-I', script, JSON.stringify(args)], { encoding: 'utf8', timeout: 120_000 });
  if (run.status !== 0) throw new Error(`decline_reminder.py did not run: ${run.stderr}`);
  return JSON.parse(run.stdout) as Reminded;
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * The email as the member's phone shows it: the backend's document, with a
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
    `<p style="margin:2px 0;"><strong>Received:</strong> today, 7:45 PM</p></section>` +
    "<script>document.addEventListener('click',(e)=>{if(e.target.closest('a'))e.preventDefault();});</script>";
  const html = mail.html_body.replace(/<body([^>]*)>/, (m) => `${m}${header}`);
  if (html === mail.html_body) throw new Error('the email has no <body> to put the header in');
  return html;
}

function meeting() {
  return {
    id: EVENT_ID,
    organization_id: 'org-1',
    title: TITLE,
    description: 'Officer reports, the apparatus committee update and new business.',
    event_type: 'business_meeting',
    start_datetime: iso(START),
    end_datetime: iso(END),
    volunteer_setup_minutes: null,
    location_id: null,
    location: 'Station 1 Conference Room',
    location_name: 'Station 1 Conference Room',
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
    going_count: 21,
    occupied_seats: 21,
    rsvp_count: 25,
    maybe_count: 0,
    not_going_count: 4,
    waitlist_count: 0,
    max_attendees: null,
    user_rsvp_status: 'not_going',
    user_rsvp: { status: 'not_going', guest_count: 0, notes: null },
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

/** AttendanceWaiverEligibilityResponse for this member and meeting. */
function eligibility() {
  const pending = state.request;
  return {
    event_id: EVENT_ID,
    allowed: !pending,
    refusal_code: pending ? 'already_requested' : null,
    refusal: pending ? 'You have already asked to be excused from this meeting.' : null,
    deadline: iso(START),
    deadline_preset: 'before_start',
    session_date: dayKey(MEETING_DAY),
    cap: 3,
    cap_period: 'calendar_year',
    cap_used: 1,
    cap_remaining: 2,
    on_leave: false,
    leave_notice: null,
    categories: ['Work', 'Illness or injury', 'Family', 'Travel'],
    category_required: true,
    reason_text: 'required',
    attachment: 'off',
    attachment_max_count: 0,
    attachment_max_bytes: 0,
    existing_request_id: pending ? REQUEST_ID : null,
    existing_request_status: pending ? 'pending' : null,
  };
}

function waiverRequest(body: { category?: string; reason?: string }) {
  return {
    id: REQUEST_ID,
    organization_id: 'org-1',
    workflow: 'business_meeting',
    event_id: EVENT_ID,
    event_title: TITLE,
    event_start: iso(START),
    session_date: dayKey(MEETING_DAY),
    user_id: MEMBER.id,
    member_name: MEMBER_NAME,
    category: body.category ?? null,
    reason: body.reason ?? null,
    status: 'pending',
    submitted_at: iso(NOW),
    decided_at: null,
    decided_by_name: null,
    chief_override: false,
    series_batch_id: null,
    can_withdraw: true,
    can_confirm: false,
    can_respond: false,
    can_attach: false,
    can_remove_attachment: false,
    attachments: [],
    actions: [],
  };
}

const ACCOUNT = {
  ...MEMBER,
  full_name: MEMBER_NAME,
  membership_number: '214',
  status: 'active',
  is_active: true,
  rank: 'firefighter',
  station: 'Station 1',
  mobile: '555-0147',
  emergency_contacts: [],
  profile_visibility: { email: true, personal_email: false, phone: true, mobile: true, address: false },
  notification_preferences: { email_notifications: true, sms_notifications: false },
  roles: [],
  past_positions: [],
};

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page, mail: Rendered, notice: Reminded['notice'], choices: Choices) {
  const sent = iso(SWEPT);
  const logs = () => [
    {
      id: 'note-decline-reminder',
      recipient_id: MEMBER.id,
      recipient_name: MEMBER_NAME,
      channel: 'in_app',
      category: notice.category,
      subject: notice.subject,
      message: notice.message,
      action_url: notice.action_url,
      metadata: null,
      read: false,
      pinned: false,
      delivered: true,
      sent_at: sent,
      created_at: sent,
    },
  ];
  await page.route('**/decline-email', (route) => route.fulfill({ contentType: 'text/html', body: inbox(mail) }));
  await page.route('**/api/v1/auth/me', (route) => json(route, MEMBER));
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, {
      configured: true,
      enabled_modules: ['events', 'minutes', 'training', 'notifications'],
      module_settings: {},
    })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/users/me/event-needs**', (route) =>
    json(route, { dietary_restrictions: null, accessibility_needs: null })
  );
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/events/missed-mandatory**', (route) => json(route, []));
  await page.route('**/api/v1/training/sessions/by-event/**', (route) => json(route, { detail: 'No session' }, 404));
  await page.route('**/api/v1/notifications/my?**', (route) =>
    json(route, { logs: logs(), total: 1, skip: 0, limit: 10 })
  );
  // The page's send-log tab, loaded on mount whatever tab is open.
  await page.route('**/api/v1/notifications/logs?**', (route) =>
    json(route, { logs: [], total: 0, skip: 0, limit: 50, next_cursor: null })
  );
  await page.route('**/api/v1/notifications/push/config', (route) => json(route, { enabled: false, public_key: null }));
  await page.route('**/api/v1/training/categories**', (route) => json(route, []));
  await page.route('**/api/v1/training/requirements**', (route) => json(route, []));
  await page.route('**/api/v1/training/programs/programs**', (route) => json(route, []));
  await page.route('**/api/v1/notifications/my/unread-count**', (route) => json(route, { unread_count: 1 }));
  await page.route('**/api/v1/notifications/my/unread-by-category**', (route) =>
    json(route, { categories: { [notice.category]: 1 } })
  );
  await page.route('**/api/v1/users/*/with-roles**', (route) => json(route, ACCOUNT));
  await page.route('**/api/v1/users/*/contact-info**', (route) => json(route, ACCOUNT));
  await page.route('**/api/v1/users/me/consents**', (route) =>
    json(
      route,
      ['photo_use', 'public_roster_listing', 'sms_notifications'].map((consent_type) => ({
        consent_type,
        granted: consent_type === 'sms_notifications' ? false : null,
        updated_at: null,
      }))
    )
  );
  await page.route('**/api/v1/users/me/profile-visibility**', (route) => json(route, ACCOUNT.profile_visibility));
  await page.route('**/api/v1/users/contact-info-enabled**', (route) =>
    json(route, { enabled: true, show_email: true, show_phone: true, show_mobile: true })
  );
  await page.route('**/api/v1/users/me/email-choices**', (route) => json(route, choices));

  await page.route(
    (url) => url.pathname === BASE || url.pathname.startsWith(`${BASE}/`),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const sub = url.pathname.slice(BASE.length).replace(/^\//, '');
      const method = req.method();
      if (sub === 'attention' && method === 'GET') return json(route, { decides: false, pending: 0 });
      if (sub === 'eligibility' && method === 'GET') {
        expect(url.searchParams.get('event_id')).toBe(EVENT_ID);
        return json(route, eligibility());
      }
      if (sub === '' && method === 'POST') {
        const body = req.postDataJSON() as { category?: string; reason?: string };
        state.requestBodies.push(body);
        state.request = waiverRequest(body);
        return json(route, state.request, 201);
      }
      if (sub === REQUEST_ID && method === 'GET' && state.request) return json(route, state.request);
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
      if (sub === '' && method === 'GET') return json(route, meeting());
      if (sub === 'attendance-petitions/mine') {
        return json(route, { petition: null, can_request: false, unavailable_reason: null, can_withdraw: false });
      }
      return route.fallback();
    }
  );
}

/** A client-side navigation, as a link in the app makes: a goto reloads the whole app. */
async function appNavigate(page: Page, to: string) {
  await page.evaluate((path) => {
    window.history.pushState({}, '', path);
    window.dispatchEvent(new PopStateEvent('popstate'));
    window.scrollTo(0, 0);
  }, to);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8gf-declined-meeting-reminder', async ({ page }) => {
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

  // The reminder, as the backend builds it.
  const { early, notice, email: mail, kind, choices } = reminded();
  const label = (opts: Intl.DateTimeFormatOptions) =>
    new Date(`${dayKey(MEETING_DAY)}T00:00:00Z`).toLocaleString('en-US', { ...opts, timeZone: 'UTC' });
  const subject = `You declined "${TITLE}" — ask to be excused by ${label({ weekday: 'short' })}, ${label({ month: 'short' })} ${label({ day: '2-digit' })}`;
  const closes = `${label({ weekday: 'long' })}, ${label({ month: 'long' })} ${label({ day: '2-digit' })}, ${label({ year: 'numeric' })} at 07:30 PM`;
  const sentences = [
    `You answered Not going to "${TITLE}" on ${label({ month: 'long' })} ${MEETING_DAY.getUTCDate()}, ${MEETING_DAY.getUTCFullYear()}. ` +
      'This business meeting counts against you, and you have not asked to be excused from it.',
    `Requests for this business meeting close ${closes}. After that it counts as missed.`,
    'You have used 1 of 3 waivers (2 left).',
    'If you can make it after all, update your RSVP instead. You will not be reminded about this business meeting again unless its deadline changes.',
  ];
  const link = `${SHOWN_ORIGIN}/events/${EVENT_ID}`;
  expect(early).toBe(false);
  expect(notice).toEqual({
    subject,
    message: sentences.join(' '),
    category: 'attendance_waiver_decline_reminder',
    action_url: `/events/${EVENT_ID}`,
  });
  expect(kind).toBe('event_reminders');
  expect(mail.to).toEqual([MEMBER.email]);
  expect(mail.subject).toBe(subject);
  expect(mail.text_body).toBe(`${sentences.join('\n\n')}\n\nAsk to Be Excused: ${link}`);
  expect(mail.html_body).toContain(`href="${link}"`);
  expect(mail.html_body).toContain('Waiver Reminder');
  expect(mail.html_body).not.toContain('localhost');
  expect(MEETING_DAY.getUTCDate()).toBeGreaterThanOrEqual(10);
  const reminders = choices.choices.find((c) => c.key === kind);
  expect(reminders?.label).toBe('Event reminders');
  expect(reminders?.enabled).toBe(true);
  expect(reminders?.includes).toContain(
    'A reminder to ask to be excused from a business meeting you said you cannot attend, before the deadline to ask'
  );

  await page.clock.setFixedTime(NOW);
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page, mail, notice, choices);
  await page.goto(`/events/${EVENT_ID}`);
  await settle(page);

  const main = page.getByRole('main');
  const counts = main.getByText(
    "This meeting counts toward your meeting attendance. Can't make it? Ask to be excused.",
    { exact: true }
  );
  const askButton = main.getByRole('button', { name: 'Request to be excused' });
  const card = main.getByRole('button', { name: new RegExp(`^You declined "${TITLE}"`) });
  const dialog = page.getByRole('dialog', { name: 'Ask to be excused' });
  const category = dialog.getByLabel('Reason category');
  const explanation = dialog.getByLabel('Explanation');
  const waiting = main.getByText(/You asked to be excused from this meeting on .+ It is waiting for a decision\./);

  await recordShots(page, '8gf-declined-meeting-reminder', async (shot) => {
    await shot(
      'hook',
      async () => {
        await expect(main.getByRole('heading', { name: TITLE }).first()).toBeVisible();
        await expect(counts).toBeVisible();
        await expect(askButton).toBeVisible();
        await page.waitForTimeout(500);
        await centre(page, counts);
        await page.waitForTimeout(800);
        const rsvp = main.getByRole('heading', { name: 'Your RSVP' });
        await expect(rsvp).toBeVisible();
        await centre(page, rsvp);
        await page.waitForTimeout(600);
      },
      async () => {
        await appNavigate(page, '/notifications?tab=inbox');
        await card.waitFor();
        await page.evaluate(() => window.scrollTo(0, 0));
        await settle(page);
      }
    );

    await shot(
      'bell',
      async () => {
        await page.waitForTimeout(700);
        for (let attempt = 0; attempt < 3 && (await card.getAttribute('aria-expanded')) !== 'true'; attempt += 1) {
          await tap(page, card);
          await page.waitForTimeout(700);
        }
        await expect(card).toHaveAttribute('aria-expanded', 'true');
        await expect(main.getByText(notice.message, { exact: true })).toBeVisible();
        await page.waitForTimeout(1200);
      },
      async () => {
        await page.goto('/decline-email');
        await page.getByRole('region', { name: 'Message headers' }).waitFor();
        await settle(page);
      }
    );

    await shot(
      'email',
      async () => {
        const headers = page.getByRole('region', { name: 'Message headers' });
        await expect(headers.getByRole('heading', { name: mail.subject })).toBeVisible();
        await page.waitForTimeout(900);
        const button = page.getByRole('link', { name: 'Ask to Be Excused' });
        await centre(page, button);
        await expect(button).toBeVisible();
        await expect(page.getByText(`Requests for this business meeting close ${closes}.`)).toBeVisible();
        await page.waitForTimeout(900);
        await tap(page, button);
        await page.waitForTimeout(300);
      },
      async () => {
        await page.goto(`/events/${EVENT_ID}`);
        await counts.waitFor();
        await settle(page);
      }
    );

    await shot('ask', async () => {
      await centre(page, counts);
      await page.waitForTimeout(400);
      await tap(page, askButton);
      await expect(dialog).toBeVisible();
      await expect(
        dialog.getByText(
          `You have used 1 of 3 waivers for ${dayKey(MEETING_DAY).slice(0, 4)} (2 left). Only approved requests count.`
        )
      ).toBeVisible();
      // Meeting requests take no documents.
      await expect(dialog.locator('input[type="file"]')).toHaveCount(0);
      await page.waitForTimeout(400);
      await choose(page, category, CATEGORY);
      await page.waitForTimeout(400);
    });

    await shot('send', async () => {
      await tap(page, explanation);
      await explanation.pressSequentially(REASON, { delay: 22 });
      await page.waitForTimeout(300);
      await tap(page, dialog.getByRole('button', { name: 'Send request' }));
      await expect.poll(() => state.requestBodies.length).toBe(1);
      expect(state.requestBodies).toEqual([{ event_id: EVENT_ID, category: CATEGORY, reason: REASON }]);
      await expect(dialog).toBeHidden();
      await expect(page.getByText('Request sent')).toBeVisible();
      await expect(waiting).toBeVisible();
      await centre(page, waiting);
      await page.waitForTimeout(400);
    });

    await shot(
      'once',
      async () => {
        await expect(main.getByRole('button', { name: 'Withdraw request' })).toBeVisible();
        const rsvp = main.getByRole('heading', { name: 'Your RSVP' });
        await centre(page, rsvp);
        await page.waitForTimeout(1000);
        await centre(page, waiting);
        await page.waitForTimeout(500);
      },
      async () => {
        await appNavigate(page, '/account?tab=notifications');
        await main.getByRole('heading', { name: 'Emails you can turn off' }).waitFor();
        await page.evaluate(() => window.scrollTo(0, 0));
        await settle(page);
      }
    );

    await shot('settings', async () => {
      await page.waitForTimeout(300);
      const toggle = main.getByRole('switch', { name: 'Event reminders' });
      await centre(page, toggle);
      await expect(toggle).toHaveAttribute('aria-checked', 'true');
      await page.waitForTimeout(1200);
    });
  });

  expect(state.writes).toEqual([`POST ${BASE}`]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
