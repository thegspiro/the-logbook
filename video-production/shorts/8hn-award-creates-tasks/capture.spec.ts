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
 * Short 8HN — "Set the Dates Before You Mark a Grant Awarded", on a phone.
 *
 * One grant application, Submitted, linked to an Equipment-category
 * opportunity, with a grant start date (the first of next month), an end date
 * a year less a day later and a Quarterly reporting frequency. Edit →
 * Application Status → Awarded → Save Changes; the PUT
 * /grants/applications/{id} body is asserted exactly (the edit form sends
 * every field it owns). The stand-in server then does what
 * GrantService.update_application does on a move into awarded:
 * _generate_compliance_tasks, once (compliance_tasks_generated), with its
 * titles, descriptions and priorities, and its due dates — Performance Report
 * #n at start + n periods while on or before the end date (relativedelta, so
 * a month-end clamps), Grant Closeout Report at end + 90 days, Grant-Funded
 * Equipment Inventory on the end date for an equipment or vehicles
 * opportunity — plus the "Status changed from submitted to awarded" and
 * "Auto-generated 5 compliance tasks based on grant award." notes. The
 * Compliance & Follow-Up tab and the Activity Log then show them.
 *
 * Every date is built inside the test from zoneDay(); the browser's clock is
 * fixed at 10 AM on the render day. Every name and figure is invented.
 */

const ORG = 'org-1';
const APP_ID = '00000000-0000-4000-8000-000000008001';
const OPP_ID = 'grant-opp-0001';
const PROGRAM = 'Thermal Imaging Camera Grant';
const AGENCY = 'Oakville Community Safety Foundation';
const ME = `${TEST_USER.first_name} ${TEST_USER.last_name}`;

/** The months a reporting frequency steps by (the backend's freq_map). */
const PERIOD_MONTHS: Record<string, number> = { monthly: 1, quarterly: 3, semi_annual: 6, annual: 12 };

/** dateutil's relativedelta(months=n) on a calendar day: the day clamps to the month's end. */
function addMonths(day: Date, months: number): Date {
  const y = day.getUTCFullYear();
  const m = day.getUTCMonth() + months;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(day.getUTCDate(), last)));
}

function addDays(day: Date, days: number): Date {
  const next = new Date(day);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

/** formatDate() of a calendar date, as the task cards print it. */
const shown = (day: Date) => `${day.getUTCMonth() + 1}/${day.getUTCDate()}/${day.getUTCFullYear()}`;

function fixtures() {
  const today = zoneDay(0);
  const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1));
  const end = addDays(addMonths(start, 12), -1);
  const stamp = (offset: number) => zoned(zoneDay(offset), 9, 0).toISOString();
  const opportunity = {
    id: OPP_ID,
    organizationId: ORG,
    name: 'Firefighter Equipment Fund',
    agency: AGENCY,
    description: 'Equipment for small and volunteer departments.',
    eligibleUses: null,
    typicalAwardMin: '5000.00',
    typicalAwardMax: '75000.00',
    eligibilityCriteria: null,
    applicationUrl: null,
    programUrl: null,
    matchRequired: true,
    matchPercentage: '5.00',
    matchDescription: null,
    deadlineType: 'annual',
    deadlineDate: null,
    recurringSchedule: null,
    requiredDocuments: [],
    tags: [],
    category: 'equipment',
    federalProgramCode: null,
    isActive: true,
    notes: null,
    createdBy: TEST_USER.id,
    createdAt: stamp(-120),
    updatedAt: stamp(-120),
  };
  const application = {
    id: APP_ID,
    organizationId: ORG,
    opportunityId: OPP_ID,
    grantProgramName: PROGRAM,
    grantAgency: AGENCY,
    applicationStatus: 'submitted',
    amountRequested: '48000.00',
    amountAwarded: null,
    matchAmount: '2400.00',
    matchSource: 'Department operating budget',
    applicationDeadline: dayKey(zoneDay(-40)),
    submittedDate: dayKey(zoneDay(-45)),
    awardDate: null,
    grantStartDate: dayKey(start),
    grantEndDate: dayKey(end),
    projectDescription: 'Four thermal imaging cameras, one for each engine.',
    narrativeSummary: null,
    budgetSummary: null,
    keyContacts: null,
    federalAwardId: null,
    nfirsCompliant: null,
    performancePeriodMonths: 12,
    reportingFrequency: 'quarterly',
    nextReportDue: null,
    finalReportDue: null,
    assignedTo: null,
    priority: 'high',
    linkedCampaignId: null,
    notes: null,
    createdBy: TEST_USER.id,
    createdAt: stamp(-60),
    updatedAt: stamp(-45),
  };
  const notes = [
    {
      id: 'grant-note-0002',
      applicationId: APP_ID,
      noteType: 'status_change',
      content: 'Status changed from researching to submitted',
      metadata: { old_status: 'researching', new_status: 'submitted' },
      createdBy: TEST_USER.id,
      createdByName: ME,
      createdAt: stamp(-45),
    },
    {
      id: 'grant-note-0001',
      applicationId: APP_ID,
      noteType: 'status_change',
      content: 'Application created with status: researching',
      metadata: { new_status: 'researching' },
      createdBy: TEST_USER.id,
      createdByName: ME,
      createdAt: stamp(-60),
    },
  ];
  return { today, start, end, now: zoned(today, 10, 0), opportunity, application, notes };
}

