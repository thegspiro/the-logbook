import type { Page } from '@playwright/test';

import { PROGRAM, inDays, json, req } from '../10-pipelines-01-progress/pipeline';

/**
 * What the four "Building a Training Pipeline" guides (Script 11) share: the
 * officer's permissions, the department's existing programs and requirement
 * library, and the program the first guide types into the wizard, so later
 * guides can fill it in off camera and carry on from there. Every name and
 * number is invented.
 */

const stamp = (n: number) => `${inDays(n)}T15:00:00Z`;

export const PERMISSIONS = [
  'members.view',
  'organization.view',
  'events.view',
  'training.view',
  'training.view_all',
  'training.manage',
  'scheduling.view',
  'documents.view',
  'meetings.view',
  'elections.view',
];

export const PROGRAMS = [
  {
    ...PROGRAM,
    code: 'RA-SPRING',
    active: true,
    time_limit_days: 180,
    target_position: 'probationary',
  },
  {
    id: 'prog-emt',
    organization_id: 'org-1',
    name: 'EMT Recertification',
    description: 'Continuing education for your next two-year EMT cycle.',
    structure_type: 'flexible',
    active: true,
    created_at: stamp(-400),
    updated_at: stamp(-400),
  },
];

export const NAME = 'Firefighter Recruit School';
export const DESCRIPTION = 'From your first day at the station to Firefighter I and II.';
export const CODE = 'FF-RS';
export const PHASE_NAMES = ['Orientation & Safety', 'Fireground Skills', 'Fire Attack & Live-Fire', 'Certification'];
/** The phases ticked "Require officer approval to advance". */
export const GATED = [0, 3];

/** The department's requirement library, for Link Existing. */
export const LIBRARY = [
  req('lib-cpr', 'CPR / BLS for Healthcare Providers', 'certification', {
    frequency: 'biennial',
  }),
  req('lib-hazmat', 'Hazmat Operations Refresher', 'hours', {
    required_hours: 8,
    frequency: 'annual',
  }),
  req('lib-hipaa', 'HIPAA Privacy Training', 'courses', {
    frequency: 'annual',
  }),
  req('lib-live', 'Live Fire Training Hours', 'hours', {
    required_hours: 16,
    frequency: 'one_time',
  }),
  req('lib-scba', 'SCBA Fit Test', 'certification', { frequency: 'annual' }),
];

export async function mockLibrary(page: Page) {
  await page.route(
    (url) => url.pathname === '/api/v1/training/programs/programs',
    (route) => {
      const template = new URL(route.request().url()).searchParams.get('is_template') === 'true';
      return json(route, template ? [] : PROGRAMS);
    }
  );
  await page.route(
    (url) => url.pathname === '/api/v1/training/programs/requirements',
    (route) => json(route, LIBRARY)
  );
  await page.route(
    (url) => url.pathname === '/api/v1/training/courses',
    (route) => json(route, [])
  );
}

/** The first guide's Program Info and Phases, entered without ceremony. */
export async function fillProgramAndPhases(page: Page) {
  const main = page.getByRole('main');
  await main.locator('#prog-name').fill(NAME);
  await main.locator('#prog-desc').fill(DESCRIPTION);
  await main.locator('#prog-code').fill(CODE);
  await main.locator('#prog-target').selectOption('probationary');
  await main.locator('#prog-timelimit').fill('180');
  await main.getByRole('button', { name: 'Next' }).click();
  await main.getByRole('button', { name: 'Add First Phase' }).click();
  for (let i = 0; i < PHASE_NAMES.length; i++) {
    if (i > 0) await main.getByRole('button', { name: 'Add Phase' }).click();
    await main
      .getByLabel('Phase Name *')
      .nth(i)
      .fill(PHASE_NAMES[i] ?? '');
  }
  const approval = main.getByRole('checkbox', {
    name: 'Require officer approval to advance',
  });
  for (const n of GATED) await approval.nth(n).check();
}

/** What the second guide adds on the Requirements step, per phase. */
export const BUILT_REQS = [
  { phase: 0, name: 'Station orientation', type: 'checklist' },
  { phase: 0, name: 'Fire behavior & safety exam', type: 'knowledge_test', passing: '70' },
  { phase: 1, name: 'Manipulative skills lab hours', type: 'hours', hours: '40' },
  { phase: 1, name: 'Fireground operations exam', type: 'knowledge_test', passing: '70' },
  { phase: 2, library: 'lib-live' },
  { phase: 3, name: 'Firefighter I & II practical exam', type: 'skills_evaluation' },
  { phase: 3, name: 'State Firefighter I & II certification', type: 'certification' },
] as const;

export const ORIENTATION_STEPS = [
  'Tour the apparatus bay',
  'Meet the duty officer',
  'SCBA fit test on file',
  'References called',
  'Background check returned',
];

/** The second guide's requirements, entered without ceremony, on the Requirements step. */
export async function fillRequirements(page: Page) {
  const main = page.getByRole('main');
  for (const [n, phaseName] of PHASE_NAMES.entries()) {
    const card = main
      .locator('div.card')
      .filter({ has: page.getByRole('heading', { name: `Phase ${n + 1}: ${phaseName}` }) });
    const mine = BUILT_REQS.filter((r) => r.phase === n);
    for (const [i, r] of mine.entries()) {
      const item = card.locator('div.bg-theme-surface-secondary').nth(i);
      if ('library' in r) {
        await card.getByRole('button', { name: 'Link Existing' }).click();
        const name = LIBRARY.find((l) => l.id === r.library)?.name ?? '';
        await item.getByRole('radio', { name: new RegExp(name) }).check();
        continue;
      }
      await card.getByRole('button', { name: 'New Requirement' }).click();
      await item.getByLabel('Requirement Name *').fill(r.name);
      await item.getByLabel('Type', { exact: true }).selectOption(r.type);
      if ('hours' in r) await item.getByLabel('Required Hours').fill(r.hours);
      if ('passing' in r) await item.getByLabel('Passing Score (%)').fill(r.passing);
      if (r.type === 'checklist') {
        for (const [s, text] of ORIENTATION_STEPS.entries()) {
          await item.getByRole('button', { name: 'Add step' }).click();
          await item.getByLabel(`Checklist step ${s + 1}`).fill(text);
          if (s >= 3) await item.getByRole('button', { name: `Hide step ${s + 1} from the member` }).click();
        }
      }
    }
  }
}
