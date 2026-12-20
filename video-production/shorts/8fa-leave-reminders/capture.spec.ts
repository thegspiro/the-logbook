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
 * Short 8FA — "When a Leave Is Ending", on a phone (handbook 01-membership,
 * "Leave reminders, the open-ended digest and leave requests").
 *
 * The officer (the fixtures' Alex Tester, members.manage) opens Members
 * Settings › Leave of Absence (/members/admin/settings/leave, LeaveSection)
 * and raises "Remind the member this many days ahead" from the default 7 to
 * 10, with "Copy the officers who manage leave" left on. The page autosaves:
 * the capture asserts the PUT /users/leaves-of-absence/settings body.
 *
 * Then the two emails the daily tasks send, rendered by leave_emails.py with
 * the backend's own code (send_leave_ending_reminders and
 * send_open_ended_leave_digest, run unchanged against stand-ins for their
 * reads): Morgan Ellis's Leave Ending Reminder for a leave ending ten days
 * from today — its resume_note measured under the department's full-month
 * rule — and the officers' Open-Ended Leave Digest, listing two leaves with
 * no end date that began more than six months ago. The capture asserts the
 * officer copy went out too, and that neither email names a leave's type.
 *
 * Back in settings, "Members may ask for leave" is switched on, the Captain
 * position is ticked under Who decides and Any one approver stays the rule;
 * the final PUT carries all of it. Then the viewer becomes a member, Jamie
 * Novak, with no permissions, on Leave Requests (/members/leave-requests):
 * Ask for leave, Kind of leave Military, a First day and Last day, Send
 * request. The capture asserts the POST /users/leave-requests body, and the
 * request appears under Your requests as Pending.
 *
 * Every GET the signIn fixtures' catch-all answers with `{}` is recorded and
 * fails the capture. Every name is invented, every link on screen is the
 * `.invalid` decoy origin, and every date shown has a two-digit day.
 */

const SETTINGS_PATH = '/api/v1/users/leaves-of-absence/settings';
const REQUESTS_BASE = '/api/v1/users/leave-requests';
const iso = (d: Date) => d.toISOString();

/** The first day from today on which every date this short shows has a two-digit day. */
function startOffset(): number {
  for (let offset = 0; offset < 60; offset += 1) {
    if ([0, 10, 24, 52].every((n) => zoneDay(offset + n).getUTCDate() >= 10)) return offset;
  }
  throw new Error('no day found');
}
/** The day nearest `offset` (moving later) with a two-digit day. */
function twoDigit(offset: number): Date {
  for (let n = offset; n < offset + 12; n += 1) {
    if (zoneDay(n).getUTCDate() >= 10) return zoneDay(n);
  }
  throw new Error('no two-digit day');
}
const D = startOffset();
const TODAY = zoneDay(D);
const NOW = zoned(TODAY, 8, 10);
const REMIND_DAYS = 10;
const LEAVE_START = twoDigit(D - 70);
const LEAVE_END = zoneDay(D + REMIND_DAYS);
const OPEN_ENDED = [
  { name: 'Casey Whitfield', start: dayKey(twoDigit(D - 300)) },
  { name: 'Dana Okafor', start: dayKey(twoDigit(D - 220)) },
];
const ASK_START = zoneDay(D + 24);
const ASK_END = zoneDay(D + 52);

const OFFICER = { id: TEST_USER.id, name: `${TEST_USER.first_name} ${TEST_USER.last_name}`, email: TEST_USER.email };
const RETURNING = { id: 'u-morgan-ellis', name: 'Morgan Ellis', email: 'morgan.ellis@example.com' };
const MEMBER = { id: 'u-jamie-novak', first: 'Jamie', last: 'Novak', email: 'jamie.novak@example.com' };
const MEMBER_NAME = `${MEMBER.first} ${MEMBER.last}`;
const REQUEST_ID = 'lvr-8fa-0001';

const POSITIONS = [
  { id: 'pos-captain', name: 'Captain', holder_count: 2 },
  { id: 'pos-chief', name: 'Chief', holder_count: 1 },
  { id: 'pos-lieutenant', name: 'Lieutenant', holder_count: 3 },
  { id: 'pos-training-officer', name: 'Training Officer', holder_count: 1 },
];

/** LeaveOfAbsenceSettings' defaults (backend/app/schemas/leave_of_absence.py). */
const DEFAULT_SETTINGS = {
  end_reminder_days: 7,
  end_reminder_copy_officers: true,
  requests_enabled: false,
  request_approver_position_ids: [] as string[],
  request_decision_rule: 'any',
  request_escalation_days: 21,
};