type Fixtures = ReturnType<typeof fixtures>;
type Wire = Record<string, unknown>;

/** APPLICATION_STATUS_TRANSITIONS, for the statuses this short passes through. */
const NEXT: Record<string, string[]> = {
  submitted: ['under_review', 'awarded', 'denied'],
  awarded: ['active', 'closed'],
};

const state = {
  puts: [] as Wire[],
  unmocked: new Set<string>(),
};

/** GrantService._generate_compliance_tasks, on the application as it stands after the update. */
function complianceTasks(app: Wire, opportunity: Wire, today: Date, at: string): Wire[] {
  const task = (n: number, fields: Wire): Wire => ({
    id: `grant-task-000${n}`,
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
    createdAt: at,
    updatedAt: at,
    ...fields,
  });
  const rows: Wire[] = [];
  const frequency = app.reportingFrequency as string | null;
  const startKey = app.grantStartDate as string | null;
  const endKey = app.grantEndDate as string | null;
  const start = startKey ? new Date(`${startKey}T00:00:00Z`) : null;
  const end = endKey ? new Date(`${endKey}T00:00:00Z`) : null;
  const months = frequency ? PERIOD_MONTHS[frequency] : undefined;
  if (start && end && months) {
    // Each due date is counted from the start date, not from the previous one.
    for (let n = 1; addMonths(start, months * n) <= end; n += 1) {
      rows.push(
        task(rows.length + 1, {
          taskType: 'performance_report',
          title: `Performance Report #${n}`,
          description: `Submit ${frequency} performance report to grantor.`,
          dueDate: dayKey(addMonths(start, months * n)),
          reportTemplate:
            'Include: progress toward objectives, expenditure summary, challenges encountered, ' +
            'equipment/services acquired, community impact.',
        })
      );
    }
  }
  if (end) {
    rows.push(
      task(rows.length + 1, {
        taskType: 'closeout_report',
        title: 'Grant Closeout Report',
        description: 'Submit final closeout report with complete financial accounting and project outcomes.',
        dueDate: dayKey(addDays(end, 90)),
        priority: 'high',
        reminderDaysBefore: 30,
        reportTemplate:
          'Include: final financial report, equipment inventory, project outcomes, lessons learned, ' +
          'remaining funds disposition.',
      })
    );
  }
  if (app.opportunityId === opportunity.id && ['equipment', 'vehicles'].includes(opportunity.category as string)) {
    rows.push(
      task(rows.length + 1, {
        taskType: 'equipment_inventory',
        title: 'Grant-Funded Equipment Inventory',
        description:
          'Complete inventory of all equipment purchased with grant funds. Include serial numbers, location, and condition.',
        dueDate: dayKey(end ?? today),
        reminderDaysBefore: 30,
      })
    );
  }
  return rows;
}

