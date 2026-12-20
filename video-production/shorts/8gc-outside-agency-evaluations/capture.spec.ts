import { expect, test, type Page, type Request } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { DEFAULT_SETTINGS } from '../../../frontend/src/modules/scheduling/types/shiftSettings';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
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

/**
 * Short 8GC — "Evaluating Shifts With Another Agency", on a phone, as an
 * officer who holds both scheduling.manage and training.manage (handbook
 * 02-training, "Shifts on an outside agency's unit").
 *
 * Scheduling Administration → Settings → Outside Apparatus lists two outside
 * agencies, both with Evaluate shifts on … units unticked, as every agency
 * starts (`ExternalAgencyCreate.evaluate_shifts = False`). Ticking it for
 * Harlow Valley Ambulance is asserted to PATCH
 * /scheduling/external-hours/agencies/{id} with exactly
 * `{evaluate_shifts: true}`, and the page reads the toast the component
 * raises.
 *
 * Then Training Administration → Settings & Data → Shift Evaluations, whose
 * Outside shifts awaiting an evaluation list is served only once the agency
 * is evaluated (`outstanding_entries` returns nothing while no agency is):
 * two trainees' shifts on Medic 12, newest first, one Not started and one
 * Started. The pending/rejected rule (`_EVALUATED_ENTRY_STATUSES`) is
 * narrated over the list rather than staged. Preceptor link is pointed to
 * but not opened, so no link or QR code is ever on screen.
 *
 * Enter evaluation opens /scheduling/outside-shifts/{entry}/evaluations/
 * {scope}; the Preceptor is typed, then the call count, and Save draft is
 * asserted to PUT .../external/{entry}/{scope} with the preceptor's name,
 * the statistic and `submit: false`. Every name is invented. Every GET the
 * signIn fixtures' catch-all answers with `{}` is recorded and fails the
 * capture.
 */

const ID = '8gc-outside-agency-evaluations';
const ORG = 'org-1';
const ME = TEST_USER.id;
const STAMP = zoned(zoneDay(-30), 10, 0).toISOString();

const PERMISSIONS = [...TEST_USER.permissions, 'scheduling.manage', 'training.view', 'training.manage'];
const OFFICER = {
  ...TEST_USER,
  username: 'mellis',
  email: 'morgan.ellis@example.org',
  first_name: 'Morgan',
  last_name: 'Ellis',
  permissions: PERMISSIONS,
};

const HARLOW = 'ag-harlow';
const AGENCY_NAME = 'Harlow Valley Ambulance';
const UNIT_NAME = 'Medic 12';

