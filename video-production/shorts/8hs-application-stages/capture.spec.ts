import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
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

/**
 * Short 8HS — "Moving a Grant Application Along", on a phone.
 *
 * One grant application in Preparing, with no Submitted date. Edit: the
 * Application Status picker offers the current status plus the server's
 * allowedNextStatuses (Researching, Preparing, Internal Review, Submitted).
 * Submitted is chosen, today is typed into the Submitted date, and Save
 * Changes sends one PUT /grants/applications/{id}, asserted exactly (the edit
 * form sends every field it owns). The stand-in server applies what
 * GrantService.update_application does: assert_status_transition against
 * APPLICATION_STATUS_TRANSITIONS (read from backend/app/models/grant.py
 * below, not copied), apply_updates, and the "Status changed from preparing to
 * submitted" note, newest first. The page's badge then reads Submitted, Key
 * Dates shows the date, and the Activity Log shows the note.
 *
 * No stage requires a field: neither GrantApplicationUpdate nor the form
 * validates the Submitted date against the status, which is why the
 * narration calls the date worth keeping rather than required.
 *
 * Every date is built inside the test from zoneDay(); the browser's clock is
 * fixed at 10 AM on the render day. Every name and figure is invented.
 */

const ORG = 'org-1';
const APP_ID = '00000000-0000-4000-8000-000000008451';
const PROGRAM = 'Rescue Boat Replacement Grant';
const AGENCY = 'Riverbend Community Preparedness Fund';
const ME = `${TEST_USER.first_name} ${TEST_USER.last_name}`;

type Wire = Record<string, unknown>;

/** APPLICATION_STATUS_TRANSITIONS from the backend model, as {status: next statuses in pipeline order}. */
function transitions(): Record<string, string[]> {
  const model = join(VIDEO_ROOT, '..', 'backend', 'app', 'models', 'grant.py');
  // Parsed rather than imported: the model imports SQLAlchemy and the app
  // package, and the dict is plain literals the standard library can read.
  const script = [
    'import ast, json, sys',
    'tree = ast.parse(open(sys.argv[1]).read())',
    'order, table = [], {}',
    'for node in tree.body:',
    '    if isinstance(node, ast.ClassDef) and node.name == "ApplicationStatus":',
    '        order = [s.value.value for s in node.body if isinstance(s, ast.Assign)]',
    '        names = {s.targets[0].id: s.value.value for s in node.body if isinstance(s, ast.Assign)}',
    '    target = getattr(node, "target", None)',
    '    if isinstance(node, ast.AnnAssign) and getattr(target, "id", "") == "APPLICATION_STATUS_TRANSITIONS":',
    '        for k, v in zip(node.value.keys, node.value.values):',
    '            allowed = {names[e.attr] for e in v.args[0].elts}',
    '            table[names[k.attr]] = [s for s in order if s in allowed]',
    'print(json.dumps(table))',
  ].join('\n');
  const run = spawnSync(process.env.VIDEO_BACKEND_PYTHON || 'python3', ['-I', '-c', script, model], {
    encoding: 'utf8',
  });
  if (run.status !== 0) throw new Error(`grant.py could not be read: ${run.stderr}`);
  return JSON.parse(run.stdout) as Record<string, string[]>;
}

function fixtures() {
  const today = zoneDay(0);
  const stamp = (offset: number) => zoned(zoneDay(offset), 9, 0).toISOString();
  const application = {
    id: APP_ID,
    organizationId: ORG,
    opportunityId: null,
    grantProgramName: PROGRAM,
    grantAgency: AGENCY,
    applicationStatus: 'preparing',
    amountRequested: '36500.00',
    amountAwarded: null,
    matchAmount: '1825.00',
    matchSource: 'Department operating budget',
    applicationDeadline: dayKey(zoneDay(9)),
    submittedDate: null,
    awardDate: null,
    grantStartDate: null,
    grantEndDate: null,
    projectDescription: 'A replacement inflatable rescue boat and motor for the river rescue team.',
    narrativeSummary: null,
    budgetSummary: null,
    keyContacts: null,
    federalAwardId: null,
    nfirsCompliant: null,
    performancePeriodMonths: null,
    reportingFrequency: null,
    nextReportDue: null,
    finalReportDue: null,
    assignedTo: null,
    priority: 'high',
    linkedCampaignId: null,
    notes: null,
    createdBy: TEST_USER.id,
    createdAt: stamp(-30),
    updatedAt: stamp(-12),
  };
  const notes = [
    {
      id: 'grant-note-0002',
      applicationId: APP_ID,
      noteType: 'status_change',
      content: 'Status changed from researching to preparing',
      metadata: { old_status: 'researching', new_status: 'preparing' },
      createdBy: TEST_USER.id,
      createdByName: ME,
      createdAt: stamp(-12),
    },
    {
      id: 'grant-note-0001',
      applicationId: APP_ID,
      noteType: 'status_change',
      content: 'Application created with status: researching',
      metadata: { new_status: 'researching' },
      createdBy: TEST_USER.id,
      createdByName: ME,
      createdAt: stamp(-30),
    },
  ];
  return { today, now: zoned(today, 10, 0), application, notes };
}