const state = {
  viewer: 'officer' as 'officer' | 'member',
  settings: { ...DEFAULT_SETTINGS },
  puts: [] as Record<string, unknown>[],
  created: [] as Record<string, unknown>[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

interface Rendered {
  to: string[];
  subject: string;
  html_body: string;
  text_body: string;
}
interface Sent {
  reminded: number;
  reminders: Rendered[];
  digested: number;
  digest: Rendered[];
}

/** leave_emails.py: what the two daily leave tasks send today. */
function leaveEmails(): Sent {
  const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
  const script = join(VIDEO_ROOT, 'shorts', '8fa-leave-reminders', 'leave_emails.py');
  const args = {
    link: SHOWN_ORIGIN,
    org_name: PROFILE.name,
    zone: ZONE,
    today: dayKey(TODAY),
    rule: 'full_month',
    settings: { ...DEFAULT_SETTINGS, end_reminder_days: REMIND_DAYS },
    member: RETURNING,
    leave: { start: dayKey(LEAVE_START), end: dayKey(LEAVE_END) },
    officer: OFFICER,
    open_ended: OPEN_ENDED,
  };
  const run = spawnSync(python, ['-I', script, JSON.stringify(args)], { encoding: 'utf8', timeout: 120_000 });
  if (run.status !== 0) throw new Error(`leave_emails.py did not run: ${run.stderr}`);
  return JSON.parse(run.stdout) as Sent;
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * The email as a phone shows it: the backend's document, with a plain message
 * header (subject, from, to) at the top of its body. Links do not navigate.
 */
function inbox(mail: Rendered, to: { name: string; email: string }, received: string): string {
  const header =
    '<section aria-label="Message headers" style="background:#ffffff;border-bottom:1px solid #d1d5db;' +
    "padding:14px 16px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#475569;font-size:13px;\">" +
    `<h1 style="margin:0 0 8px 0;font-size:17px;line-height:1.3;color:#0f172a;">${escape(mail.subject)}</h1>` +
    `<p style="margin:2px 0;"><strong>From:</strong> ${PROFILE.name} &lt;no-reply@oakville-fire.example.org&gt;</p>` +
    `<p style="margin:2px 0;"><strong>To:</strong> ${to.name} &lt;${to.email}&gt;</p>` +
    `<p style="margin:2px 0;"><strong>Received:</strong> ${received}</p></section>` +
    "<script>document.addEventListener('click',(e)=>{if(e.target.closest('a'))e.preventDefault();});</script>";
  const html = mail.html_body.replace(/<body([^>]*)>/, (m) => `${m}${header}`);
  if (html === mail.html_body) throw new Error('the email has no <body> to put the header in');
  return html;
}

/** LeaveRequestResponse for the member's request, as the member reads it. */
function request(body: Record<string, unknown>) {
  return {
    id: REQUEST_ID,
    user_id: MEMBER.id,
    member_name: MEMBER_NAME,
    leave_type: body.leave_type,
    start_date: body.start_date,
    end_date: body.end_date ?? null,
    reason: body.reason ?? null,
    status: 'pending',
    decision_rule: 'any',
    created_at: iso(NOW),
    decided_at: null,
    decided_by_name: null,
    leave_id: null,
    extends_leave: null,
    awaiting: null,
    proposal: null,
    messages: [],
    vote_round: 1,
    votes: [],
    approvals: 0,
    denials: 0,
    approver_count: 2,
    approvals_needed: 1,
    routed_to_chief: false,
    can_vote: false,
    can_ask: false,
    can_answer: false,
    can_respond_to_changes: false,
    my_vote: null,
  };
}

function me() {
  if (state.viewer === 'officer') return TEST_USER;
  return {
    ...TEST_USER,
    id: MEMBER.id,
    username: 'jnovak',
    email: MEMBER.email,
    first_name: MEMBER.first,
    last_name: MEMBER.last,
    permissions: [],
  };
}

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page, reminder: Rendered, digest: Rendered) {
  await page.route('**/leave-email/reminder', (route) =>
    route.fulfill({ contentType: 'text/html', body: inbox(reminder, RETURNING, 'today, 7:20 AM') })
  );
  await page.route('**/leave-email/digest', (route) =>
    route.fulfill({ contentType: 'text/html', body: inbox(digest, OFFICER, 'today, 7:25 AM') })
  );
  await page.route('**/api/v1/auth/me', (route) => json(route, me()));
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'training'], module_settings: {} })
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
  await page.route('**/api/v1/users/leaves-of-absence/me', (route) => json(route, []));
  await page.route(
    (url) => url.pathname === SETTINGS_PATH,
    async (route) => {
      const req = route.request();
      if (req.method() === 'PUT') {
        const body = req.postDataJSON() as typeof DEFAULT_SETTINGS;
        state.puts.push(body);
        state.settings = { ...body };
      }
      return json(route, { ...state.settings, available_positions: POSITIONS });
    }
  );
  await page.route(
    (url) => url.pathname === REQUESTS_BASE || url.pathname.startsWith(`${REQUESTS_BASE}/`),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname.slice(REQUESTS_BASE.length).replace(/^\//, '');
      const method = req.method();
      const member = state.viewer === 'member';

      if (path === 'config' && method === 'GET')
        return json(route, { requests_enabled: state.settings.requests_enabled });
      if (path === 'summary' && method === 'GET') {
        return json(route, { requests_enabled: state.settings.requests_enabled, to_decide: 0, waiting_on_me: 0 });
      }
      if (path === 'me' && method === 'GET') {
        return json(route, member ? state.created.map((body) => request(body)) : []);
      }
      if (path === '' && method === 'GET') return json(route, []);
      if (path === 'covers' && method === 'GET') {
        return json(route, { covers: [], approvers: [], stand_ins: [], suggested: [], today: dayKey(TODAY) });
      }
      if (path === '' && method === 'POST' && member) {
        const body = req.postDataJSON() as Record<string, unknown>;
        state.created.push(body);
        return json(route, request(body), 201);
      }
      if (method === 'GET') state.unmocked.add(`GET ${url.pathname}`);
      return json(route, { detail: 'Not found' }, 404);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8fa-leave-reminders', async ({ page }) => {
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

  // The emails, as the backend builds them.
  const sent = leaveEmails();
  const endLabel = new Date(`${dayKey(LEAVE_END)}T00:00:00Z`).toLocaleString('en-US', {
    month: 'long',
    day: '2-digit',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const endMonth = new Date(`${dayKey(LEAVE_END)}T00:00:00Z`).toLocaleString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const nextMonth = new Date(Date.UTC(LEAVE_END.getUTCFullYear(), LEAVE_END.getUTCMonth() + 1, 1)).toLocaleString(
    'en-US',
    { month: 'long', year: 'numeric', timeZone: 'UTC' }
  );
  const resume =
    `Under the department's rule ${endMonth} is excused in full, so your training requirements ` +
    `apply again from ${nextMonth}.`;
  // send_leave_ending_reminders takes leaves ending from today to today + the setting.
  expect((LEAVE_END.getTime() - TODAY.getTime()) / 86_400_000).toBe(REMIND_DAYS);
  expect(sent.reminded).toBe(1);
  expect(sent.reminders.map((m) => m.to)).toEqual([[RETURNING.email], [OFFICER.email]]);
  const [reminder, officerCopy] = sent.reminders;
  if (!reminder || !officerCopy) throw new Error('the reminder was not sent');
  expect(reminder.subject).toBe(`Your leave of absence ends ${endLabel}`);
  expect(reminder.text_body).toContain(resume);
  expect(reminder.html_body).toContain(`href="${SHOWN_ORIGIN}/training/my-training"`);
  expect(officerCopy.subject).toBe(`Leave ending: ${RETURNING.name}, ${endLabel}`);
  expect(sent.digested).toBe(1);
  const [digest] = sent.digest;
  if (!digest) throw new Error('the digest was not sent');
  expect(digest.to).toEqual([OFFICER.email]);
  expect(digest.subject).toBe('Open-ended leaves to review (2)');
  for (const leave of OPEN_ENDED) {
    const since = new Date(`${leave.start}T00:00:00Z`).toLocaleString('en-US', {
      month: 'long',
      day: '2-digit',
      year: 'numeric',
      timeZone: 'UTC',
    });
    expect(digest.text_body).toContain(`- ${leave.name}, since ${since}`);
    // send_open_ended_leave_digest lists a leave once it has run six months.
    const sixMonthsAgo = new Date(Date.UTC(TODAY.getUTCFullYear(), TODAY.getUTCMonth() - 6, TODAY.getUTCDate()));
    expect(leave.start <= dayKey(sixMonthsAgo)).toBe(true);
  }
  for (const mail of [reminder, officerCopy, digest]) expect(mail.html_body).not.toContain('localhost');

  await page.clock.setFixedTime(NOW);
  await prepare(page);
  await signIn(page);
  await mock(page, reminder, digest);
  await page.goto('/members/admin/settings/leave');

  const main = page.getByRole('main');
  const days = main.getByRole('spinbutton', { name: 'Remind the member this many days ahead' });
  const copy = main.getByRole('switch', { name: 'Copy the officers who manage leave' });
  const requests = main.getByRole('switch', { name: 'Members may ask for leave' });
  await expect(days).toHaveValue('7');
  await settle(page);

  await recordShots(page, '8fa-leave-reminders', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: 'Leave of Absence' }).first()).toBeVisible();
      await centre(page, days);
      await page.waitForTimeout(1500);
      await tap(page, days);
      await days.fill(String(REMIND_DAYS));
      await expect(days).toHaveValue('10');
      await expect.poll(() => state.puts.length).toBe(1);
      expect(state.puts[0]).toEqual({ ...DEFAULT_SETTINGS, end_reminder_days: REMIND_DAYS });
      await page.waitForTimeout(800);
    });

    await shot(
      'copy',
      async () => {
        await centre(page, copy);
        await expect(copy).toHaveAttribute('aria-checked', 'true');
        await expect(
          main.getByText('Everyone who can record leave is told the same day which member is returning.')
        ).toBeVisible();
        await page.waitForTimeout(2500);
      },
      async () => {
        await page.goto('/leave-email/reminder');
        await page.getByRole('region', { name: 'Message headers' }).waitFor();
        await settle(page);
      }
    );

    await shot(
      'email',
      async () => {
        const headers = page.getByRole('region', { name: 'Message headers' });
        await expect(headers.getByRole('heading', { name: reminder.subject })).toBeVisible();
        await page.waitForTimeout(1200);
        const note = page.getByText(/is excused in full, so your/).last();
        await centre(page, note);
        await page.waitForTimeout(2500);
        await expect(page.getByRole('link', { name: 'Open My Training' })).toBeVisible();
      },
      async () => {
        await page.goto('/leave-email/digest');
        await page.getByRole('region', { name: 'Message headers' }).waitFor();
        await settle(page);
      }
    );

    await shot(
      'digest',
      async () => {
        const headers = page.getByRole('region', { name: 'Message headers' });
        await expect(headers.getByRole('heading', { name: digest.subject })).toBeVisible();
        await page.waitForTimeout(1500);
        const list = page.getByText(OPEN_ENDED[1]?.name ?? '').last();
        await centre(page, list);
        await page.waitForTimeout(2500);
      },
      async () => {
        await page.goto('/members/admin/settings/leave');
        await expect(days).toHaveValue('10');
        await settle(page);
      }
    );

    await shot(
      'requests',
      async () => {
        await centre(page, requests);
        await page.waitForTimeout(300);
        await tap(page, requests);
        await expect(requests).toHaveAttribute('aria-checked', 'true');
        const captain = main.getByRole('checkbox', { name: /^Captain/ });
        await centre(page, captain);
        await page.waitForTimeout(300);
        await tap(page, captain);
        await expect(captain).toBeChecked();
        const any = main.getByRole('radio', { name: /Any one approver/ });
        await expect(any).toBeChecked();
        await centre(page, any);
        await expect.poll(() => state.puts.length).toBe(3);
        expect(state.puts[2]).toEqual({
          ...DEFAULT_SETTINGS,
          end_reminder_days: REMIND_DAYS,
          requests_enabled: true,
          request_approver_position_ids: ['pos-captain'],
        });
        await page.waitForTimeout(500);
      },
      async () => {
        state.viewer = 'member';
        await page.goto('/members/leave-requests');
        await main.getByRole('heading', { name: 'Ask for leave' }).waitFor();
        await settle(page);
      }
    );

    await shot('ask', async () => {
      const kind = main.getByRole('combobox', { name: 'Kind of leave' });
      await centre(page, kind);
      await page.waitForTimeout(400);
      await choose(page, kind, 'military');
      const first = main.getByLabel('First day', { exact: true });
      await tap(page, first);
      await first.fill(dayKey(ASK_START));
      const last = main.getByLabel('Last day', { exact: true });
      await tap(page, last);
      await last.fill(dayKey(ASK_END));
      const send = main.getByRole('button', { name: 'Send request' });
      await centre(page, send);
      await tap(page, send);
      await expect.poll(() => state.created.length).toBe(1);
      expect(state.created[0]).toEqual({
        leave_type: 'military',
        start_date: dayKey(ASK_START),
        end_date: dayKey(ASK_END),
      });
    });

    await shot('sent', async () => {
      const mine = main.getByRole('listitem').filter({ hasText: 'Military:' });
      await expect(mine.getByText('Pending', { exact: true })).toBeVisible();
      await expect(mine.getByText('The first approver to answer decides.', { exact: true })).toBeVisible();
      await centre(page, mine);
      await page.waitForTimeout(2500);
    });
  });

  expect(state.writes).toEqual([
    `PUT ${SETTINGS_PATH}`,
    `PUT ${SETTINGS_PATH}`,
    `PUT ${SETTINGS_PATH}`,
    `POST ${REQUESTS_BASE}`,
  ]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
