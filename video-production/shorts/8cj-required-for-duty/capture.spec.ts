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
 * Short 8CJ — "Which Screenings Decide Who Rides", on a phone, as a medical
 * officer holding medical_screening.view and .manage.
 *
 * The Medical Screening page opens on Requirements with two requirements,
 * neither marked Required for duty. The Annual Physical is edited, Required
 * for duty ticked (its hint is the form's own sentence), and Save Changes is
 * asserted to PUT /medical-screening/requirements/{id} with every field the
 * form owns and required_for_duty true (the edit path sends explicit nulls
 * for its blank fields). The list then shows the red Required for duty badge.
 *
 * Start from a standard opens the NFPA 1582 window, served exactly as
 * `list_standards` builds it from `screening_standards.NFPA_1582` (13
 * components, none adopted). Electrocardiogram (ECG) is ticked with Required
 * for duty, and Hearing (audiometry) without; Add 2 requirements is asserted
 * to POST /medical-screening/standards/nfpa_1582/adopt with exactly those two
 * components and flags. The mocked response builds each requirement as
 * `adopt_components` does: the component's name, type, description and 12
 * months, applies_to_roles null, active, grace period 0, standard_reference
 * "NFPA 1582". The toast reads "Added 2 requirements from NFPA 1582" and the
 * list refetches to show them.
 *
 * No member, record or result is shown anywhere. Every GET the signIn
 * fixtures' catch-all answers with `{}` is recorded and fails the capture.
 */

const ORG = 'org-1';
const STAMP = zoned(zoneDay(-60), 10, 0).toISOString();
const PERMISSIONS = [...TEST_USER.permissions, 'medical_screening.view', 'medical_screening.manage'];

const PHYSICAL_ID = 'req-annual-physical';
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

const state = {
  requirements: [
    {
      id: PHYSICAL_ID,
      name: 'Annual Physical',
      screening_type: 'physical_exam',
      description: 'Yearly exam with the department physician.',
      frequency_months: 12,
      applies_to_roles: null,
      is_active: true,
      grace_period_days: 30,
      hard_limit_months: null,
      required_for_duty: false,
      standard_reference: null,
      standard_component_key: null,
    },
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
  ] as Requirement[],
  puts: [] as Record<string, unknown>[],
  adopts: [] as Record<string, unknown>[],
  unmocked: new Set<string>(),
};

function standardsOf() {
  const adopted = new Map(state.requirements.map((r) => [r.standard_component_key, r.id]));
  return [
    {
      ...STANDARD,
      components: COMPONENTS.map(([key, name, type, description]) => ({
        key: `nfpa1582.${key}`,
        name,
        screening_type: type,
        description,
        frequency_months: 12,
        adopted_requirement_id: adopted.get(`nfpa1582.${key}`) ?? null,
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
    (route) => json(route, state.requirements.map(requirementOf))
  );
  await page.route(`**/api/v1/medical-screening/requirements/${PHYSICAL_ID}`, (route) => {
    const request = route.request();
    if (request.method() !== 'PUT') return json(route, { detail: 'unexpected' }, 405);
    const sent = request.postDataJSON() as Record<string, unknown>;
    state.puts.push(sent);
    const current = state.requirements.find((r) => r.id === PHYSICAL_ID);
    if (!current) return json(route, { detail: 'Requirement not found' }, 404);
    Object.assign(current, { required_for_duty: sent.required_for_duty === true });
    return json(route, requirementOf(current));
  });
  await page.route('**/api/v1/medical-screening/standards', (route) => json(route, standardsOf()));
  await page.route('**/api/v1/medical-screening/standards/nfpa_1582/adopt', (route) => {
    const request = route.request();
    if (request.method() !== 'POST') return json(route, { detail: 'unexpected' }, 405);
    const sent = request.postDataJSON() as { components: { key: string; required_for_duty: boolean }[] };
    state.adopts.push(sent);
    // `adopt_components`: one ordinary requirement per new component.
    const created = sent.components.map(({ key, required_for_duty }) => {
      const [, name, type, description] = COMPONENTS.find(([k]) => `nfpa1582.${k}` === key) ?? ['', key, '', ''];
      const requirement: Requirement = {
        id: `req-${key.replace('nfpa1582.', '')}`,
        name,
        screening_type: type,
        description,
        frequency_months: 12,
        applies_to_roles: null,
        is_active: true,
        grace_period_days: 0,
        hard_limit_months: null,
        required_for_duty,
        standard_reference: STANDARD.reference,
        standard_component_key: key,
      };
      state.requirements.push(requirement);
      return requirementOf(requirement);
    });
    return json(route, { created, skipped: [] }, 201);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8cj-required-for-duty', async ({ page }) => {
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
  const physicalCard = main.locator('div.card').filter({ has: page.getByRole('heading', { name: 'Annual Physical' }) });
  const dutyBadge = (card: typeof physicalCard) => card.getByText('Required for duty', { exact: true });
  await physicalCard.waitFor();
  await expect(main.getByText('Required for duty', { exact: true })).toHaveCount(0);

  const form = page.getByRole('dialog', { name: 'Edit Screening Requirement' });
  const duty = form.getByRole('checkbox', { name: 'Required for duty' });
  const adopt = page.getByRole('dialog', { name: 'Start from a standard' });

  await recordShots(page, '8cj-required-for-duty', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1000);
      await centre(page, physicalCard);
      await page.waitForTimeout(1000);
      await tap(page, physicalCard.getByRole('button', { name: 'Edit Annual Physical' }));
      await form.waitFor();
    });

    await shot('mark', async () => {
      await expect(duty).not.toBeChecked();
      await centre(page, duty);
      await page.waitForTimeout(800);
      await tap(page, duty);
      await expect(duty).toBeChecked();
      await expect(
        form.getByText(
          'A member is cleared for duty only when every requirement marked this way, and that applies to their positions, is up to date.'
        )
      ).toBeVisible();
    });

    await shot('badge', async () => {
      const save = form.getByRole('button', { name: 'Save Changes' });
      await centre(page, save);
      await tap(page, save);
      await expect.poll(() => state.puts.length).toBe(1);
      expect(state.puts[0]).toEqual({
        name: 'Annual Physical',
        screening_type: 'physical_exam',
        description: 'Yearly exam with the department physician.',
        frequency_months: 12,
        due_basis: 'after_visit',
        due_month: null,
        due_day: null,
        applies_to_roles: null,
        is_active: true,
        grace_period_days: 30,
        hard_limit_months: null,
        required_for_duty: true,
        standard_reference: null,
        standard_cost: null,
        position_costs: null,
        billing_cadence: 'per_visit',
      });
      await expect(form).toBeHidden();
      await expect(page.getByText('Requirement updated')).toBeVisible();
      await expect(dutyBadge(physicalCard)).toBeVisible();
      await centre(page, physicalCard);
      await page.waitForTimeout(1000);
    });

    const ecg = adopt.getByRole('checkbox', { name: /^Electrocardiogram \(ECG\)/ });
    const hearing = adopt.getByRole('checkbox', { name: /^Hearing \(audiometry\)/ });
    const ecgDuty = adopt.getByRole('checkbox', { name: 'Required for duty: Electrocardiogram (ECG)' });
    const addButton = adopt.getByRole('button', { name: 'Add 2 requirements' });

    await shot('standard', async () => {
      await tap(page, main.getByRole('button', { name: 'Start from a standard' }));
      await adopt.waitFor();
      await expect(adopt.getByText(STANDARD.name, { exact: true })).toBeVisible();
      await expect(adopt.getByText(STANDARD.note)).toBeVisible();
      await page.waitForTimeout(1200);
    });

    await shot('choose', async () => {
      await centre(page, hearing);
      await tap(page, hearing);
      await expect(hearing).toBeChecked();
      await centre(page, ecg);
      await tap(page, ecg);
      await expect(ecg).toBeChecked();
      await tap(page, ecgDuty);
      await expect(ecgDuty).toBeChecked();
      await page.waitForTimeout(1200);
      await centre(page, addButton);
      await tap(page, addButton);
      await expect.poll(() => state.adopts.length).toBe(1);
      expect(state.adopts[0]).toEqual({
        components: [
          { key: 'nfpa1582.hearing', required_for_duty: false },
          { key: 'nfpa1582.ecg', required_for_duty: true },
        ],
      });
      await expect(adopt).toBeHidden();
      await expect(page.getByText('Added 2 requirements from NFPA 1582')).toBeVisible();
    });

    await shot('result', async () => {
      const ecgCard = main
        .locator('div.card')
        .filter({ has: page.getByRole('heading', { name: 'Electrocardiogram (ECG)' }) });
      const hearingCard = main
        .locator('div.card')
        .filter({ has: page.getByRole('heading', { name: 'Hearing (audiometry)' }) });
      await expect(ecgCard.getByText('NFPA 1582', { exact: true })).toBeVisible();
      await expect(dutyBadge(ecgCard)).toBeVisible();
      await expect(dutyBadge(hearingCard)).toHaveCount(0);
      await expect(ecgCard.getByText('Physical Exam — Every 12 months')).toBeVisible();
      await centre(page, hearingCard);
      await page.waitForTimeout(1500);
    });
  });

  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
