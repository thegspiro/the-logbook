import { readFile } from 'node:fs/promises';

import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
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
import { mockPastMeetings } from '../../lib/pastMeetings';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8DA — "Every Meeting Waiver in One Report", on a phone, for an
 * officer who manages meetings (meetings.manage).
 *
 * Meeting Attendance (/minutes/attendance, AttendanceDashboardPage) carries
 * Waiver requests (the deciders' queue), Waiver report and Waiver settings in
 * its header. Waiver report opens /minutes/attendance/waiver-report
 * (MeetingWaiverReportPage, the shared AttendanceWaiverReportPage bound to the
 * meeting workflow): "Waiver request report", eight business-meeting
 * requests, latest meeting first, each row the member, the meeting, its date
 * and start, the status badge, when it was asked and who decided it and when.
 * The first read is asserted to be GET /meetings/waiver-requests/report with
 * only skip and limit; the count line says the reason and category stay on
 * each request, and the rows carry neither (AttendanceWaiverReport._row in
 * backend/app/services/attendance_waiver_report.py).
 *
 * Meeting from is set 64 days back and Status to Approved; the last read is
 * asserted to carry exactly date_from and status=approved, and the list
 * narrows to the three approvals in range, one of them the Chief's override.
 * Export CSV is asserted to GET /report/export with the same two filters (no
 * paging) and the browser to save meeting-waiver-requests.csv holding exactly
 * the bytes served. Those bytes are laid out as export_chunks writes them:
 * CSV_COLUMNS, then each row's member, meeting, date, start, status label,
 * submitted, decided by and decided, times as "%Y-%m-%d %H:%M" on the
 * department's clock (Central here), lines ending CRLF as Python's csv module
 * ends them. The viewer drawn over the app stands in for a phone's file viewer
 * and shows those lines.
 *
 * The audit line is what AttendanceWaiverReport.page and begin_export do.
 * The report makes no writes; its reads are what is asserted. Every GET that
 * reaches the fixtures' catch-all (which answers `{}`) is recorded and fails
 * the capture. Every name is invented.
 */

const iso = (d: Date) => d.toISOString();
const TODAY = zoneDay(0);
const MORNING = zoned(TODAY, 9, 0);
const BASE = '/api/v1/meetings/waiver-requests';
const SECRETARY = 'Robin Ellis';
const CHIEF = 'Casey Moreno';
const MONTHLY = 'Monthly Business Meeting';
const SPECIAL = 'Special Meeting';
const FROM = dayKey(zoneDay(-64));
const FILE = 'meeting-waiver-requests.csv';

/** The most recent Tuesday before today, as a day offset. */
function lastTuesday(): number {
  for (let offset = -1; offset > -8; offset -= 1) {
    if (zoneDay(offset).getUTCDay() === 2) return offset;
  }
  throw new Error('no Tuesday in the last week');
}
const T = lastTuesday();

type Status = 'pending' | 'approved' | 'denied' | 'withdrawn' | 'voided' | 'expired';
const LABELS: Record<Status, string> = {
  pending: 'Pending',
  approved: 'Approved',
  denied: 'Denied',
  withdrawn: 'Withdrawn',
  voided: 'Voided',
  expired: 'Expired',
};

interface Row {
  id: string;
  user_id: string;
  member_name: string;
  event_title: string;
  event_start: string;
  session_date: string;
  status: Status;
  chief_override: boolean;
  submitted_at: string;
  decided_at: string | null;
  decided_by_name: string | null;
}

function row(
  id: string,
  member: string,
  title: string,
  meetingOffset: number,
  status: Status,
  askedOffset: number,
  decided?: { by: string; offset: number; chief?: boolean }
): Row {
  const day = zoneDay(meetingOffset);
  return {
    id,
    user_id: `u-${member.toLowerCase().replace(/\s+/g, '-')}`,
    member_name: member,
    event_title: title,
    event_start: iso(zoned(day, 19, 0)),
    session_date: dayKey(day),
    status,
    chief_override: decided?.chief ?? false,
    submitted_at: iso(zoned(zoneDay(askedOffset), 20, 14)),
    decided_at: decided ? iso(zoned(zoneDay(decided.offset), 8, 40)) : null,
    decided_by_name: decided ? decided.by : null,
  };
}

// The order the server returns: meeting date, then start, latest first.
const ROWS: Row[] = [
  row('m1', 'Sam Okafor', MONTHLY, T + 28, 'pending', -1),
  row('m2', 'Jordan Reyes', MONTHLY, T, 'approved', T - 6, { by: SECRETARY, offset: T - 5 }),
  row('m3', 'Priya Natarajan', MONTHLY, T, 'denied', T - 4, { by: SECRETARY, offset: T - 3 }),
  row('m4', 'Dana Whitfield', SPECIAL, T - 12, 'approved', T - 16, { by: CHIEF, offset: T - 13, chief: true }),
  row('m5', 'Morgan Lee', MONTHLY, T - 28, 'withdrawn', T - 33),
  row('m6', 'Jordan Reyes', MONTHLY, T - 56, 'approved', T - 61, { by: SECRETARY, offset: T - 60 }),
  row('m7', 'Avery Brooks', MONTHLY, T - 84, 'expired', T - 86),
  row('m8', 'Priya Natarajan', MONTHLY, T - 112, 'approved', T - 117, { by: SECRETARY, offset: T - 116 }),
];

const state = {
  reports: [] as Record<string, string>[],
  exports: [] as Record<string, string>[],
  body: '',
  unmocked: new Set<string>(),
};

const params = (url: URL) => Object.fromEntries(url.searchParams.entries());

function matching(q: Record<string, string>) {
  return ROWS.filter(
    (r) =>
      (!q.date_from || r.session_date >= q.date_from) &&
      (!q.date_to || r.session_date <= q.date_to) &&
      (!q.status || r.status === q.status)
  );
}

/** A UTC instant as export_chunks writes it: "%Y-%m-%d %H:%M" on the department's clock. */
function local(value: string | null): string {
  if (!value) return '';
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(value))
      .map((p) => [p.type, p.value])
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

/** The file export_chunks streams; none of these values needs quoting. */
function csv(rows: Row[]): string {
  const lines = [
    ['Member', 'Session', 'Session date', 'Session start', 'Status', 'Submitted', 'Decided by', 'Decided'],
    ...rows.map((r) => [
      r.member_name,
      r.event_title,
      r.session_date,
      local(r.event_start),
      r.status === 'approved' && r.chief_override ? 'Approved (Chief override)' : LABELS[r.status],
      local(r.submitted_at),
      r.decided_by_name ?? '',
      local(r.decided_at),
    ]),
  ];
  return lines.map((l) => `${l.join(',')}\r\n`).join('');
}

const member = (name: string, pct: number, attended: number, waived: number, absent: number) => ({
  user_id: `u-${name.toLowerCase().replace(/\s+/g, '-')}`,
  name,
  membership_tier: 'active',
  tier_name: 'Active',
  hire_date: '2019-04-01',
  attendance_pct: pct,
  meetings_attended: attended,
  meetings_waived: waived,
  meetings_on_leave: 0,
  meetings_absent: absent,
  total_meetings: 12,
  eligible_meetings: attended + absent,
  voting_eligible: pct >= 50,
  voting_blocked_reason: pct >= 50 ? null : 'Attended under 50% of meetings',
});

async function mock(page: Page) {
  await mockPastMeetings(page, { pending: [], members: [], confirmed: [] });
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'minutes'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/auth/me', (route) =>
    json(route, { ...TEST_USER, timezone: ZONE, permissions: ['meetings.view', 'meetings.manage'] })
  );
  await page.route('**/api/v1/meetings/attendance/dashboard**', (route) =>
    json(route, {
      generated_at: iso(MORNING),
      period_months: 12,
      meeting_type_filter: null,
      total_meetings_in_period: 12,
      members: [
        member('Avery Brooks', 42, 5, 0, 7),
        member('Dana Whitfield', 91, 10, 1, 1),
        member('Jordan Reyes', 100, 10, 2, 0),
      ],
      summary: { total_members: 3, avg_attendance_pct: 78, voting_eligible_count: 2, voting_blocked_by_attendance: 1 },
    })
  );
  await page.route(
    (url) => url.pathname === BASE || url.pathname.startsWith(`${BASE}/`),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname.slice(BASE.length).replace(/^\//, '');
      const q = params(url);
      if (req.method() === 'GET' && path === 'attention') return json(route, { decides: true, pending: 1 });
      if (req.method() === 'GET' && path === 'report') {
        state.reports.push(q);
        const all = matching(q);
        const skip = Number(q.skip ?? 0);
        const limit = Number(q.limit ?? 50);
        return json(route, { items: all.slice(skip, skip + limit), total: all.length, skip, limit });
      }
      if (req.method() === 'GET' && path === 'report/export') {
        state.exports.push(q);
        state.body = csv(matching(q));
        return route.fulfill({
          status: 200,
          contentType: 'text/csv; charset=utf-8',
          headers: {
            'Content-Disposition': 'attachment; filename=meeting_waiver_requests.csv',
            'Cache-Control': 'no-store',
          },
          body: state.body,
        });
      }
      if (req.method() === 'GET') state.unmocked.add(`GET ${url.pathname}`);
      return json(route, { detail: 'Not found' }, 404);
    }
  );
}

