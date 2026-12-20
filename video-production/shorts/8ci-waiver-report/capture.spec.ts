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
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8CI — "Every Waiver Request in One Report", on a phone, for a
 * training officer (training.manage).
 *
 * Training Administration › Records › Waiver Report
 * (/training/admin?page=records&tab=waiver-report, AttendanceWaiverReportPage):
 * eight training-session waiver requests, latest session first, each row the
 * member, the session, its date and start, the status badge, when it was
 * asked and who decided it and when. Session from is set 30 days back and
 * Status to Denied; the report's last GET is asserted to carry exactly
 * date_from and status=denied, and the list narrows to the two denied
 * requests inside the range (a third, older one is left out). The count line
 * says the reason and category stay on each request: the row carries neither
 * (AttendanceWaiverReport._row in backend/app/services/attendance_waiver_report.py).
 * Export CSV is asserted to GET /report/export with the same two filters and
 * to download a file.
 *
 * The audit lines (each page read, each export) are what
 * AttendanceWaiverReport.page and begin_export do. Every GET that reaches the
 * fixtures' catch-all (which answers `{}`) is recorded and fails the capture.
 * Every name is invented.
 */

const iso = (d: Date) => d.toISOString();
const TODAY = zoneDay(0);
const MORNING = zoned(TODAY, 9, 0);
const BASE = '/api/v1/training/waivers/requests';
const OFFICER = { id: TEST_USER.id, name: `${TEST_USER.first_name} ${TEST_USER.last_name}` };
const CHIEF = { id: 'u-chief', name: 'Dana Whitfield' };
const FROM = dayKey(zoneDay(-30));

type Status = 'pending' | 'approved' | 'denied' | 'withdrawn' | 'voided' | 'expired';

function row(
  id: string,
  member: string,
  title: string,
  sessionOffset: number,
  status: Status,
  askedOffset: number,
  decided?: { by: { id: string; name: string }; offset: number; chief?: boolean }
) {
  const day = zoneDay(sessionOffset);
  return {
    id,
    user_id: `u-${id}`,
    member_name: member,
    event_title: title,
    event_start: iso(zoned(day, 19, 0)),
    session_date: dayKey(day),
    status,
    chief_override: decided?.chief ?? false,
    submitted_at: iso(zoned(zoneDay(askedOffset), 18, 12)),
    decided_at: decided ? iso(zoned(zoneDay(decided.offset), 8, 40)) : null,
    decided_by_name: decided ? decided.by.name : null,
  };
}

// The order the server returns: session date, then start, latest first.
const ROWS = [
  row('r1', 'Sam Member', 'Company Drill', 5, 'pending', -1),
  row('r2', 'Jordan Reyes', 'Company Drill', 5, 'approved', -3, { by: OFFICER, offset: -2 }),
  row('r3', 'Priya Natarajan', 'Ladder Operations', -2, 'denied', -6, { by: OFFICER, offset: -5 }),
  row('r4', 'Morgan Lee', 'Ladder Operations', -2, 'withdrawn', -7),
  row('r5', 'Casey Ortiz', 'Hose Advancement', -9, 'approved', -12, { by: CHIEF, offset: -10, chief: true }),
  row('r6', 'Sam Member', 'Hose Advancement', -9, 'denied', -13, { by: OFFICER, offset: -11 }),
  row('r7', 'Riley Brooks', 'Hazmat Refresher', -40, 'denied', -44, { by: OFFICER, offset: -43 }),
  row('r8', 'Taylor Kim', 'Hazmat Refresher', -40, 'approved', -45, { by: OFFICER, offset: -42 }),
];

