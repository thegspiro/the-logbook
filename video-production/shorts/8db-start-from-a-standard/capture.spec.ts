import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
  ZONE,
  centre,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8DB — "Start Your Screenings From NFPA 1582", on a phone, as a
 * medical officer holding medical_screening.view and .manage.
 *
 * The Requirements tab opens where 8CJ left it: Drug Screening, and the
 * Electrocardiogram (ECG) and Hearing (audiometry) components already
 * adopted from NFPA 1582. Start from a standard opens the window, served as
 * `list_standards` builds it from `screening_standards.NFPA_1582`, with those
 * two components carrying their requirement ids, so the dialog shows them
 * ticked, disabled and "already added". Choose all ticks the other eleven;
 * Chest X-ray is unticked (its own description says it is clinically
 * indicated), Required for duty is ticked on Physical examination, and
 * Add 10 requirements is asserted to POST
 * /medical-screening/standards/nfpa_1582/adopt with exactly those ten
 * components, in the standard's order, and the one duty flag. The mocked
 * response builds each requirement as `adopt_components` does (12 months,
 * every member, active, grace period 0, standard_reference "NFPA 1582").
 *
 * Physical examination is then edited: the form opens with Grace Period 0
 * and Standard "NFPA 1582", the grace period is raised to 30, and Save
 * Changes is asserted to PUT /medical-screening/requirements/{id} with every
 * field the form owns. Reopening the window shows Chest X-ray as the only
 * component left and the standard's own note to check it against the
 * department's edition.
 *
 * No member, record or result is shown anywhere. Every GET the signIn
 * fixtures' catch-all answers with `{}` is recorded and fails the capture.
 */

const ORG = 'org-1';
const STAMP = zoned(zoneDay(-60), 10, 0).toISOString();
const PERMISSIONS = [...TEST_USER.permissions, 'medical_screening.view', 'medical_screening.manage'];

const ANNUAL = 'Part of the NFPA 1582 annual medical evaluation.';

/** `screening_standards.NFPA_1582`, as `list_standards` returns it. */
const COMPONENTS: [string, string, string, string][] = [
  ['medical_history', 'Medical history', 'physical_exam', `${ANNUAL} Medical and occupational history review.`],
  ['physical_exam', 'Physical examination', 'physical_exam', `${ANNUAL} Examination by the department's physician.`],
  ['vital_signs', 'Vital signs', 'physical_exam', ANNUAL],
  ['body_composition', 'Body composition', 'fitness_assessment', ANNUAL],
  ['vision', 'Vision testing', 'vision_hearing', ANNUAL],
  ['hearing', 'Hearing (audiometry)', 'vision_hearing', ANNUAL],
  ['pulmonary', 'Pulmonary function (spirometry)', 'physical_exam', ANNUAL],
  ['ecg', 'Electrocardiogram (ECG)', 'physical_exam', ANNUAL],
  ['laboratory', 'Laboratory blood work', 'physical_exam', ANNUAL],
  [
    'chest_xray',
    'Chest X-ray',
    'physical_exam',
    'Performed as clinically indicated rather than every year; set the interval your physician uses, or leave this component off.',
  ],
  ['cancer_screening', 'Cancer screening', 'physical_exam', ANNUAL],
  ['immunizations', 'Immunizations and infectious-disease screening', 'medical_clearance', ANNUAL],
  ['fitness', 'Fitness evaluation', 'fitness_assessment', ANNUAL],
];

const STANDARD = {
  key: 'nfpa_1582',
  name: 'NFPA 1582 annual medical evaluation',
  reference: 'NFPA 1582',
  note: "A summary of the components NFPA 1582's annual medical evaluation covers. Check each against the edition your department follows and adjust intervals to match it.",
};

interface Requirement {
  id: string;
  name: string;
  screening_type: string;
  description: string | null;
  frequency_months: number | null;
  applies_to_roles: string[] | null;
  is_active: boolean;
  grace_period_days: number;
  hard_limit_months: number | null;
  required_for_duty: boolean;
  standard_reference: string | null;
  standard_component_key: string | null;
}

/** What Applies to Positions offers; both requirements here apply to everyone. */
const POSITIONS = [
  { id: 'pos-firefighter', name: 'Firefighter', slug: 'firefighter' },
  { id: 'pos-lieutenant', name: 'Lieutenant', slug: 'lieutenant' },
];

const requirementOf = (r: Requirement) => ({
  ...r,
  organization_id: ORG,
  standard_cost: null,
  position_costs: [],
  billing_cadence: 'per_visit',
  due_basis: 'after_visit',
  due_month: null,
  due_day: null,
  applies_to_positions: [],
  created_at: STAMP,
  updated_at: STAMP,
});

