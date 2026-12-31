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
 * Short 8IN — "Creating a Grant Application", on a phone.
 *
 * Grants & Fundraising › Opportunities (GrantOpportunitiesPage.tsx) lists an
 * invented state program, Northvale Fire Equipment Grant, first by deadline,
 * above the four seeded programs. Its Start Application link (offered to
 * fundraising.manage on an active program) opens
 * /grants/applications/new?opportunity_id=…, and GrantApplicationFormPage
 * reads that id into the Grant Opportunity picker — and nothing else: the
 * program name, the agency and the deadline are not copied from the
 * opportunity, so the short types them. Grant Program Name and Grant Agency
 * are the only fields the form requires.
 *
 * Priority starts at Medium and is set to High; Assigned To lists current
 * members only (isActiveAccount), so the former member the roster returns is
 * not offered, and the probationary one is. Amount Requested, Application
 * Deadline and Project Description are filled; Application Status is left at
 * its Researching default. Create Application sends one POST
 * /grants/applications, asserted exactly, and the page lands on the new
 * application: Researching, High, $42,000 requested, the deadline under Key
 * Dates. That POST is the only write.
 *
 * The stand-in server applies GrantApplicationCreate (the length limits, the
 * amounts 0 to MAX_AMOUNT, the status, priority and reporting lists, UUID ids,
 * ISO dates), GrantService.create_application (an opportunity in the
 * department, an assignee who is a current member, the "Application created
 * with status: …" note) and answers amounts as Numeric(12, 2) strings.
 *
 * The browser's clock is fixed at 10 AM on the render day. Every program,
 * funder, member and figure is invented.
 */

const ORG = '00000000-0000-4000-8000-000000000001';
const OPP_ID = '00000000-0000-4000-8000-000000000091';
const NEW_ID = '00000000-0000-4000-8000-000000000191';
const OPPORTUNITY = 'Northvale Fire Equipment Grant';
const AGENCY = 'Northvale State Fire Marshal';
const PROGRAM = 'Northvale Equipment Grant: Hose Replacement';
const PROJECT = 'Replace worn attack hose and nozzles on Engine 2.';
const DEADLINE_OFFSET = 52;

const ME_ID = '00000000-0000-4000-8000-00000000a001';
const ASSIGNEE_ID = '00000000-0000-4000-8000-00000000a003';
/** GET /users for a members manager: every member, last name then first. */
const MEMBERS = [
  { id: '00000000-0000-4000-8000-00000000a002', first_name: 'Marcus', last_name: 'Ellery', status: 'active' },
  { id: '00000000-0000-4000-8000-00000000a004', first_name: 'Victor', last_name: 'Hale', status: 'dropped_voluntary' },
  { id: ASSIGNEE_ID, first_name: 'Joan', last_name: 'Pryor', status: 'probationary' },
  { id: ME_ID, first_name: TEST_USER.first_name, last_name: TEST_USER.last_name, status: 'active' },
];
/** ACTIVE_ACCOUNT_STATUSES (app/models/user.py): who assert_current_members accepts. */
const CURRENT = ['active', 'probationary'];

/** schemas/grant.py. */
const MAX_AMOUNT = 100_000_000;
const STATUSES = [
  'researching',
  'preparing',
  'internal_review',
  'submitted',
  'under_review',
  'awarded',
  'denied',
  'active',
  'reporting',
  'closed',
];
const PRIORITIES = ['low', 'medium', 'high', 'critical'];
const FREQUENCIES = ['monthly', 'quarterly', 'semi_annual', 'annual'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Row = Record<string, unknown>;

/** A Numeric(12, 2) column as the response serializes it. */
const money = (v: unknown) => (v == null ? null : Number(v).toFixed(2));

function opportunity(stamp: string, over: Row): Row {
  return {
    organizationId: ORG,
    description: null,
    eligibleUses: null,
    typicalAwardMin: null,
    typicalAwardMax: null,
    eligibilityCriteria: null,
    applicationUrl: null,
    programUrl: null,
    matchRequired: false,
    matchPercentage: null,
    matchDescription: null,
    deadlineType: 'recurring',
    deadlineDate: null,
    recurringSchedule: null,
    requiredDocuments: null,
    tags: null,
    federalProgramCode: null,
    notes: null,
    isActive: true,
    createdBy: null,
    createdAt: stamp,
    updatedAt: stamp,
    ...over,
  };
}

/** The four programs grant_federal_programs.py seeds, and the department's own. */
function opportunities(stamp: string, deadline: string): Row[] {
  const seeded = [
    ['11', 'AFG', 'Assistance to Firefighters Grant (AFG)', 'FEMA', 'equipment'],
    ['12', 'SAFER', 'Staffing for Adequate Fire and Emergency Response (SAFER)', 'FEMA', 'staffing'],
    ['13', 'FP&S', 'Fire Prevention & Safety (FP&S)', 'FEMA', 'prevention'],
    ['14', 'FIREHOUSE_SUBS', 'Firehouse Subs Public Safety Foundation', 'Firehouse Subs Foundation', 'equipment'],
  ].map(([n, code, name, agency, category]) =>
    opportunity(stamp, {
      id: `00000000-0000-4000-8000-0000000000${n}`,
      federalProgramCode: code,
      name,
      agency,
      category,
    })
  );
  return [
    ...seeded,
    opportunity(stamp, {
      id: OPP_ID,
      name: OPPORTUNITY,
      agency: AGENCY,
      category: 'equipment',
      typicalAwardMin: '5000.00',
      typicalAwardMax: '50000.00',
      eligibilityCriteria: 'Volunteer departments serving under 25,000 residents.',
      applicationUrl: 'https://firegrants.example.org/apply',
      deadlineType: 'fixed',
      deadlineDate: deadline,
      createdBy: ME_ID,
    }),
  ];
}

function fixtures() {
  const today = zoneDay(0);
  return {
    now: zoned(today, 10, 0),
    stamp: zoned(zoneDay(-40), 9, 0).toISOString(),
    deadline: dayKey(zoneDay(DEADLINE_OFFSET)),
  };
}

type Fixtures = ReturnType<typeof fixtures>;

const state = {
  opportunities: [] as Row[],
  application: null as Row | null,
  writes: [] as { method: string; path: string; body: unknown }[],
  unmocked: new Set<string>(),
};

/** The 422 GrantApplicationCreate would answer, or null. */
function refuseApplication(body: Row): { loc: string; msg: string } | null {
  const limits: [string, number][] = [
    ['grantProgramName', 255],
    ['grantAgency', 255],
    ['matchSource', 255],
    ['federalAwardId', 100],
  ];
  for (const [key, max] of limits) {
    const v = body[key];
    if (v != null && (typeof v !== 'string' || v.length > max)) return { loc: key, msg: 'Too long' };
  }
  for (const key of ['amountRequested', 'amountAwarded', 'matchAmount']) {
    if (body[key] == null) continue;
    const n = Number(body[key]);
    if (!Number.isFinite(n) || n < 0 || n > MAX_AMOUNT) return { loc: key, msg: 'Invalid amount' };
  }
  if ('applicationStatus' in body && !STATUSES.includes(String(body.applicationStatus))) {
    return { loc: 'applicationStatus', msg: 'Invalid status' };
  }
  if ('priority' in body && !PRIORITIES.includes(String(body.priority))) {
    return { loc: 'priority', msg: 'Invalid priority' };
  }
  if (body.reportingFrequency != null && !FREQUENCIES.includes(String(body.reportingFrequency))) {
    return { loc: 'reportingFrequency', msg: 'Invalid frequency' };
  }
  for (const key of [
    'applicationDeadline',
    'submittedDate',
    'awardDate',
    'grantStartDate',
    'grantEndDate',
    'nextReportDue',
    'finalReportDue',
  ]) {
    if (body[key] != null && !/^\d{4}-\d{2}-\d{2}$/.test(String(body[key]))) {
      return { loc: key, msg: 'Input should be a valid date' };
    }
  }
  if (body.performancePeriodMonths != null) {
    const n = Number(body.performancePeriodMonths);
    if (!Number.isInteger(n) || n < 0) return { loc: 'performancePeriodMonths', msg: 'Invalid' };
  }
  for (const key of ['opportunityId', 'assignedTo']) {
    if (body[key] != null && !UUID.test(String(body[key]))) return { loc: key, msg: 'Input should be a valid UUID' };
  }
  return null;
}

async function mock(page: Page, f: Fixtures) {
  state.opportunities = opportunities(f.stamp, f.deadline);
  const at = f.now.toISOString();
  const me = `${TEST_USER.first_name} ${TEST_USER.last_name}`;

  const detail = (app: Row) => ({
    ...app,
    budgetItems: [],
    expenditures: [],
    complianceTasks: [],
    allowedNextStatuses: ['preparing', 'internal_review', 'submitted'],
    totalExpended: '0.00',
    overspentBy: null,
  });

  const grants = async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/api\/v1\/grants/, '');
    const method = req.method();

    // list_opportunities: active only by default, deadline first, NULLs last, then id.
    if (path === '' && method === 'GET') {
      const activeOnly = url.searchParams.get('active_only') !== 'false';
      const rows = state.opportunities
        .filter((o) => !activeOnly || o.isActive === true)
        .sort((a, b) => {
          const [da, db] = [a.deadlineDate as string | null, b.deadlineDate as string | null];
          if ((da == null) !== (db == null)) return da == null ? 1 : -1;
          if (da != null && db != null && da !== db) return da < db ? -1 : 1;
          return String(a.id) < String(b.id) ? -1 : 1;
        });
      return json(route, rows);
    }
    if (path === '/applications' && method === 'POST') {
      const body = req.postDataJSON() as Row;
      const bad = refuseApplication(body);
      if (bad) return json(route, { detail: [{ loc: ['body', bad.loc], msg: bad.msg }] }, 422);
      // create_application: the opportunity, then the assignee, before anything is written.
      if (body.opportunityId && !state.opportunities.some((o) => o.id === body.opportunityId)) {
        return json(route, { detail: 'Grant opportunity not found' }, 400);
      }
      if (body.assignedTo) {
        const member = MEMBERS.find((m) => m.id === body.assignedTo);
        if (!member) return json(route, { detail: 'Invalid Assigned user' }, 400);
        if (!CURRENT.includes(member.status)) {
          return json(route, { detail: 'Only current members can be chosen as the assignee' }, 400);
        }
      }
      const status = (body.applicationStatus as string | undefined) ?? 'researching';
      const app: Row = {
        id: NEW_ID,
        organizationId: ORG,
        opportunityId: body.opportunityId ?? null,
        grantProgramName: body.grantProgramName ?? null,
        grantAgency: body.grantAgency ?? null,
        applicationStatus: status,
        amountRequested: money(body.amountRequested),
        amountAwarded: money(body.amountAwarded),
        matchAmount: money(body.matchAmount),
        matchSource: body.matchSource ?? null,
        applicationDeadline: body.applicationDeadline ?? null,
        submittedDate: body.submittedDate ?? null,
        awardDate: body.awardDate ?? null,
        grantStartDate: body.grantStartDate ?? null,
        grantEndDate: body.grantEndDate ?? null,
        projectDescription: body.projectDescription ?? null,
        narrativeSummary: body.narrativeSummary ?? null,
        budgetSummary: body.budgetSummary ?? null,
        keyContacts: body.keyContacts ?? null,
        federalAwardId: body.federalAwardId ?? null,
        nfirsCompliant: null,
        performancePeriodMonths: body.performancePeriodMonths ?? null,
        reportingFrequency: body.reportingFrequency ?? null,
        nextReportDue: body.nextReportDue ?? null,
        finalReportDue: body.finalReportDue ?? null,
        assignedTo: body.assignedTo ?? null,
        priority: (body.priority as string | undefined) ?? 'medium',
        linkedCampaignId: null,
        notes: body.notes ?? null,
        createdBy: ME_ID,
        createdAt: at,
        updatedAt: at,
        grantNotes: [
          {
            id: '00000000-0000-4000-8000-000000000291',
            applicationId: NEW_ID,
            noteType: 'status_change',
            content: `Application created with status: ${status}`,
            metadata: { new_status: status },
            createdBy: ME_ID,
            createdByName: me,
            createdAt: at,
          },
        ],
      };
      state.application = app;
      return json(route, detail(app), 201);
    }
    if (path === `/applications/${NEW_ID}` && method === 'GET' && state.application) {
      return json(route, detail(state.application));
    }
    return route.fallback();
  };

  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['grants'], module_settings: {} })
  );
  await page.route('**/api/v1/users', (route) =>
    json(
      route,
      MEMBERS.map((m) => ({
        ...m,
        username: `${m.first_name}.${m.last_name}`.toLowerCase(),
        email: `${m.first_name}.${m.last_name}@example.com`.toLowerCase(),
      }))
    )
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

/** formatDate() of a calendar date, as M/D/YYYY. */
const shown = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return `${m ?? 0}/${d ?? 0}/${y ?? 0}`;
};

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8in-grant-application', async ({ page }) => {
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
  // Every write the app sends, whoever answers it.
  page.on('request', (r) => {
    if (r.method() === 'GET' || !r.url().includes('/api/v1/')) return;
    let body: unknown = null;
    try {
      body = r.postDataJSON();
    } catch {
      body = r.postData();
    }
    state.writes.push({ method: r.method(), path: new URL(r.url()).pathname, body });
  });
  // The fixtures' catch-all answers `{}`; a GET answered that way is one this
  // capture forgot to mock.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  const f = fixtures();

  await prepare(page);
  await page.clock.setFixedTime(f.now);
  await signIn(page, { permissions: [...TEST_USER.permissions, 'fundraising.view', 'fundraising.manage'] });
  await mock(page, f);
  await page.goto('/grants/opportunities');
  await settle(page);

  const main = page.getByRole('main');
  const field = (id: string) => main.locator(`#${id}`);
  const card = main.locator('div.card').filter({ has: page.getByRole('heading', { name: OPPORTUNITY, exact: true }) });

  const type = async (id: string, value: string, delay = 15) => {
    const box = field(id);
    await centre(page, box);
    await tap(page, box);
    await box.pressSequentially(value, { delay });
    await page.waitForTimeout(150);
  };

  await recordShots(page, '8in-grant-application', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: 'Grant Opportunities', exact: true })).toBeVisible();
      await expect(main.locator('div.card h3').first()).toHaveText(OPPORTUNITY);
      await expect(card.getByText(AGENCY, { exact: true })).toBeVisible();
      await expect(card.getByText('$5,000 - $50,000', { exact: true })).toBeVisible();
      await expect(card.getByText(shown(f.deadline), { exact: true })).toBeVisible();
      const start = card.getByRole('link', { name: 'Start Application' });
      await expect(start).toHaveAttribute('href', `/grants/applications/new?opportunity_id=${OPP_ID}`);
      await centre(page, start);
      await page.waitForTimeout(800);
      await tap(page, start);
      await page.waitForURL(`**/grants/applications/new?opportunity_id=${OPP_ID}`);
      await expect(main.getByRole('heading', { name: 'New Grant Application', exact: true })).toBeVisible();
      await expect(
        main.getByText('Only the program name and agency are required. You can add the rest later.')
      ).toBeVisible();
      await page.waitForLoadState('networkidle');
      await settle(page);
    });

    await shot('linked', async () => {
      const picker = field('opportunityId');
      await expect(picker).toHaveValue(OPP_ID);
      await expect(picker.locator('option:checked')).toHaveText(`${OPPORTUNITY} (${AGENCY})`);
      // Only the link carries over: the name and agency start blank.
      await expect(field('grantProgramName')).toHaveValue('');
      await expect(field('grantAgency')).toHaveValue('');
      await expect(field('grantProgramName')).toHaveAttribute('aria-required', 'true');
      await expect(field('grantAgency')).toHaveAttribute('aria-required', 'true');
      await centre(page, picker);
      await page.waitForTimeout(900);
      await type('grantProgramName', PROGRAM);
      await type('grantAgency', AGENCY);
    });

    await shot('people', async () => {
      const priority = field('priority');
      await centre(page, priority);
      await expect(priority.locator('option')).toHaveText(['Low', 'Medium', 'High', 'Critical']);
      await expect(priority).toHaveValue('medium');
      await page.waitForTimeout(500);
      await choose(page, priority, 'high');
      await expect(priority.locator('option:checked')).toHaveText('High');
      const assignee = field('assignedTo');
      await centre(page, assignee);
      // Current members only: the one who has left is not listed.
      await expect(assignee.locator('option')).toHaveText(['Unassigned', 'Marcus Ellery', 'Joan Pryor', 'Alex Tester']);
      await expect(assignee).toHaveValue('');
      await choose(page, assignee, ASSIGNEE_ID);
      await expect(assignee.locator('option:checked')).toHaveText('Joan Pryor');
      await page.waitForTimeout(400);
    });

    await shot('funding', async () => {
      await expect(main.getByRole('heading', { name: 'Funding Details', exact: true })).toBeVisible();
      await type('amountRequested', '42000', 60);
      await expect(field('amountRequested')).toHaveValue('42000');
      const deadline = field('applicationDeadline');
      await centre(page, deadline);
      await expect(deadline).toHaveValue('');
      await page.waitForTimeout(400);
      await tap(page, deadline);
      await deadline.fill(f.deadline);
      await deadline.blur();
      await expect(deadline).toHaveValue(f.deadline);
      await page.waitForTimeout(500);
    });

    await shot('create', async () => {
      await type('projectDescription', PROJECT, 10);
      await page.waitForTimeout(300);
      const status = field('applicationStatus');
      await centre(page, status);
      await expect(status).toHaveValue('researching');
      await expect(status.locator('option:checked')).toHaveText('Researching');
      await page.waitForTimeout(900);
      const create = main.getByRole('button', { name: 'Create Application', exact: true });
      await centre(page, create);
      await page.waitForTimeout(200);
      expect(state.writes).toEqual([]);
      await tap(page, create);
      await page.waitForURL(`**/grants/applications/${NEW_ID}`);
      await page.getByText('Application created.', { exact: true }).first().waitFor();
    });

    await shot('landed', async () => {
      const heading = main.getByRole('heading', { name: PROGRAM, exact: true });
      await heading.waitFor();
      await expect(heading.locator('xpath=../div[1]/span/span[2]')).toHaveText('Researching');
      await expect(heading.locator('xpath=../div[1]/span/span[3]')).toHaveText('High');
      await expect(main.getByText(AGENCY, { exact: true })).toBeVisible();
      const requested = main.getByRole('listitem').filter({ hasText: /^Amount Requested/ });
      await expect(requested).toHaveText('Amount Requested $42,000.00');
      await expect(main.getByText(PROJECT, { exact: true })).toBeVisible();
      await page.waitForLoadState('networkidle');
      await centre(page, heading);
      await page.waitForTimeout(2200);
      const keyDates = main.locator('.card').filter({ has: page.getByRole('heading', { name: 'Key Dates' }) });
      const row = keyDates.locator('div.flex').filter({ hasText: /^Application Deadline/ });
      await expect(row).toHaveText(`Application Deadline${shown(f.deadline)}`);
      await centre(page, keyDates);
      await page.waitForTimeout(800);
    });
  });

  expect(state.writes).toEqual([
    {
      method: 'POST',
      path: '/api/v1/grants/applications',
      body: {
        grantProgramName: PROGRAM,
        grantAgency: AGENCY,
        opportunityId: OPP_ID,
        applicationStatus: 'researching',
        amountRequested: 42000,
        matchAmount: null,
        matchSource: null,
        applicationDeadline: f.deadline,
        submittedDate: null,
        awardDate: null,
        grantStartDate: null,
        grantEndDate: null,
        projectDescription: PROJECT,
        narrativeSummary: null,
        budgetSummary: null,
        keyContacts: null,
        federalAwardId: null,
        performancePeriodMonths: null,
        reportingFrequency: null,
        nextReportDue: null,
        finalReportDue: null,
        assignedTo: ASSIGNEE_ID,
        priority: 'high',
        notes: null,
      },
    },
  ]);
  expect([...state.unmocked]).toEqual([]);
});