const state = {
  reports: [] as Record<string, string>[],
  exports: [] as Record<string, string>[],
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

async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'training'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  // The Overview the hub opens on, and Submissions to Review, which Records
  // opens on before Waiver Report is picked.
  await page.route('**/api/v1/training/dashboard-summary**', (route) =>
    json(route, {
      widget_metadata: {},
      stats: {
        total_members: 25,
        tracked_members: 25,
        active_requirements: 6,
        active_courses: 18,
        training_sessions: 12,
        active_programs: 2,
        graded_members: 25,
        not_applicable_members: 0,
        compliant_members: 23,
        compliance_percentage: 92,
        expiring_count: 0,
        completions_last_30_days: 31,
        total_hours_this_year: 1184,
        average_hours_per_member: 47.4,
      },
      expirations: [],
      recent_completions: [],
      requirements: [],
      members_needing_intervention: [],
      upcoming_session_capacity: [],
      pending_validation: { count: 0 },
      requirements_at_risk: [],
    })
  );
  await page.route('**/api/v1/training/submissions/config**', (route) =>
    json(route, {
      id: 'src-1',
      organization_id: 'org-1',
      require_approval: true,
      approval_deadline_days: 14,
      notify_officer_on_submit: true,
      notify_member_on_decision: true,
      field_config: {},
      allowed_training_types: null,
      max_hours_per_submission: null,
      member_instructions: null,
      created_at: iso(zoned(zoneDay(-300), 9, 0)),
      updated_at: iso(zoned(zoneDay(-300), 9, 0)),
    })
  );
  await page.route('**/api/v1/training/submissions/pending/count', (route) => json(route, { pending_count: 0 }));
  await page.route('**/api/v1/training/submissions/pending', (route) => json(route, []));
  await page.route('**/api/v1/admin-hub/training/summary**', (route) =>
    json(route, {
      moduleKey: 'training',
      generatedAt: iso(MORNING),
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
      const path = url.pathname.slice(BASE.length).replace(/^\//, '');
      const q = params(url);
      if (req.method() === 'GET' && path === 'attention') return json(route, { decides: true, pending: 1 });
      if (req.method() === 'GET' && path === '') {
        const pending = ROWS.filter((r) => r.status === 'pending');
        return json(route, { items: [], total: pending.length, skip: 0, limit: Number(q.limit ?? 50) });
      }
      if (req.method() === 'GET' && path === 'report') {
        state.reports.push(q);
        const all = matching(q);
        const skip = Number(q.skip ?? 0);
        const limit = Number(q.limit ?? 50);
        return json(route, { items: all.slice(skip, skip + limit), total: all.length, skip, limit });
      }
      if (req.method() === 'GET' && path === 'report/export') {
        state.exports.push(q);
        const lines = [
          'Member,Session,Session date,Session start,Status,Submitted,Decided by,Decided',
          ...matching(q).map((r) => `${r.member_name},${r.event_title},${r.session_date},,Denied,,,`),
        ];
        return route.fulfill({
          status: 200,
          contentType: 'text/csv; charset=utf-8',
          headers: { 'Content-Disposition': 'attachment; filename=training_waiver_requests.csv' },
          body: `${lines.join('\n')}\n`,
        });
      }
      if (req.method() === 'GET') state.unmocked.add(`GET ${url.pathname}`);
      return json(route, { detail: 'Not found' }, 404);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ci-waiver-report', async ({ page }) => {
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
  await signIn(page, { permissions: ['training.view', 'training.manage'] });
  await mock(page);
  await page.goto('/training/admin');

  const main = page.getByRole('main');
  const records = main.getByRole('tab', { name: /^Records/ });
  await records.waitFor();
  await settle(page);

  const list = main.locator('ul.card');
  const item = (text: string) => list.getByRole('listitem').filter({ hasText: text });

  await recordShots(page, '8ci-waiver-report', async (shot) => {
    await shot('hook', async () => {
      await centre(page, records);
      await page.waitForTimeout(700);
      await tap(page, records);
      const report = main.getByRole('tab', { name: 'Waiver Report', exact: true });
      await report.scrollIntoViewIfNeeded();
      await page.waitForTimeout(500);
      await tap(page, report);
      await expect(page).toHaveURL(/page=records&tab=waiver-report/);
      await expect(main.getByText('8 requests.', { exact: false })).toBeVisible();
      await centre(page, main.getByText('Session from', { exact: true }));
      await page.waitForTimeout(600);
    });

    await shot('rows', async () => {
      expect(state.reports.at(-1)).toEqual({ skip: '0', limit: '50' });
      await expect(list.getByRole('listitem').first()).toContainText('Sam Member');
      const decided = item('Jordan Reyes');
      await expect(decided).toContainText('Approved');
      await expect(decided).toContainText(`by ${OFFICER.name}`);
      await expect(item('Casey Ortiz')).toContainText('Approved (Chief override)');
      await centre(page, list.getByRole('listitem').nth(1));
      await page.waitForTimeout(1500);
      await centre(page, item('Casey Ortiz'));
      await page.waitForTimeout(1200);
    });

    await shot('filter', async () => {
      const from = main.getByLabel('Session from', { exact: true });
      await centre(page, from);
      await tap(page, from);
      await from.fill(FROM);
      // Otherwise the field keeps its focus ring and the year stays highlighted.
      await from.blur();
      await page.waitForTimeout(700);
      const status = main.getByLabel('Status', { exact: true });
      await choose(page, status, 'denied');
      await expect(main.getByText('2 requests.', { exact: false })).toBeVisible();
      expect(state.reports.at(-1)).toEqual({ date_from: FROM, status: 'denied', skip: '0', limit: '50' });
      await expect(list.getByRole('listitem')).toHaveCount(2);
      await expect(item('Riley Brooks')).toHaveCount(0);
      await centre(page, list);
      await page.waitForTimeout(800);
    });

    await shot('private', async () => {
      const note = main.getByText('2 requests. The reason and category stay on each request.', { exact: true });
      await centre(page, note);
      await page.waitForTimeout(1500);
    });

    await shot('export', async () => {
      const exportButton = main.getByRole('button', { name: 'Export CSV' });
      await centre(page, exportButton);
      await page.waitForTimeout(600);
      const download = page.waitForEvent('download');
      await tap(page, exportButton);
      const file = await download;
      expect(file.suggestedFilename()).toBe('session-waiver-requests.csv');
      expect(state.exports).toEqual([{ date_from: FROM, status: 'denied' }]);
      await page.waitForTimeout(1500);
    });
  });

  expect([...state.unmocked]).toEqual([]);
});