const state = {
  agencies: [
    {
      id: HARLOW,
      name: AGENCY_NAME,
      is_active: true,
      evaluate_shifts: false,
      apparatus: [
        { id: 'ap-m12', agency_id: HARLOW, name: UNIT_NAME, apparatus_type: 'ALS Ambulance', is_active: true },
      ],
    },
    {
      id: 'ag-pine',
      name: 'Pine Hollow Fire Company',
      is_active: true,
      evaluate_shifts: false,
      apparatus: [{ id: 'ap-e3', agency_id: 'ag-pine', name: 'Engine 3', apparatus_type: 'Engine', is_active: true }],
    },
  ],
  patches: [] as { path: string; body: Record<string, unknown> }[],
  saves: [] as { path: string; body: Record<string, unknown> }[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

const evaluated = () => state.agencies.some((a) => a.evaluate_shifts);

const DEVON = { id: 'u-devon', name: 'Devon Albright', enrollment: 'enr-devon' };
const PRIYA = { id: 'u-priya', name: 'Priya Natarajan', enrollment: 'enr-priya' };
const PROGRAM = 'EMT Internship';
const DEVON_DAY = zoneDay(-2);
const PRIYA_DAY = zoneDay(-5);

const outsideRow = (
  entry: string,
  who: typeof DEVON,
  day: Date,
  status: 'needed' | 'draft'
): Record<string, unknown> => ({
  entry_id: entry,
  member_id: who.id,
  member_name: who.name,
  shift_date: dayKey(day),
  start_at: zoned(day, 7, 0).toISOString(),
  end_at: zoned(day, 19, 0).toISOString(),
  agency_name: AGENCY_NAME,
  apparatus_name: UNIT_NAME,
  evaluation_status: status,
  scope_key: who.enrollment,
});

// `outstanding_entries`: newest shift first.
const OUTSTANDING = [
  outsideRow('ex-devon', DEVON, DEVON_DAY, 'needed'),
  outsideRow('ex-priya', PRIYA, PRIYA_DAY, 'draft'),
];

const TEMPLATE = {
  id: 'tpl-emt',
  version: 1,
  name: 'EMT Shift Evaluation',
  scale: [
    { value: 1, label: 'Unsatisfactory' },
    { value: 2, label: 'Needs improvement' },
    { value: 3, label: 'Meets expectations' },
    { value: 4, label: 'Exceeds expectations' },
  ],
  allow_not_applicable: true,
  not_applicable_label: 'Not observed',
  comment_required_at_or_below: 2,
  header_fields: [],
  statistics: ['calls', 'transports'],
  sections: [
    {
      key: 'sec-care',
      title: 'Patient Care',
      column_heading: 'Rating',
      items: [
        { key: 'it-assess', label: 'Patient assessment', description: null, comment_always_required: false },
        { key: 'it-vitals', label: 'Vital signs', description: null, comment_always_required: false },
        { key: 'it-handoff', label: 'Hospital handoff report', description: null, comment_always_required: false },
      ],
    },
  ],
  closing_comments_label: 'Preceptor comments',
  closing_comments_hint: null,
};

const REQUIREMENT = {
  member_id: DEVON.id,
  member_name: DEVON.name,
  seat: null,
  scope_key: DEVON.enrollment,
  program_names: [PROGRAM],
  required: true,
  template_options: [{ id: TEMPLATE.id, name: TEMPLATE.name }],
  evaluation: null,
};

const occasion = {
  occasion: 'external',
  shift_id: null,
  external_shift_id: 'ex-devon',
  shift_date: dayKey(DEVON_DAY),
  shift_start: zoned(DEVON_DAY, 7, 0).toISOString(),
  shift_end: zoned(DEVON_DAY, 19, 0).toISOString(),
  // `occasion_for_entry`: the agency and the unit.
  unit_label: `${AGENCY_NAME} ${UNIT_NAME}`,
  platoon: null,
};

const FORM = {
  ...occasion,
  requirement: REQUIREMENT,
  template: TEMPLATE,
  template_id: TEMPLATE.id,
  evaluation: null,
  // No call log for an outside shift: the statistics are typed in.
  prefill_statistics: {},
};

const ROSTER = { ...occasion, requirements: [REQUIREMENT] };

const savedEvaluation = (body: Record<string, unknown>) => ({
  id: 'ev-devon',
  member_id: DEVON.id,
  member_name: DEVON.name,
  evaluator_id: ME,
  evaluator_name: `${OFFICER.first_name} ${OFFICER.last_name}`,
  ...occasion,
  preceptor_name: body.preceptor_name ?? null,
  via_preceptor_link: false,
  link_created_by_member: false,
  scope_key: DEVON.enrollment,
  program_names: [PROGRAM],
  template_id: TEMPLATE.id,
  template_version: 1,
  template: TEMPLATE,
  status: 'draft',
  header_values: {},
  statistics: body.statistics ?? {},
  responses: body.responses ?? {},
  closing_comments: null,
  average_rating: null,
  rated_count: 0,
  low_rating_count: 0,
  submitted_at: null,
  updated_at: zoned(zoneDay(0), 10, 5).toISOString(),
});

const body = (request: Request) => request.postDataJSON() as Record<string, unknown>;
const path = (request: Request) => new URL(request.url()).pathname.replace(/^\/api\/v1/, '');

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/auth/me', (route) => json(route, OFFICER));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['scheduling', 'training'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/attention')) return json(route, { decides: false, pending: 0 });
    return json(route, { items: [], total: 0, skip: 0, limit: 1 });
  });
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/training/module-config/config', (route) =>
    json(route, { practical_skills_method: 'shift_signoffs' })
  );
  await page.route('**/api/v1/organization/settings', (route) =>
    json(route, {
      contact_info_visibility: { enabled: true, show_email: false, show_phone: false, show_mobile: false },
    })
  );
  // The Scheduling Administration shell's own reads.
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    (route) => json(route, [])
  );
  await page.route('**/api/v1/scheduling/templates**', (route) => json(route, []));
  await page.route(
    (url) => url.pathname === '/api/v1/scheduling/apparatus',
    (route) => json(route, [])
  );
  await page.route('**/api/v1/scheduling/shift-settings', (route) =>
    json(route, { settings: DEFAULT_SETTINGS, stored: true })
  );

  await page.route(
    (url) => url.pathname === '/api/v1/scheduling/external-hours/agencies',
    (route) => json(route, { agencies: state.agencies })
  );
  await page.route('**/api/v1/scheduling/external-hours/agencies/*', (route) => {
    const request = route.request();
    if (request.method() !== 'PATCH') return route.fallback();
    const sent = body(request);
    state.patches.push({ path: path(request), body: sent });
    const id = path(request).split('/').pop() ?? '';
    const agency = state.agencies.find((a) => a.id === id);
    if (!agency) return json(route, { detail: 'Outside agency not found' }, 404);
    if (typeof sent.evaluate_shifts === 'boolean') agency.evaluate_shifts = sent.evaluate_shifts;
    return json(route, agency);
  });

  // Training Administration → Settings & Data → Shift Evaluations.
  await page.route(
    (url) => url.pathname === '/api/v1/training/shift-evaluation-templates',
    (route) =>
      json(route, [
        {
          ...TEMPLATE,
          organization_id: ORG,
          description: null,
          is_active: true,
          evaluator_rule: 'shift_officer',
          evaluated_seats: [],
          program_names: [PROGRAM],
          is_general_form: false,
          created_at: STAMP,
          updated_at: STAMP,
        },
      ])
  );
  await page.route(
    (url) => url.pathname === '/api/v1/training/shift-evaluation-templates/settings',
    (route) =>
      json(route, {
        general_shift_evaluation_template_id: null,
        general_shift_evaluation_mode: 'off',
        one_shift_evaluation_for_multiple_programs: false,
        shift_evaluation_link_days: 7,
      })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/training/shift-evaluations/external/outstanding',
    (route) => json(route, evaluated() ? OUTSTANDING : [])
  );

  // The evaluation page for Devon's shift.
  await page.route(
    (url) => url.pathname === '/api/v1/training/shift-evaluations/external/ex-devon',
    (route) => json(route, ROSTER)
  );
  await page.route(
    (url) => url.pathname === `/api/v1/training/shift-evaluations/external/ex-devon/${DEVON.enrollment}`,
    (route) => {
      const request = route.request();
      if (request.method() !== 'PUT') return json(route, FORM);
      const sent = body(request);
      state.saves.push({ path: path(request), body: sent });
      return json(route, savedEvaluation(sent));
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test(`capture ${ID}`, async ({ page }) => {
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
    if (r.url().includes('/api/v1/') && r.method() !== 'GET') state.writes.push(`${r.method()} ${path(r)}`);
  });
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await page.clock.setFixedTime(zoned(zoneDay(0), 10, 0));
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto('/scheduling/admin/settings/outside-apparatus');
  await settle(page);

  const main = page.getByRole('main');
  const harlow = main.getByRole('region', { name: AGENCY_NAME });
  const pine = main.getByRole('region', { name: 'Pine Hollow Fire Company' });
  const evaluate = harlow.getByRole('checkbox', { name: /^Evaluate shifts on Harlow Valley Ambulance's units/ });
  await evaluate.waitFor();
  await expect(evaluate).not.toBeChecked();
  await expect(
    pine.getByRole('checkbox', { name: /^Evaluate shifts on Pine Hollow Fire Company's units/ })
  ).not.toBeChecked();
  await page.evaluate(() => window.scrollTo(0, 0));

  const outside = main.locator('section').filter({
    has: page.getByRole('heading', { name: 'Outside shifts awaiting an evaluation' }),
  });
  const rows = outside.getByRole('listitem');
  const devonRow = rows.filter({ hasText: DEVON.name });
  const priyaRow = rows.filter({ hasText: PRIYA.name });

  await recordShots(page, ID, async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1000);
      await centre(page, harlow);
      await page.waitForTimeout(600);
    });

    await shot(
      'tick',
      async () => {
        await centre(page, evaluate);
        await page.waitForTimeout(700);
        await tap(page, evaluate);
        await expect(evaluate).toBeChecked();
        expect(state.patches).toEqual([
          { path: `/scheduling/external-hours/agencies/${HARLOW}`, body: { evaluate_shifts: true } },
        ]);
        await page.getByRole('status').filter({ hasText: 'Shift evaluations turned on' }).waitFor();
        await page.waitForTimeout(300);
      },
      async () => {
        await page.goto('/training/admin?page=settings&tab=shift-evaluations');
        await settle(page);
        await devonRow.waitFor();
        await page.waitForTimeout(400);
      }
    );

    await shot('list', async () => {
      await centre(page, outside.getByRole('heading', { name: 'Outside shifts awaiting an evaluation' }));
      await expect(rows).toHaveCount(2);
      await expect(rows.first()).toContainText(DEVON.name);
      await expect(devonRow.getByText('Not started', { exact: true })).toBeVisible();
      await expect(priyaRow.getByText('Started', { exact: true })).toBeVisible();
      await expect(devonRow).toContainText(`${AGENCY_NAME} ${UNIT_NAME}`);
      await expect(devonRow).toContainText('7:00 AM–7:00 PM');
      await page.waitForTimeout(800);
    });

    await shot('who', async () => {
      await centre(page, devonRow);
      await page.waitForTimeout(800);
    });

    await shot('pending', async () => {
      await centre(page, priyaRow);
      await expect(priyaRow.getByRole('link', { name: 'Continue' })).toBeVisible();
      await page.waitForTimeout(800);
    });

    await shot('link', async () => {
      const link = devonRow.getByRole('button', { name: 'Preceptor link' });
      await centre(page, link);
      await expect(link).toBeVisible();
      await page.waitForTimeout(800);
    });

    await shot('enter', async () => {
      await tap(page, devonRow.getByRole('link', { name: 'Enter evaluation' }));
      const preceptor = page.getByRole('textbox', { name: 'Preceptor', exact: true });
      await preceptor.waitFor();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(`${TEMPLATE.name} — ${DEVON.name}`);
      await expect(main.getByText(new RegExp(`${AGENCY_NAME} ${UNIT_NAME} · ${PROGRAM}$`))).toBeVisible();
      await page.waitForTimeout(300);
      await tap(page, preceptor);
      await preceptor.pressSequentially('Sam Whitfield', { delay: 35 });
      const calls = page.getByRole('textbox', { name: 'Number of Calls' });
      await centre(page, calls);
      await tap(page, calls);
      await calls.pressSequentially('4', { delay: 35 });
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      });
      await tap(page, page.getByRole('button', { name: 'Save draft' }));
      await page.getByRole('status').filter({ hasText: 'Draft saved' }).first().waitFor();
      expect(state.saves).toEqual([
        {
          path: `/training/shift-evaluations/external/ex-devon/${DEVON.enrollment}`,
          body: {
            template_id: TEMPLATE.id,
            header_values: {},
            statistics: { calls: 4 },
            responses: {},
            closing_comments: null,
            preceptor_name: 'Sam Whitfield',
            submit: false,
          },
        },
      ]);
      await expect(page.getByText('Draft saved', { exact: true }).first()).toBeVisible();
      await page.waitForTimeout(400);
    });
  });

  expect(state.writes).toEqual([
    `PATCH /scheduling/external-hours/agencies/${HARLOW}`,
    `PUT /training/shift-evaluations/external/ex-devon/${DEVON.enrollment}`,
  ]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