/** Show the file over the app, the way a phone's file viewer would: one block per line. */
async function openViewer(page: Page, file: string, text: string) {
  await page.evaluate(
    ({ file, text }) => {
      document.documentElement.style.overflow = 'hidden';
      document.documentElement.style.scrollbarGutter = 'auto';
      const shell = document.createElement('div');
      shell.id = 'video-file-viewer';
      shell.style.cssText =
        'position:fixed;inset:0;z-index:2147483000;background:#1e1f22;display:flex;flex-direction:column;' +
        'opacity:0;transition:opacity .3s ease-out;font-family:Inter,"DejaVu Sans",system-ui,sans-serif';
      const top = document.createElement('div');
      top.style.cssText =
        'height:48px;flex:0 0 48px;background:#2b2d31;color:#e8eaed;display:flex;align-items:center;' +
        'padding:0 14px;box-shadow:0 1px 4px rgba(0,0,0,.5);font-size:14px';
      top.textContent = file;
      const body = document.createElement('div');
      body.style.cssText = 'flex:1;overflow:hidden;padding:12px 12px 0';
      text
        .split('\r\n')
        .filter((line) => line !== '')
        .forEach((line, i) => {
          const block = document.createElement('div');
          block.textContent = line;
          block.style.cssText =
            'color:' +
            (i === 0 ? '#9cdcfe' : '#d4d4d4') +
            ';font:12px/1.5 "DejaVu Sans Mono",ui-monospace,monospace;white-space:pre-wrap;' +
            'overflow-wrap:anywhere;padding:6px 0;border-bottom:1px solid #34363b';
          body.appendChild(block);
        });
      shell.append(top, body);
      document.body.appendChild(shell);
      requestAnimationFrame(() => {
        shell.style.opacity = '1';
      });
    },
    { file, text }
  );
  await page.waitForTimeout(500);
}