type Fixtures = ReturnType<typeof fixtures>;

const state = {
  puts: [] as Wire[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

async function mock(page: Page, f: Fixtures, next: Record<string, string[]>) {
  const app: Wire = { ...f.application };
  let notes: Wire[] = [...f.notes];
  const at = f.now.toISOString();

  const detail = () => ({
    ...app,
    budgetItems: [],
    expenditures: [],
    complianceTasks: [],
    grantNotes: notes,
    allowedNextStatuses: next[app.applicationStatus as string] ?? [],
    totalExpended: '0.00',
    overspentBy: null,
  });

  const grants = async (route: Route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^\/api\/v1\/grants/, '');
    const method = req.method();

    // The Grant Opportunity picker: the department has none listed.
    if (path === '' && method === 'GET') return json(route, []);
    if (path === `/applications/${APP_ID}` && method === 'GET') return json(route, detail());
    if (path === `/applications/${APP_ID}` && method === 'PUT') {
      const body = req.postDataJSON() as Wire;
      state.puts.push(body);
      const old = app.applicationStatus as string;
      const target = body.applicationStatus as string | undefined;
      // assert_status_transition, before anything is written.
      if (target && target !== old && !(next[old] ?? []).includes(target)) {
        const allowed = next[old] ?? [];
        return json(
          route,
          {
            detail:
              `A grant cannot move from ${old} to ${target}. ` +
              (allowed.length ? `From ${old} it can move to: ${allowed.join(', ')}.` : `${old} is final.`),
          },
          400
        );
      }
      // apply_updates: every key sent is written.
      Object.assign(app, body, { updatedAt: at });
      if (target && target !== old) {
        // grant_notes is ordered newest first.
        notes = [
          {
            id: `grant-note-000${notes.length + 1}`,
            applicationId: APP_ID,
            noteType: 'status_change',
            content: `Status changed from ${old} to ${target}`,
            metadata: { old_status: old, new_status: target },
            createdBy: TEST_USER.id,
            createdByName: ME,
            createdAt: at,
          },
          ...notes,
        ];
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

/** formatDate() of a calendar date, as Key Dates prints it. */
const shown = (day: Date) => `${day.getUTCMonth() + 1}/${day.getUTCDate()}/${day.getUTCFullYear()}`;

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8hs-application-stages', async ({ page }) => {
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
    if (r.method() !== 'GET' && r.url().includes('/api/v1/')) {
      state.writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
    }
  });
  // The fixtures' catch-all answers `{}`; a GET answered that way is one this
  // capture forgot to mock.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  const next = transitions();
  expect(next.preparing).toEqual(['researching', 'internal_review', 'submitted']);
  expect(next.submitted).toEqual(['under_review', 'awarded', 'denied']);
  const f = fixtures();

  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: [...TEST_USER.permissions, 'fundraising.view', 'fundraising.manage'] });
  await mock(page, f, next);
  await page.goto(`/grants/applications/${APP_ID}`);

  const main = page.getByRole('main');
  const heading = main.getByRole('heading', { name: PROGRAM, exact: true });
  const badge = heading.locator('xpath=following-sibling::span[1]');
  await heading.waitFor();
  await settle(page);
  await centre(page, heading);
  await page.waitForTimeout(300);

  const tab = (name: string) => main.getByRole('button', { name, exact: true });
  const status = main.getByRole('combobox', { name: 'Application Status' });
  const submitted = main.locator('#submittedDate');

  await recordShots(page, '8hs-application-stages', async (shot) => {
    await shot('hook', async () => {
      await expect(badge).toHaveText('Preparing');
      await expect(main.getByText(AGENCY, { exact: true })).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('edit', async () => {
      const edit = main.getByRole('button', { name: 'Edit', exact: true });
      await centre(page, edit);
      await page.waitForTimeout(500);
      await tap(page, edit);
      await page.waitForURL(`**/grants/applications/${APP_ID}/edit`);
      await expect(status).toHaveValue('preparing');
      await page.waitForLoadState('networkidle');
      await centre(page, status);
      await expect(status.locator('option')).toHaveText(['Researching', 'Preparing', 'Internal Review', 'Submitted']);
      await page.waitForTimeout(1200);
    });

    await shot('submit', async () => {
      await choose(page, status, 'submitted');
      await expect(status.locator('option:checked')).toHaveText('Submitted');
      await page.waitForTimeout(1600);
      await centre(page, submitted);
      await expect(submitted).toHaveValue('');
      await page.waitForTimeout(500);
      await tap(page, submitted);
      await submitted.fill(dayKey(f.today));
      await expect(submitted).toHaveValue(dayKey(f.today));
      await page.waitForTimeout(600);
    });

    await shot('save', async () => {
      const save = main.getByRole('button', { name: 'Save Changes', exact: true });
      await centre(page, save);
      await tap(page, save);
      await expect.poll(() => state.puts.length).toBe(1);
      expect(state.puts[0]).toEqual({
        grantProgramName: PROGRAM,
        grantAgency: AGENCY,
        opportunityId: null,
        applicationStatus: 'submitted',
        amountRequested: 36500,
        amountAwarded: null,
        matchAmount: 1825,
        matchSource: 'Department operating budget',
        applicationDeadline: f.application.applicationDeadline,
        submittedDate: dayKey(f.today),
        awardDate: null,
        grantStartDate: null,
        grantEndDate: null,
        projectDescription: f.application.projectDescription,
        narrativeSummary: null,
        budgetSummary: null,
        keyContacts: null,
        federalAwardId: null,
        performancePeriodMonths: null,
        reportingFrequency: null,
        nextReportDue: null,
        finalReportDue: null,
        assignedTo: null,
        priority: 'high',
        notes: null,
      });
      await page.waitForURL(`**/grants/applications/${APP_ID}`);
      await heading.waitFor();
      await expect(page.getByText('Application updated.', { exact: true })).toBeVisible();
      await expect(badge).toHaveText('Submitted');
      await page.waitForLoadState('networkidle');
      await centre(page, heading);
      await page.waitForTimeout(400);
    });

    await shot('dates', async () => {
      const keyDates = main.locator('.card').filter({ has: page.getByRole('heading', { name: 'Key Dates' }) });
      const row = keyDates.locator('div.flex').filter({ hasText: /^Submitted/ });
      await expect(row).toHaveText(`Submitted${shown(f.today)}`);
      await centre(page, keyDates);
      await page.waitForTimeout(1500);
    });

    await shot('log', async () => {
      const activity = tab('Activity Log');
      await centre(page, activity);
      await tap(page, activity);
      const changed = main.getByText('Status changed from preparing to submitted', { exact: true });
      await changed.waitFor();
      await expect(main.locator('.space-y-0 p.text-sm')).toHaveText([
        'Status changed from preparing to submitted',
        'Status changed from researching to preparing',
        'Application created with status: researching',
      ]);
      await centre(page, main.getByRole('heading', { name: 'Activity Log', exact: true }));
      await page.waitForTimeout(800);
    });

    await shot('close', async () => {
      // The next stages the server now reports, which the edit picker would offer.
      const reloaded = (await page.evaluate(async (id) => {
        const res = await fetch(`/api/v1/grants/applications/${id}`, { credentials: 'include' });
        return (await res.json()) as { allowedNextStatuses: string[] };
      }, APP_ID)) as { allowedNextStatuses: string[] };
      expect(reloaded.allowedNextStatuses).toEqual(['under_review', 'awarded', 'denied']);
      await page.waitForTimeout(1500);
    });
  });

  expect(state.puts).toHaveLength(1);
  expect(state.writes).toEqual([`PUT /api/v1/grants/applications/${APP_ID}`]);
  expect([...state.unmocked]).toEqual([]);
});