/** One requirement per component, as `adopt_components` creates it. */
function adopted(componentKey: string, requiredForDuty: boolean): Requirement {
  const [key = '', name = componentKey, type = '', description = ''] =
    COMPONENTS.find(([k]) => `nfpa1582.${k}` === componentKey) ?? [];
  return {
    id: `req-${key}`,
    name,
    screening_type: type,
    description,
    frequency_months: 12,
    applies_to_roles: null,
    is_active: true,
    grace_period_days: 0,
    hard_limit_months: null,
    required_for_duty: requiredForDuty,
    standard_reference: STANDARD.reference,
    standard_component_key: componentKey,
  };
}

const state = {
  requirements: [
    {
      id: 'req-drug-screening',
      name: 'Drug Screening',
      screening_type: 'drug_screening',
      description: null,
      frequency_months: 12,
      applies_to_roles: null,
      is_active: true,
      grace_period_days: 30,
      hard_limit_months: null,
      required_for_duty: false,
      standard_reference: null,
      standard_component_key: null,
    },
    adopted('nfpa1582.ecg', true),
    adopted('nfpa1582.hearing', false),
  ] as Requirement[],
  adopts: [] as Record<string, unknown>[],
  puts: [] as Record<string, unknown>[],
  unmocked: new Set<string>(),
};

/** The list endpoint orders by name, then id. */
const listed = () =>
  [...state.requirements].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)).map(requirementOf);

function standardsOf() {
  const taken = new Map(state.requirements.map((r) => [r.standard_component_key, r.id]));
  return [
    {
      ...STANDARD,
      components: COMPONENTS.map(([key, name, type, description]) => ({
        key: `nfpa1582.${key}`,
        name,
        screening_type: type,
        description,
        frequency_months: 12,
        adopted_requirement_id: taken.get(`nfpa1582.${key}`) ?? null,
      })),
    },
  ];
}