async function closeViewer(page: Page) {
  await page.evaluate(() => {
    const shell = document.getElementById('video-file-viewer');
    if (!shell) return;
    shell.style.opacity = '0';
    setTimeout(() => {
      shell.remove();
      document.documentElement.style.overflow = '';
      document.documentElement.style.scrollbarGutter = '';
    }, 320);
  });
  await page.waitForTimeout(500);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8da-meeting-waiver-report', async ({ page }) => {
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
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await page.clock.setFixedTime(MORNING);
  await signIn(page, { permissions: ['meetings.view', 'meetings.manage'] });
  await mock(page);
  await page.goto('/minutes/attendance');

  const main = page.getByRole('main');
  await main.getByRole('heading', { name: 'Meeting Attendance' }).waitFor();
  const queueLink = main.getByRole('link', { name: 'Waiver requests', exact: true });
  const reportLink = main.getByRole('link', { name: 'Waiver report', exact: true });
  await expect(main.getByRole('link', { name: 'Waiver settings', exact: true })).toBeVisible();
  await settle(page);

  const list = main.locator('ul.card');
  const item = (text: string) => list.getByRole('listitem').filter({ hasText: text });

  await recordShots(page, '8da-meeting-waiver-report', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1500);
      await centre(page, queueLink);
      await page.waitForTimeout(2500);
      await expect(reportLink).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('rows', async () => {
      await tap(page, reportLink);
      await expect(page).toHaveURL(/\/minutes\/attendance\/waiver-report$/);
      await expect(main.getByRole('heading', { name: 'Waiver request report' })).toBeVisible();
      await expect(main.getByText('Every business meeting waiver request and what became of it')).toBeVisible();
      await expect(main.getByText('8 requests.', { exact: false })).toBeVisible();
      // React's development StrictMode runs the load effect twice.
      expect(state.reports.length).toBeGreaterThan(0);
      for (const q of state.reports) expect(q).toEqual({ skip: '0', limit: '50' });
      await expect(list.getByRole('listitem').first()).toContainText('Sam Okafor');
      await expect(list.getByRole('listitem').first()).toContainText('Pending');
      const decided = list.getByRole('listitem').nth(1);
      await expect(decided).toContainText('Jordan Reyes');
      await expect(decided).toContainText(`by ${SECRETARY}`);
      await page.waitForTimeout(800);
      await centre(page, decided);
      await page.waitForTimeout(1800);
      await centre(page, item('Dana Whitfield'));
      await page.waitForTimeout(1200);
    });

    await shot('private', async () => {
      const note = main.getByText('8 requests. The reason and category stay on each request.', { exact: true });
      await centre(page, note);
      await page.waitForTimeout(1500);
    });

    await shot('filter', async () => {
      const from = main.getByLabel('Meeting from', { exact: true });
      await expect(main.getByLabel('Meeting to', { exact: true })).toBeVisible();
      await centre(page, from);
      await tap(page, from);
      await from.fill(FROM);
      // Otherwise the field keeps its focus ring and the year stays highlighted.
      await from.blur();
      await page.waitForTimeout(700);
      const status = main.getByLabel('Status', { exact: true });
      await choose(page, status, 'approved');
      await expect(main.getByText('3 requests.', { exact: false })).toBeVisible();
      expect(state.reports.at(-1)).toEqual({ date_from: FROM, status: 'approved', skip: '0', limit: '50' });
      await expect(list.getByRole('listitem')).toHaveCount(3);
      await expect(item('Dana Whitfield')).toContainText('Approved (Chief override)');
      await expect(item('Priya Natarajan')).toHaveCount(0);
      await centre(page, list);
      await page.waitForTimeout(1000);
    });

    await shot('export', async () => {
      const exportButton = main.getByRole('button', { name: 'Export CSV' });
      await centre(page, exportButton);
      await page.waitForTimeout(500);
      const download = page.waitForEvent('download');
      await tap(page, exportButton);
      const file = await download;
      expect(file.suggestedFilename()).toBe(FILE);
      expect(state.exports).toEqual([{ date_from: FROM, status: 'approved' }]);
      const saved = await readFile(await file.path(), 'utf8');
      expect(saved).toBe(state.body);
      expect(saved.split('\r\n')[0]).toBe(
        'Member,Session,Session date,Session start,Status,Submitted,Decided by,Decided'
      );
      expect(saved).toContain(`Dana Whitfield,${SPECIAL},`);
      expect(saved).toContain(',Approved (Chief override),');
      expect(saved).not.toContain('Priya Natarajan');
      await page.waitForTimeout(600);
      await openViewer(page, FILE, saved);
      await page.waitForTimeout(2500);
    });

    await shot('audit', async () => {
      await page.waitForTimeout(1500);
      await closeViewer(page);
      await centre(page, main.getByText('3 requests.', { exact: false }));
      await page.waitForTimeout(1500);
    });
  });

  expect(state.exports).toHaveLength(1);
  expect([...state.unmocked]).toEqual([]);
});