async function mock(page: Page, f: Fixtures) {
  const app: Wire = { ...f.application };
  let generated = false;
  let tasks: Wire[] = [];
  let notes: Wire[] = [...f.notes];
  const at = f.now.toISOString();

  const detail = () => ({
    ...app,
    budgetItems: [],
    expenditures: [],
    complianceTasks: tasks,
    grantNotes: notes,
    allowedNextStatuses: NEXT[app.applicationStatus as string] ?? [],
    totalExpended: '0.00',
    overspentBy: null,
  });

  const grants = async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/api\/v1\/grants/, '');
    const method = req.method();

    if (path === '' && method === 'GET') return json(route, [f.opportunity]);
    if (path === `/${OPP_ID}` && method === 'GET') return json(route, f.opportunity);
    if (path === `/applications/${APP_ID}` && method === 'GET') return json(route, detail());
    if (path === `/applications/${APP_ID}` && method === 'PUT') {
      const body = req.postDataJSON() as Wire;
      state.puts.push(body);
      const old = app.applicationStatus as string;
      const next = body.applicationStatus as string | undefined;
      if (next && next !== old && !(NEXT[old] ?? []).includes(next)) {
        return json(route, { detail: `A grant cannot move from ${old} to ${next}.` }, 400);
      }
      // apply_updates: every key sent is written, before the status is looked at.
      Object.assign(app, body, { updatedAt: at });
      if (next && next !== old) {
        const added: Wire[] = [
          {
            id: `grant-note-000${notes.length + 1}`,
            applicationId: APP_ID,
            noteType: 'status_change',
            content: `Status changed from ${old} to ${next}`,
            metadata: { old_status: old, new_status: next },
            createdBy: TEST_USER.id,
            createdByName: ME,
            createdAt: at,
          },
        ];
        if (next === 'awarded' && !generated) {
          generated = true;
          tasks = complianceTasks(app, f.opportunity, f.today, at);
          if (tasks.length > 0) {
            added.unshift({
              id: `grant-note-000${notes.length + 2}`,
              applicationId: APP_ID,
              noteType: 'compliance',
              content: `Auto-generated ${tasks.length} compliance tasks based on grant award.`,
              metadata: null,
              createdBy: TEST_USER.id,
              createdByName: ME,
              createdAt: at,
            });
          }
        }
        // grant_notes is ordered newest first.
        notes = [...added, ...notes];
      }
      return json(route, detail());
    }
    return route.fallback();
  };

  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['grants'], module_settings: {} })
  );
  // The Assigned To picker and the activity log's names.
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