async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, {
      configured: true,
      enabled_modules: ['scheduling', 'training', 'medical_screening'],
      module_settings: {},
    })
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
  await page.route('**/api/v1/medical-screening/records**', (route) => json(route, []));
  await page.route('**/api/v1/medical-screening/expiring**', (route) => json(route, []));
  await page.route('**/api/v1/medical-screening/positions', (route) => json(route, POSITIONS));
  await page.route(
    (url) => url.pathname === '/api/v1/medical-screening/requirements',
    (route) => json(route, listed())
  );
  await page.route('**/api/v1/medical-screening/requirements/req-physical_exam', (route) => {
    const request = route.request();
    if (request.method() !== 'PUT') return json(route, { detail: 'unexpected' }, 405);
    const sent = request.postDataJSON() as Record<string, unknown>;
    state.puts.push(sent);
    const current = state.requirements.find((r) => r.id === 'req-physical_exam');
    if (!current) return json(route, { detail: 'Requirement not found' }, 404);
    current.grace_period_days = Number(sent.grace_period_days);
    return json(route, requirementOf(current));
  });
  await page.route('**/api/v1/medical-screening/standards', (route) => json(route, standardsOf()));
  await page.route('**/api/v1/medical-screening/standards/nfpa_1582/adopt', (route) => {
    const request = route.request();
    if (request.method() !== 'POST') return json(route, { detail: 'unexpected' }, 405);
    const sent = request.postDataJSON() as { components: { key: string; required_for_duty: boolean }[] };
    state.adopts.push(sent);
    const created = sent.components.map(({ key, required_for_duty }) => {
      const requirement = adopted(key, required_for_duty);
      state.requirements.push(requirement);
      return requirementOf(requirement);
    });
    return json(route, { created, skipped: [] }, 201);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8db-start-from-a-standard', async ({ page }) => {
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
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await page.clock.setFixedTime(zoned(zoneDay(0), 10, 0));
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto('/medical-screening?tab=requirements');
  await settle(page);

  const main = page.getByRole('main');
  const cardOf = (name: string) =>
    main.locator('div.card').filter({ has: page.getByRole('heading', { name, exact: true }) });
  const requirementCards = main.locator('div.card').filter({ has: page.getByRole('button', { name: /^Edit / }) });
  await cardOf('Hearing (audiometry)').waitFor();
  await expect(requirementCards).toHaveCount(3);

  const start = main.getByRole('button', { name: 'Start from a standard' });
  const adopt = page.getByRole('dialog', { name: 'Start from a standard' });
  const pick = (name: string) => adopt.getByRole('checkbox', { name: new RegExp(`^${name.replace(/[()]/g, '\\$&')}`) });
  const dutyOf = (name: string) => adopt.getByRole('checkbox', { name: `Required for duty: ${name}` });
  const ecg = pick('Electrocardiogram (ECG)');
  const hearing = pick('Hearing (audiometry)');
  const xray = pick('Chest X-ray');
  const physical = pick('Physical examination');

  const form = page.getByRole('dialog', { name: 'Edit Screening Requirement' });
  const grace = form.locator('#req-grace');
  const standardField = form.locator('#req-standard');

  await recordShots(page, '8db-start-from-a-standard', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(800);
      await centre(page, start);
      await page.waitForTimeout(300);
      await tap(page, start);
      await adopt.waitFor();
      await expect(adopt.getByText(STANDARD.name, { exact: true })).toBeVisible();
    });

    await shot('window', async () => {
      await expect(adopt.getByRole('checkbox')).toHaveCount(13 + 11);
      const vitals = adopt.getByText('Vital signs', { exact: true });
      await centre(page, vitals);
      await expect(adopt.getByText('Physical Exam — every 12 months').first()).toBeVisible();
      await page.waitForTimeout(800);
    });

    await shot('already', async () => {
      for (const done of [hearing, ecg]) {
        await expect(done).toBeChecked();
        await expect(done).toBeDisabled();
      }
      await expect(adopt.getByText(/ — already added$/)).toHaveCount(2);
      await expect(dutyOf('Electrocardiogram (ECG)')).toHaveCount(0);
      await centre(page, adopt.getByText('Physical Exam — every 12 months — already added'));
      await page.waitForTimeout(800);
    });

    const addButton = (n: number) => adopt.getByRole('button', { name: `Add ${n} requirements` });
    await shot('all', async () => {
      const chooseAll = adopt.getByRole('button', { name: 'Choose all' });
      await tap(page, chooseAll);
      await expect(addButton(11)).toBeAttached();
      await expect(xray).toBeChecked();
      await tap(page, xray);
      await expect(xray).not.toBeChecked();
      await expect(addButton(10)).toBeAttached();
      await page.waitForTimeout(300);
    });

    await shot('add', async () => {
      await expect(physical).toBeChecked();
      await page.waitForTimeout(200);
      await tap(page, dutyOf('Physical examination'));
      await expect(dutyOf('Physical examination')).toBeChecked();
      await page.waitForTimeout(400);
      await tap(page, addButton(10));
      await expect.poll(() => state.adopts.length).toBe(1);
      expect(state.adopts[0]).toEqual({
        components: [
          { key: 'nfpa1582.medical_history', required_for_duty: false },
          { key: 'nfpa1582.physical_exam', required_for_duty: true },
          { key: 'nfpa1582.vital_signs', required_for_duty: false },
          { key: 'nfpa1582.body_composition', required_for_duty: false },
          { key: 'nfpa1582.vision', required_for_duty: false },
          { key: 'nfpa1582.pulmonary', required_for_duty: false },
          { key: 'nfpa1582.laboratory', required_for_duty: false },
          { key: 'nfpa1582.cancer_screening', required_for_duty: false },
          { key: 'nfpa1582.immunizations', required_for_duty: false },
          { key: 'nfpa1582.fitness', required_for_duty: false },
        ],
      });
      await expect(adopt).toBeHidden();
      await expect(page.getByText('Added 10 requirements from NFPA 1582')).toBeVisible();
      await expect(requirementCards).toHaveCount(13);
      await page.waitForTimeout(200);
    });

    await shot('grace', async () => {
      const card = cardOf('Physical examination');
      await expect(card.getByText('Required for duty', { exact: true })).toBeVisible();
      await expect(card.getByText('NFPA 1582', { exact: true })).toBeVisible();
      await page.waitForTimeout(300);
      await tap(page, card.getByRole('button', { name: 'Edit Physical examination' }));
      await form.waitFor();
      await expect(grace).toHaveValue('0');
      await expect(standardField).toHaveValue('NFPA 1582');
      await tap(page, grace);
      await grace.fill('');
      await grace.pressSequentially('30', { delay: 100 });
      await expect(grace).toHaveValue('30');
      await page.waitForTimeout(200);
      const save = form.getByRole('button', { name: 'Save Changes' });
      await tap(page, save);
      await expect.poll(() => state.puts.length).toBe(1);
      expect(state.puts[0]).toEqual({
        name: 'Physical examination',
        screening_type: 'physical_exam',
        description: `${ANNUAL} Examination by the department's physician.`,
        frequency_months: 12,
        due_basis: 'after_visit',
        due_month: null,
        due_day: null,
        applies_to_roles: null,
        is_active: true,
        grace_period_days: 30,
        hard_limit_months: null,
        required_for_duty: true,
        standard_reference: 'NFPA 1582',
        standard_cost: null,
        position_costs: null,
        billing_cadence: 'per_visit',
      });
      await expect(form).toBeHidden();
      await expect(page.getByText('Requirement updated')).toBeVisible();
    });

    await shot('check', async () => {
      await tap(page, start);
      await adopt.waitFor();
      const note = adopt.getByText(STANDARD.note);
      await expect(note).toBeVisible();
      await expect(adopt.getByRole('button', { name: 'Add 0 requirements' })).toBeDisabled();
      await expect(adopt.getByText(/ — already added$/)).toHaveCount(12);
      await expect(xray).toBeEnabled();
      await centre(page, xray);
      await page.waitForTimeout(900);
    });
  });

  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
