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
 * Short 8FB — "Declined, but Not Excused", on a phone, as a member who
 * cannot manage events or decide waiver requests (handbook 02-training, "A
 * reminder when you declined and have not asked").
 *
 * Jamie Novak's RSVP to Ladder Raises Drill, a training session that counts
 * (the training waiver policy is on, its deadline is the session's start, the
 * cap three a calendar year with one used), says Not going, and Jamie has not
 * asked to be excused. The event page's AttendanceWaiverCard still offers
 * "Request to be excused".
 *
 * The reminder is rendered by decline_reminder.py with the backend's own
 * code: `AttendanceWaiverDeclineReminders._remind`, run unchanged against
 * stand-ins for its reads, sends nothing 25 hours before the deadline and,
 * inside the last 24 hours, writes the in-app row (category
 * attendance_waiver_decline_reminder, reminder_notice's subject and
 * sentences, action_url the session's page) and sends the Waiver Reminder
 * email under the Training and certification reminders kind, with the "Ask to
 * Be Excused" button to `${FRONTEND_URL}/events/{id}`. The inbox shows that
 * row; the email is shown as a phone shows it, with the `.invalid` decoy
 * origin as FRONTEND_URL.
 *
 * Then Pump Operations Drill: RSVP Now, Not Going, and the "Ask to be
 * excused" section's box (ticked to start with) is unticked. Submit RSVP is
 * asserted to POST /events/{id}/rsvp with the decline and then POST
 * /training/waivers/requests/declined-without-asking with { event_id }
 * (useRSVPForm: chose not to ask, so no reminder), and no request. Last, My
 * Account › Notifications, whose email-choices list is built by the helper
 * as get_my_email_choices builds it: Training and certification reminders is
 * switched off and Save Preferences is asserted to PATCH
 * /users/{id}/contact-info with email_kinds.training_reminders false.
 *
 * Every GET the signIn fixtures' catch-all answers with `{}` is recorded and
 * fails the capture. Every name is invented, every link on screen is the
 * `.invalid` decoy origin, and every date shown has a two-digit day.
 */

const BASE = '/api/v1/training/waivers/requests';
const iso = (d: Date) => d.toISOString();
const STAMP = '2026-11-01T12:00:00Z';
const PERMISSIONS = ['events.view', 'training.view'];

/** The first day from today on which both sessions have two-digit days. */
function startOffset(): number {
  for (let offset = 0; offset < 60; offset += 1) {
    if ([1, 8].every((n) => zoneDay(offset + n).getUTCDate() >= 10)) return offset;
  }
  throw new Error('no day found');
}
const D = startOffset();
const TODAY = zoneDay(D);
// The sweep runs every 15 minutes; the window opened at 7:00 PM.
const SWEPT = zoned(TODAY, 19, 15);
const NOW = zoned(TODAY, 19, 40);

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

interface Session {
  id: string;
  title: string;
  description: string;
  location: string;
  day: Date;
}
const DECLINED: Session = {
  id: 'evt-ladder-raises',
  title: 'Ladder Raises Drill',
  description: 'Single-firefighter and two-firefighter raises of the 24-foot extension ladder.',
  location: 'Station 1 Drill Yard',
  day: zoneDay(D + 1),
};
const NEXT: Session = {
  id: 'evt-pump-operations',
  title: 'Pump Operations Drill',
  description: 'Drafting from the portable tank and supplying two attack lines.',
  location: 'Station 2 Apparatus Bay',
  day: zoneDay(D + 8),
};
const SESSIONS = [DECLINED, NEXT];
const start = (s: Session) => zoned(s.day, 19, 0);
const end = (s: Session) => zoned(s.day, 21, 0);

const state = {
  rsvp: { [DECLINED.id]: 'not_going' } as Record<string, string>,
  rsvpBodies: [] as unknown[],
  declinedBodies: [] as unknown[],
  patches: [] as unknown[],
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

/** decline_reminder.py: what the decline-reminder sweep sends for Ladder Raises Drill. */
function reminded(): Reminded {
  const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
  const script = join(VIDEO_ROOT, 'shorts', '8fb-declined-and-not-asked', 'decline_reminder.py');
  const args = {
    link: SHOWN_ORIGIN,
    org_name: PROFILE.name,
    zone: ZONE,
    now: iso(SWEPT),
    deadline: iso(start(DECLINED)),
    session_date: dayKey(DECLINED.day),
    event_id: DECLINED.id,
    title: DECLINED.title,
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
    `<p style="margin:2px 0;"><strong>Received:</strong> today, 7:15 PM</p></section>` +
    "<script>document.addEventListener('click',(e)=>{if(e.target.closest('a'))e.preventDefault();});</script>";
  const html = mail.html_body.replace(/<body([^>]*)>/, (m) => `${m}${header}`);
  if (html === mail.html_body) throw new Error('the email has no <body> to put the header in');
  return html;
}

function event(s: Session) {
  const status = state.rsvp[s.id] ?? null;
  const declined = status === 'not_going';
  return {
    id: s.id,
    organization_id: 'org-1',
    title: s.title,
    description: s.description,
    event_type: 'training',
    start_datetime: iso(start(s)),
    end_datetime: iso(end(s)),
    volunteer_setup_minutes: null,
    location_id: null,
    location: s.location,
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
    check_in_opens_at: iso(new Date(start(s).getTime() - 30 * 60_000)),
    check_in_closes_at: iso(end(s)),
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
    rsvp_count: declined ? 17 : 16,
    maybe_count: 0,
    not_going_count: declined ? 3 : 2,
    waitlist_count: 0,
    max_attendees: null,
    user_rsvp_status: status,
    user_rsvp: status ? { status, guest_count: 0, notes: null } : null,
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

/** AttendanceWaiverEligibilityResponse: the member may ask about either session. */
function eligibility(s: Session) {
  return {
    event_id: s.id,
    allowed: true,
    refusal_code: null,
    refusal: null,
    deadline: iso(start(s)),
    deadline_preset: 'before_start',
    session_date: dayKey(s.day),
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
    existing_request_id: null,
    existing_request_status: null,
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
    json(route, { configured: true, enabled_modules: ['events', 'training', 'notifications'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/users/me/event-needs**', (route) =>
    json(route, { dietary_restrictions: null, accessibility_needs: null })
  );
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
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
  await page.route('**/api/v1/users/*/contact-info**', (route) => {
    const req = route.request();
    if (req.method() === 'PATCH') state.patches.push(req.postDataJSON());
    return json(route, ACCOUNT);
  });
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
        const s = SESSIONS.find((x) => x.id === url.searchParams.get('event_id'));
        if (s) return json(route, eligibility(s));
      }
      if (sub === 'declined-without-asking' && method === 'POST') {
        state.declinedBodies.push(req.postDataJSON());
        return route.fulfill({ status: 204, body: '' });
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
      const s = SESSIONS.find((x) => x.id === id);
      if (!s) return route.fallback();
      const sub = rest.join('/');
      if (sub === '' && method === 'GET') return json(route, event(s));
      if (sub === 'rsvp' && method === 'POST') {
        const body = req.postDataJSON() as { status: string; notes: string | null };
        state.rsvpBodies.push(body);
        state.rsvp[s.id] = body.status;
        return json(route, {
          id: `rsvp-${s.id}`,
          event_id: s.id,
          user_id: MEMBER.id,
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

/** A client-side navigation, as a link in the app makes: a goto reloads the whole app. */
async function appNavigate(page: Page, to: string) {
  await page.evaluate((path) => {
    window.history.pushState({}, '', path);
    window.dispatchEvent(new PopStateEvent('popstate'));
    window.scrollTo(0, 0);
  }, to);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8fb-declined-and-not-asked', async ({ page }) => {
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
  const day = DECLINED.day;
  const label = (opts: Intl.DateTimeFormatOptions) =>
    new Date(`${dayKey(day)}T00:00:00Z`).toLocaleString('en-US', { ...opts, timeZone: 'UTC' });
  const subject = `You declined "${DECLINED.title}" — ask to be excused by ${label({ weekday: 'short' })}, ${label({ month: 'short' })} ${label({ day: '2-digit' })}`;
  const closes = `${label({ weekday: 'long' })}, ${label({ month: 'long' })} ${label({ day: '2-digit' })}, ${label({ year: 'numeric' })} at 07:00 PM`;
  const sentences = [
    `You answered Not going to "${DECLINED.title}" on ${label({ month: 'long' })} ${day.getUTCDate()}, ${day.getUTCFullYear()}. ` +
      'This training session counts against you, and you have not asked to be excused from it.',
    `Requests for this training session close ${closes}. After that it counts as missed.`,
    'You have used 1 of 3 waivers (2 left).',
    'If you can make it after all, update your RSVP instead. You will not be reminded about this training session again unless its deadline changes.',
  ];
  const link = `${SHOWN_ORIGIN}/events/${DECLINED.id}`;
  expect(early).toBe(false);
  expect(notice).toEqual({
    subject,
    message: sentences.join(' '),
    category: 'attendance_waiver_decline_reminder',
    action_url: `/events/${DECLINED.id}`,
  });
  expect(kind).toBe('training_reminders');
  expect(mail.to).toEqual([MEMBER.email]);
  expect(mail.subject).toBe(subject);
  expect(mail.text_body).toBe(`${sentences.join('\n\n')}\n\nAsk to Be Excused: ${link}`);
  expect(mail.html_body).toContain(`href="${link}"`);
  expect(mail.html_body).toContain('Waiver Reminder');
  expect(mail.html_body).not.toContain('localhost');
  for (const s of SESSIONS) expect(s.day.getUTCDate()).toBeGreaterThanOrEqual(10);
  const training = choices.choices.find((c) => c.key === kind);
  expect(training?.label).toBe('Training and certification reminders');
  expect(training?.enabled).toBe(true);

  await page.clock.setFixedTime(NOW);
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page, mail, notice, choices);
  await page.goto(`/events/${DECLINED.id}`);
  await settle(page);

  const main = page.getByRole('main');
  const counts = main.getByText(
    "This session counts toward your attendance requirement. Can't make it? Ask to be excused."
  );
  const card = main.getByRole('button', { name: new RegExp(`^You declined "${DECLINED.title}"`) });
  const dialog = page.getByRole('dialog', { name: `RSVP for ${NEXT.title}` });
  const section = dialog.getByRole('region', { name: 'Ask to be excused' });
  const ask = section.getByRole('checkbox', { name: 'Ask to be excused from this session' });

  await recordShots(page, '8fb-declined-and-not-asked', async (shot) => {
    await shot(
      'hook',
      async () => {
        await expect(main.getByRole('heading', { name: DECLINED.title }).first()).toBeVisible();
        await expect(counts).toBeVisible();
        await expect(main.getByRole('button', { name: 'Request to be excused' })).toBeVisible();
        await page.waitForTimeout(800);
        await centre(page, counts);
        await page.waitForTimeout(1200);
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
        await page.waitForTimeout(1500);
        const button = page.getByRole('link', { name: 'Ask to Be Excused' });
        await centre(page, button);
        await expect(button).toBeVisible();
        await page.waitForTimeout(2500);
      },
      async () => {
        await page.goto(`/events/${DECLINED.id}`);
        await counts.waitFor();
        await settle(page);
      }
    );

    await shot(
      'once',
      async () => {
        const rsvp = main.getByRole('heading', { name: 'Your RSVP' });
        await expect(rsvp).toBeVisible();
        await centre(page, rsvp);
        await page.waitForTimeout(1500);
        await centre(page, counts);
        await page.waitForTimeout(800);
      },
      async () => {
        await appNavigate(page, `/events/${NEXT.id}`);
        await counts.waitFor();
        await settle(page);
      }
    );

    await shot('decline', async () => {
      await expect(main.getByRole('heading', { name: NEXT.title }).first()).toBeVisible();
      await tap(page, main.getByRole('button', { name: 'RSVP Now' }));
      await expect(dialog).toBeVisible();
      await page.waitForTimeout(500);
      await tap(page, dialog.getByRole('radio', { name: 'Not Going' }));
      await expect(section).toBeVisible();
      await expect(ask).toBeChecked();
      await centre(page, ask);
      await page.waitForTimeout(600);
      await tap(page, ask);
      await expect(ask).not.toBeChecked();
      await expect(section.getByLabel('Reason category')).toBeHidden();
      await page.waitForTimeout(800);
    });

    await shot(
      'submit',
      async () => {
        await tap(page, dialog.getByRole('button', { name: 'Submit RSVP' }));
        await expect.poll(() => state.declinedBodies.length).toBe(1);
        expect(state.rsvpBodies).toEqual([{ status: 'not_going', guest_count: 0, notes: null }]);
        expect(state.declinedBodies).toEqual([{ event_id: NEXT.id }]);
        await expect(dialog).toBeHidden();
        const rsvp = main.getByRole('heading', { name: 'Your RSVP' });
        await expect(rsvp).toBeVisible();
        await centre(page, rsvp);
        await page.waitForTimeout(1200);
      },
      async () => {
        await appNavigate(page, '/account?tab=notifications');
        await main.getByRole('heading', { name: 'Emails you can turn off' }).waitFor();
        await page.evaluate(() => window.scrollTo(0, 0));
        await settle(page);
      }
    );

    await shot('settings', async () => {
      const toggle = main.getByRole('switch', { name: 'Training and certification reminders' });
      await centre(page, toggle);
      await page.waitForTimeout(500);
      await expect(toggle).toHaveAttribute('aria-checked', 'true');
      await tap(page, toggle);
      await expect(toggle).toHaveAttribute('aria-checked', 'false');
      await page.waitForTimeout(400);
      const save = main.getByRole('button', { name: 'Save Preferences' });
      await centre(page, save);
      await tap(page, save);
      await expect.poll(() => state.patches.length).toBe(1);
      const kinds = Object.fromEntries(choices.choices.map((c) => [c.key, c.key !== kind]));
      expect(state.patches[0]).toEqual({
        notification_preferences: { email_notifications: true, sms_notifications: false, email_kinds: kinds },
      });
      await expect(page.getByText('Notification preferences saved')).toBeVisible();
      await page.waitForTimeout(800);
    });
  });

  expect(state.writes).toEqual([
    `POST /api/v1/events/${NEXT.id}/rsvp`,
    `POST ${BASE}/declined-without-asking`,
    `PATCH /api/v1/users/${MEMBER.id}/contact-info`,
  ]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