test('capture 8hn-award-creates-tasks', async ({ page }) => {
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

  const f = fixtures();
  const quarter = (n: number) => addMonths(f.start, 3 * n);
  const closeoutDue = addDays(f.end, 90);

  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: [...TEST_USER.permissions, 'fundraising.view', 'fundraising.manage'] });
  await mock(page, f);
  await page.goto(`/grants/applications/${APP_ID}`);

  const main = page.getByRole('main');
  const heading = main.getByRole('heading', { name: PROGRAM, exact: true });
  await heading.waitFor();
  await settle(page);
  // Open on the top of the page: the title and its Submitted badge.
  await centre(page, heading);
  await page.waitForTimeout(300);

  const tab = (name: string) => main.getByRole('tab', { name, exact: true });
  const card = (title: string) => main.locator('.card').filter({ has: page.getByRole('heading', { name: title }) });

  await recordShots(page, '8hn-award-creates-tasks', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByText('Submitted', { exact: true }).first()).toBeVisible();
      await expect(main.getByText(AGENCY, { exact: true })).toBeVisible();
      await page.waitForTimeout(1200);
      const period = main.getByRole('listitem').filter({ hasText: /^Grant Period/ });
      await centre(page, period);
      await page.waitForTimeout(1200);
    });

    await shot('edit', async () => {
      await centre(page, heading);
      await tap(page, main.getByRole('link', { name: 'Edit', exact: true }));
      await page.waitForURL(`**/grants/applications/${APP_ID}/edit`);
      const opportunity = main.getByRole('combobox', { name: 'Grant Opportunity' });
      await expect(opportunity).toHaveValue(OPP_ID);
      await expect(opportunity.locator('option:checked')).toHaveText(`Firefighter Equipment Fund (${AGENCY})`);
      await page.waitForLoadState('networkidle');
      await centre(page, opportunity);
      await page.waitForTimeout(900);
      const startBox = main.locator('#grantStartDate');
      await expect(startBox).toHaveValue(dayKey(f.start));
      await expect(main.locator('#grantEndDate')).toHaveValue(dayKey(f.end));
      await centre(page, startBox);
      await page.waitForTimeout(1000);
      const frequency = main.getByRole('combobox', { name: 'Reporting Frequency' });
      await expect(frequency.locator('option:checked')).toHaveText('Quarterly');
      await centre(page, frequency);
      await page.waitForTimeout(200);
    });

    await shot('award', async () => {
      const status = main.getByRole('combobox', { name: 'Application Status' });
      await centre(page, status);
      await expect(status.locator('option')).toHaveText(['Submitted', 'Under Review', 'Awarded', 'Denied']);
      await page.waitForTimeout(400);
      await choose(page, status, 'awarded');
      await page.waitForTimeout(300);
      const save = main.getByRole('button', { name: 'Save Changes', exact: true });
      await centre(page, save);
      await tap(page, save);
      await expect.poll(() => state.puts.length).toBe(1);
      expect(state.puts[0]).toEqual({
        grantProgramName: PROGRAM,
        grantAgency: AGENCY,
        opportunityId: OPP_ID,
        applicationStatus: 'awarded',
        amountRequested: 48000,
        amountAwarded: null,
        matchAmount: 2400,
        matchSource: 'Department operating budget',
        applicationDeadline: f.application.applicationDeadline,
        submittedDate: f.application.submittedDate,
        awardDate: null,
        grantStartDate: dayKey(f.start),
        grantEndDate: dayKey(f.end),
        projectDescription: f.application.projectDescription,
        narrativeSummary: null,
        budgetSummary: null,
        keyContacts: null,
        federalAwardId: null,
        performancePeriodMonths: 12,
        reportingFrequency: 'quarterly',
        nextReportDue: null,
        finalReportDue: null,
        assignedTo: null,
        priority: 'high',
        notes: null,
      });
      await page.waitForURL(`**/grants/applications/${APP_ID}`);
      await heading.waitFor();
      await expect(main.getByText('Awarded', { exact: true }).first()).toBeVisible();
      await page.waitForLoadState('networkidle');
    });

    await shot('tasks', async () => {
      const compliance = tab('Compliance & Follow-Up');
      await centre(page, compliance);
      await tap(page, compliance);
      await main.getByRole('heading', { name: 'Compliance & Follow-Up Tasks' }).waitFor();
      await expect(main.locator('.card h4')).toHaveText([
        'Performance Report #1',
        'Performance Report #2',
        'Performance Report #3',
        'Grant Closeout Report',
        'Grant-Funded Equipment Inventory',
      ]);
      for (const n of [1, 2, 3]) {
        await expect(card(`Performance Report #${n}`)).toContainText(`Due: ${shown(quarter(n))}`);
      }
      await page.waitForLoadState('networkidle');
      await centre(page, card('Performance Report #1'));
      await page.waitForTimeout(1000);
      await centre(page, card('Performance Report #3'));
      await page.waitForTimeout(200);
    });

    await shot('closeout', async () => {
      await expect(card('Grant Closeout Report')).toContainText(`Due: ${shown(closeoutDue)}`);
      await expect(card('Grant-Funded Equipment Inventory')).toContainText(`Due: ${shown(f.end)}`);
      await centre(page, card('Grant Closeout Report'));
      await page.waitForTimeout(1600);
      await centre(page, card('Grant-Funded Equipment Inventory'));
      await page.waitForTimeout(200);
    });

    await shot('log', async () => {
      const activity = tab('Activity Log');
      await centre(page, activity);
      await tap(page, activity);
      const created = main.getByText('Auto-generated 5 compliance tasks based on grant award.', { exact: true });
      await created.waitFor();
      await expect(main.getByText('Status changed from submitted to awarded', { exact: true })).toBeVisible();
      await centre(page, main.getByRole('heading', { name: 'Activity Log', exact: true }));
      await page.waitForTimeout(600);
    });

    await shot('close', async () => {
      await page.waitForTimeout(1200);
    });
  });

  expect(state.puts).toHaveLength(1);
  expect([...state.unmocked]).toEqual([]);
});
