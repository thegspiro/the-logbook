import { expect, test, type Page, type Route } from '@playwright/test';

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
 * Short 8HW — "Adding a Compliance Task to a Grant", on a phone.
 *
 * An Awarded grant application with the two tasks the award created. On the
 * Compliance & Follow-Up tab, Add Task opens "Add Compliance Task": Task Type
 * Financial Report, a title, a due date three weeks out, priority High, and
 * Assigned To a current member (the picker leaves out one who has left, as
 * GrantDetailPage's isActiveAccount filter does). The POST
 * /grants/applications/{id}/compliance-tasks body is asserted exactly; the
 * stand-in server applies GrantService.create_compliance_task's rule
 * (assert_current_members: "Only current members can be chosen as the
 * assignee") and the schema's defaults (status pending, reminder 14 days
 * before). Mark Complete then sends PUT /grants/compliance-tasks/{id} with
 * status completed and the department's today, asserted exactly; the server
 * does what update_compliance_task does on a move into completed — the
 * "Compliance task completed: {title}" note — and the Activity Log shows it.
 *
 * The reminder line is grant_reminder_notifications: an open task's advance
 * reminder from reminder_days_before (14) days out and its due reminder on the
 * due date, to the assignee when active and able to open Grants & Fundraising,
 * else to the active fundraising.manage holders; completed and waived tasks
 * are never reminded.
 *
 * Every date is built inside the test from zoneDay(); the browser's clock is
 * fixed at 10 AM on the render day. Every name and figure is invented.
 */

const ORG = 'org-1';
const APP_ID = '00000000-0000-4000-8000-000000008201';
const NEW_TASK_ID = '00000000-0000-4000-8000-000000008213';
const PROGRAM = 'Station Generator Grant';
const AGENCY = 'Riverbend Community Foundation';
const ME = `${TEST_USER.first_name} ${TEST_USER.last_name}`;
const TITLE = 'Six-Month Financial Report';

const DANA = { id: '00000000-0000-4000-8000-000000000201', first: 'Dana', last: 'Whitfield', status: 'active' };
const RILEY = { id: '00000000-0000-4000-8000-000000000202', first: 'Riley', last: 'Okafor', status: 'probationary' };
const MORGAN = {
  id: '00000000-0000-4000-8000-000000000203',
  first: 'Morgan',
  last: 'Ellis',
  status: 'dropped_voluntary',
};
const MEMBERS = [DANA, RILEY, MORGAN];
const CURRENT = new Set(['active', 'probationary']);

function addDays(day: Date, days: number): Date {
  const next = new Date(day);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

/** formatDate() of a calendar date, as the task cards print it. */
const shown = (day: Date) => `${day.getUTCMonth() + 1}/${day.getUTCDate()}/${day.getUTCFullYear()}`;

type Wire = Record<string, unknown>;

function fixtures() {
  const today = zoneDay(0);
  const start = addDays(today, -30);
  // A year to the day, so the annual Performance Report #1 the award created
  // (start + 12 months, on or before the end date) falls on the end date.
  const end = new Date(Date.UTC(start.getUTCFullYear() + 1, start.getUTCMonth(), start.getUTCDate()));
  const stamp = (offset: number) => zoned(zoneDay(offset), 9, 0).toISOString();
  const application = {
    id: APP_ID,
    organizationId: ORG,
    opportunityId: null,
    grantProgramName: PROGRAM,
    grantAgency: AGENCY,
    applicationStatus: 'awarded',
    amountRequested: '36000.00',
    amountAwarded: '36000.00',
    matchAmount: null,
    matchSource: null,
    applicationDeadline: dayKey(zoneDay(-90)),
    submittedDate: dayKey(zoneDay(-95)),
    awardDate: dayKey(zoneDay(-35)),
    grantStartDate: dayKey(start),
    grantEndDate: dayKey(end),
    projectDescription: 'A standby generator for Station 2.',
    narrativeSummary: null,
    budgetSummary: null,
    keyContacts: null,
    federalAwardId: null,
    nfirsCompliant: null,
    performancePeriodMonths: 12,
    reportingFrequency: 'annual',
    nextReportDue: null,
    finalReportDue: null,
    assignedTo: null,
    priority: 'medium',
    linkedCampaignId: null,
    notes: null,
    createdBy: TEST_USER.id,
    createdAt: stamp(-100),
    updatedAt: stamp(-35),
  };
  const task = (n: number, fields: Wire): Wire => ({
    id: `00000000-0000-4000-8000-00000000821${n}`,
    applicationId: APP_ID,
    description: null,
    status: 'pending',
    priority: 'medium',
    reminderDaysBefore: 14,
    reportTemplate: null,
    submissionUrl: null,
    notes: null,
    completedDate: null,
    assignedTo: null,
    lastReminderSent: null,
    attachments: null,
    createdBy: TEST_USER.id,
    createdAt: stamp(-35),
    updatedAt: stamp(-35),
    ...fields,
  });
  const tasks = [
    task(1, {
      taskType: 'performance_report',
      title: 'Performance Report #1',
      description: 'Submit annual performance report to grantor.',
      dueDate: dayKey(end),
    }),
    task(2, {
      taskType: 'closeout_report',
      title: 'Grant Closeout Report',
      description: 'Submit final closeout report with complete financial accounting and project outcomes.',
      dueDate: dayKey(addDays(end, 90)),
      priority: 'high',
      reminderDaysBefore: 30,
    }),
  ];
  const notes = [
    {
      id: 'grant-note-0003',
      applicationId: APP_ID,
      noteType: 'compliance',
      content: 'Auto-generated 2 compliance tasks based on grant award.',
      metadata: null,
      createdBy: TEST_USER.id,
      createdByName: ME,
      createdAt: stamp(-35),
    },
    {
      id: 'grant-note-0002',
      applicationId: APP_ID,
      noteType: 'status_change',
      content: 'Status changed from submitted to awarded',
      metadata: { old_status: 'submitted', new_status: 'awarded' },
      createdBy: TEST_USER.id,
      createdByName: ME,
      createdAt: stamp(-35),
    },
  ];
  return { today, due: addDays(today, 21), now: zoned(today, 10, 0), application, tasks, notes };
}

type Fixtures = ReturnType<typeof fixtures>;

const state = {
  posts: [] as Wire[],
  puts: [] as { path: string; body: Wire }[],
  otherWrites: [] as string[],
  unmocked: new Set<string>(),
};

async function mock(page: Page, f: Fixtures) {
  const tasks: Wire[] = f.tasks.map((t) => ({ ...t }));
  let notes: Wire[] = [...f.notes];
  const at = f.now.toISOString();

  const detail = () => ({
    ...f.application,
    budgetItems: [],
    expenditures: [],
    complianceTasks: tasks,
    grantNotes: notes,
    allowedNextStatuses: ['active', 'closed'],
    totalExpended: '0.00',
    overspentBy: null,
  });

  const grants = async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/api\/v1\/grants/, '');
    const method = req.method();

    if (path === `/applications/${APP_ID}` && method === 'GET') return json(route, detail());
    if (path === `/applications/${APP_ID}/compliance-tasks` && method === 'POST') {
      const body = req.postDataJSON() as Wire;
      state.posts.push(body);
      // create_compliance_task: a newly chosen assignee must be a current member.
      const assignee = body.assignedTo as string | undefined;
      if (assignee && !MEMBERS.some((m) => m.id === assignee && CURRENT.has(m.status))) {
        return json(route, { detail: 'Only current members can be chosen as the assignee' }, 400);
      }
      const created: Wire = {
        id: NEW_TASK_ID,
        applicationId: APP_ID,
        description: null,
        reminderDaysBefore: 14,
        reportTemplate: null,
        submissionUrl: null,
        notes: null,
        completedDate: null,
        status: 'pending',
        assignedTo: null,
        lastReminderSent: null,
        attachments: null,
        createdBy: TEST_USER.id,
        createdAt: at,
        updatedAt: at,
        ...body,
      };
      tasks.push(created);
      return json(route, created, 201);
    }
    const put = path.match(/^\/compliance-tasks\/([^/]+)$/);
    if (put && method === 'PUT') {
      const body = req.postDataJSON() as Wire;
      state.puts.push({ path, body });
      const task = tasks.find((t) => t.id === put[1]);
      if (!task) return json(route, { detail: 'Compliance task not found' }, 404);
      const old = task.status;
      Object.assign(task, body, { updatedAt: at });
      if (task.status === 'completed' && old !== 'completed') {
        if (!task.completedDate) task.completedDate = dayKey(f.today);
        notes = [
          {
            id: `grant-note-000${notes.length + 2}`,
            applicationId: APP_ID,
            noteType: 'compliance',
            content: `Compliance task completed: ${task.title as string}`,
            metadata: { task_id: task.id, task_type: task.taskType },
            createdBy: TEST_USER.id,
            createdByName: ME,
            createdAt: at,
          },
          ...notes,
        ];
      }
      return json(route, task);
    }
    return route.fallback();
  };

  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['grants'], module_settings: {} })
  );
  // The Assigned To picker and the cards' names. A membership manager's list
  // includes former members; the page offers only current ones.
  await page.route('**/api/v1/users', (route) =>
    json(route, [
      {
        id: TEST_USER.id,
        username: TEST_USER.username,
        email: TEST_USER.email,
        first_name: TEST_USER.first_name,
        last_name: TEST_USER.last_name,
        status: 'active',
      },
      ...MEMBERS.map((m) => ({
        id: m.id,
        username: `${m.first.toLowerCase()}.${m.last.toLowerCase()}`,
        email: `${m.first.toLowerCase()}.${m.last.toLowerCase()}@example.com`,
        first_name: m.first,
        last_name: m.last,
        status: m.status,
      })),
    ])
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
  await page.route((url) => url.pathname === '/api/v1/grants' || url.pathname.startsWith('/api/v1/grants/'), grants);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8hw-compliance-tasks', async ({ page }) => {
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
  // The fixtures' catch-all answers `{}`; a GET answered that way is one this
  // capture forgot to mock.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });
  page.on('request', (req) => {
    const m = req.method();
    if (m === 'GET' || !req.url().includes('/api/v1/')) return;
    const path = new URL(req.url()).pathname;
    const expected =
      (m === 'POST' && path === `/api/v1/grants/applications/${APP_ID}/compliance-tasks`) ||
      (m === 'PUT' && path === `/api/v1/grants/compliance-tasks/${NEW_TASK_ID}`) ||
      path.startsWith('/api/v1/auth/');
    if (!expected) state.otherWrites.push(`${m} ${path}`);
  });

  const f = fixtures();

  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: [...TEST_USER.permissions, 'fundraising.view', 'fundraising.manage'] });
  await mock(page, f);
  await page.goto(`/grants/applications/${APP_ID}`);

  const main = page.getByRole('main');
  const heading = main.getByRole('heading', { name: PROGRAM, exact: true });
  await heading.waitFor();
  await settle(page);
  await centre(page, heading);
  await page.waitForTimeout(300);

  const dialog = page.getByRole('dialog', { name: 'Add Compliance Task' });
  const card = (title: string) => main.locator('.card').filter({ has: page.getByRole('heading', { name: title }) });

  await recordShots(page, '8hw-compliance-tasks', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByText('Awarded', { exact: true }).first()).toBeVisible();
      await page.waitForTimeout(1500);
      const tab = main.getByRole('tab', { name: 'Compliance & Follow-Up', exact: true });
      await centre(page, tab);
      await tap(page, tab);
      await main.getByRole('heading', { name: 'Compliance & Follow-Up Tasks' }).waitFor();
      await expect(main.locator('.card h3')).toHaveText(['Performance Report #1', 'Grant Closeout Report']);
      await page.waitForLoadState('networkidle');
      await centre(page, main.getByRole('heading', { name: 'Compliance & Follow-Up Tasks' }));
    });

    await shot('type', async () => {
      await tap(page, main.getByRole('button', { name: 'Add Task', exact: true }));
      await dialog.waitFor();
      const type = dialog.getByRole('combobox', { name: 'Task Type' });
      await expect(type.locator('option')).toHaveText([
        'Performance Report',
        'Financial Report',
        'Progress Update',
        'Site Visit',
        'Audit',
        'Equipment Inventory',
        'NFIRS Submission',
        'Closeout Report',
        'Other',
      ]);
      await page.waitForTimeout(500);
      await choose(page, type, 'financial_report');
      await page.waitForTimeout(400);
      const title = dialog.getByRole('textbox', { name: /^Title/ });
      await tap(page, title);
      await title.pressSequentially(TITLE, { delay: 45 });
      await page.waitForTimeout(300);
    });

    await shot('details', async () => {
      const due = dialog.getByLabel(/^Due Date/);
      await centre(page, due);
      await due.fill(dayKey(f.due));
      await page.waitForTimeout(500);
      const priority = dialog.getByRole('combobox', { name: 'Priority' });
      await choose(page, priority, 'high');
      await page.waitForTimeout(400);
      const assignee = dialog.getByRole('combobox', { name: /^Assigned To/ });
      await centre(page, assignee);
      // The member who has left is in the list the page reads, but not offered.
      await expect(assignee.locator('option')).toHaveText(['Unassigned', ME, 'Dana Whitfield', 'Riley Okafor']);
      await choose(page, assignee, DANA.id);
      await page.waitForTimeout(400);
    });

    await shot('save', async () => {
      const add = dialog.getByRole('button', { name: 'Add Task', exact: true });
      await centre(page, add);
      await tap(page, add);
      await expect.poll(() => state.posts.length).toBe(1);
      expect(state.posts[0]).toEqual({
        taskType: 'financial_report',
        title: TITLE,
        description: null,
        dueDate: dayKey(f.due),
        priority: 'high',
        reportTemplate: null,
        assignedTo: DANA.id,
      });
      await expect(page.getByText('Compliance task added', { exact: true })).toBeVisible();
      await expect(dialog).toBeHidden();
      const added = card(TITLE);
      await expect(added).toContainText(`Due: ${shown(f.due)}`);
      await expect(added).toContainText('Assigned: Dana Whitfield');
      await expect(added).toContainText('High');
      await expect(added).toContainText('Financial Report');
      await page.waitForLoadState('networkidle');
      await centre(page, added);
    });

    await shot('reminders', async () => {
      await page.waitForTimeout(400);
    });

    await shot('complete', async () => {
      const added = card(TITLE);
      await tap(page, added.getByRole('button', { name: 'Mark Complete', exact: true }));
      await expect.poll(() => state.puts.length).toBe(1);
      expect(state.puts[0]).toEqual({
        path: `/compliance-tasks/${NEW_TASK_ID}`,
        body: { status: 'completed', completedDate: dayKey(f.today) },
      });
      await expect(page.getByText('Task marked complete', { exact: true })).toBeVisible();
      await expect(added.getByRole('button', { name: 'Mark Complete', exact: true })).toHaveCount(0);
      const status = added.getByRole('combobox');
      await expect(status).toHaveValue('completed');
      await expect(status.locator('option:checked')).toHaveText('Completed');
      await page.waitForLoadState('networkidle');
      await centre(page, added);
    });

    await shot('log', async () => {
      const activity = main.getByRole('tab', { name: 'Activity Log', exact: true });
      await centre(page, activity);
      await tap(page, activity);
      const done = main.getByText(`Compliance task completed: ${TITLE}`, { exact: true });
      await done.waitFor();
      await centre(page, main.getByRole('heading', { name: 'Activity Log', exact: true }));
      await page.waitForTimeout(600);
    });
  });

  expect(state.posts).toHaveLength(1);
  expect(state.puts).toHaveLength(1);
  expect(state.otherWrites).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
