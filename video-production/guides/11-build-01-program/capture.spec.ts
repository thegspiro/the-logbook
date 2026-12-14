import { test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { PROGRAM, json } from '../10-pipelines-01-progress/pipeline';
import { CODE, DESCRIPTION, GATED, NAME, PERMISSIONS, PHASE_NAMES, PROGRAMS } from './wizard';

/**
 * Building a Training Pipeline, Chapters 1 to 3 — "Templates, Program Info,
 * and Phases", on a landscape tablet.
 *
 * The training officer opens Training Administration's pipelines, looks at
 * the three built-in sample templates (their names, descriptions and counts
 * are the backend's own, from sample_program_templates.py) without adding
 * one, and starts a pipeline from scratch: program info, the structure
 * choice (One list drops the Phases step), then four phases with officer
 * approval ticked on the first and last. Nothing is created — the build is
 * the third guide's. Every name and number is invented. The browser clock is
 * fixed at 9 AM.
 */

const SCREEN = { width: 1180, height: 820 };
const NOW = zoned(zoneDay(0), 9, 0);

// list_sample_template_summaries(), verbatim.
const SAMPLES = [
  {
    key: 'firefighter-recruit-school',
    name: 'Firefighter Recruit School (NFPA 1001 FF I & II)',
    description:
      "Entry-level structural firefighter academy aligned to NFPA 1001 Firefighter I & II with Hazmat Awareness/Operations. Progresses recruits from orientation and safety through fireground skills, live-fire evolutions, and IFSAC/Pro Board certification testing. Adjust hours and add your department's specific courses, skills tests, and session categories after adding it.",
    code: 'FF-RECRUIT',
    target_position: 'probationary',
    structure_type: 'phases',
    phase_count: 4,
    requirement_count: 21,
    time_limit_days: 180,
  },
  {
    key: 'emt-recruit-school',
    name: 'EMT Recruit School (NREMT)',
    description:
      "Emergency Medical Technician course aligned to the National EMS Education Standards and NREMT certification. Moves candidates through the preparatory, airway, medical, and trauma modules, a clinical/field internship, and the NREMT cognitive and psychomotor exams. Add your department's session categories and skills tests after adding it.",
    code: 'EMT-RECRUIT',
    target_position: 'probationary',
    structure_type: 'phases',
    phase_count: 5,
    requirement_count: 21,
    time_limit_days: 180,
  },
  {
    key: 'new-member-orientation',
    name: 'New Member Orientation',
    description:
      'Onboarding program for new members: learn about the department, complete mandatory annual compliance training (HIPAA, OSHA Bloodborne Pathogens, and more), and finish department-specific onboarding before being cleared for duty. Edit the compliance and department-specific items to match your policies.',
    code: 'NEW-MEMBER',
    target_position: 'new_member',
    structure_type: 'phases',
    phase_count: 3,
    requirement_count: 14,
    time_limit_days: 90,
  },
];

const state = { builds: 0, instantiations: 0 };

async function mockOfficer(page: Page) {
  await page.route(
    (url) => url.pathname === '/api/v1/training/programs/programs',
    (route) => {
      const template = new URL(route.request().url()).searchParams.get('is_template') === 'true';
      return json(route, template ? [] : PROGRAMS);
    }
  );
  await page.route('**/api/v1/training/programs/programs/build', (route) => {
    state.builds += 1;
    return json(route, { detail: 'not in this guide' }, 500);
  });
  await page.route('**/api/v1/training/programs/sample-templates**', (route) => {
    if (route.request().method() !== 'GET') {
      state.instantiations += 1;
      return json(route, { detail: 'not in this guide' }, 500);
    }
    return json(route, SAMPLES);
  });
  await page.route('**/api/v1/training/programs/requirements**', (route) => json(route, []));
  await page.route(
    (url) => url.pathname === '/api/v1/training/courses',
    (route) => json(route, [])
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 11-build-01-program', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await page.clock.setFixedTime(NOW);
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mockOfficer(page);
  await page.goto('/training/admin?page=curriculum&tab=pipelines');
  await settle(page);

  const main = page.getByRole('main');
  const phaseName = (n: number) => main.getByLabel('Phase Name *').nth(n);

  await recordShots(page, '11-build-01-program', async (shot) => {
    await shot('hook', async () => {
      await main.getByText(PROGRAM.name).first().waitFor();
      await centre(page, main.getByText(PROGRAM.name).first());
      await page.waitForTimeout(1200);
    });
    await shot('templates', async () => {
      await tap(
        page,
        main.getByRole('tablist', { name: 'Training program views' }).getByRole('tab', { name: 'Templates' })
      );
      await main.getByRole('heading', { name: 'Start from a sample template' }).waitFor();
    });
    await shot('samples', async () => {
      for (const sample of SAMPLES) {
        await centre(page, main.getByRole('heading', { name: sample.name }));
        await page.waitForTimeout(900);
      }
    });
    await shot('add', async () => {
      await centre(
        page,
        main.getByRole('button', {
          name: `Add ${SAMPLES[0]?.name ?? ''} to my department`,
        })
      );
    });
    await shot('scratch', async () => {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(600);
      await tap(
        page,
        main.getByRole('tablist', { name: 'Training program views' }).getByRole('tab', { name: 'Programs' })
      );
      await tap(page, main.getByRole('button', { name: 'New Pipeline' }));
      await main.getByRole('heading', { name: 'Program Information' }).waitFor();
    });
    await shot('wizard', async () => {
      await centre(page, main.getByRole('button', { name: 'Program Info', exact: true }));
      await page.waitForTimeout(2500);
      await centre(page, main.getByText('How a training pipeline works'));
    });
    await shot('name', async () => {
      await centre(page, main.locator('#prog-name'));
      await main.locator('#prog-name').pressSequentially(NAME, { delay: 45 });
      await page.waitForTimeout(300);
      await main.locator('#prog-desc').pressSequentially(DESCRIPTION, { delay: 25 });
    });
    await shot('code', async () => {
      await centre(page, main.locator('#prog-code'));
      await main.locator('#prog-code').pressSequentially(CODE, { delay: 80 });
      await page.waitForTimeout(400);
      await main.locator('#prog-target').selectOption('probationary');
    });
    await shot('limit', async () => {
      await centre(page, main.locator('#prog-timelimit'));
      await main.locator('#prog-timelimit').pressSequentially('180', { delay: 120 });
    });
    await shot('structure', async () => {
      await centre(page, main.locator('#prog-structure'));
      await page.waitForTimeout(600);
      await main.getByText('Pick Phases for a recruit school', { exact: false }).waitFor();
    });
    await shot('onelist', async () => {
      await main.locator('#prog-structure').selectOption('flexible');
      await page.waitForTimeout(500);
      await centre(page, main.getByRole('button', { name: 'Program Info', exact: true }));
      await page.waitForTimeout(900);
      if (await main.getByRole('button', { name: 'Phases', exact: true }).count())
        throw new Error('the Phases step should drop out for one list');
    });
    await shot('phased', async () => {
      await centre(page, main.locator('#prog-structure'));
      await main.locator('#prog-structure').selectOption('phases');
      await page.waitForTimeout(600);
      await centre(page, main.getByText('Prerequisite programs'));
    });
    await shot('draft', async () => {
      await centre(page, main.getByRole('button', { name: 'Save draft' }));
      await tap(page, main.getByRole('button', { name: 'Save draft' }));
      await page.getByText('Draft saved in this browser').first().waitFor();
    });
    await shot('phases', async () => {
      await tap(page, main.getByRole('button', { name: 'Next' }));
      await main.getByRole('heading', { name: 'Program Phases' }).waitFor();
      await page.waitForTimeout(600);
      await tap(page, main.getByRole('button', { name: 'Add First Phase' }));
      await phaseName(0).waitFor();
    });
    await shot('first', async () => {
      await centre(page, phaseName(0));
      await phaseName(0).pressSequentially(PHASE_NAMES[0] ?? '', { delay: 45 });
      await main
        .getByLabel('Description')
        .first()
        .pressSequentially('Station orientation, PPE and SCBA, and firefighter safety.', { delay: 25 });
    });
    await shot('more', async () => {
      for (let i = 1; i < PHASE_NAMES.length; i++) {
        // The button sits at the top of the step, off screen once a few phases are open.
        await centre(page, main.getByRole('button', { name: 'Add Phase' }));
        await tap(page, main.getByRole('button', { name: 'Add Phase' }));
        await phaseName(i).waitFor({ timeout: 5000 });
        await centre(page, phaseName(i));
        await phaseName(i).pressSequentially(PHASE_NAMES[i] ?? '', {
          delay: 40,
        });
      }
    });
    await shot('gate', async () => {
      const approval = main.getByRole('checkbox', {
        name: 'Require officer approval to advance',
      });
      for (const n of GATED) {
        await centre(page, approval.nth(n));
        await tap(page, approval.nth(n));
        await page.waitForTimeout(500);
      }
    });
    await shot('flow', async () => {
      await centre(page, main.getByText("Members won't auto-advance", { exact: false }).last());
    });
    await shot('order', async () => {
      await centre(page, main.getByRole('button', { name: 'Program Info', exact: true }));
      await page.waitForTimeout(900);
    });
    await shot('outro', async () => {
      await page.waitForTimeout(500);
    });
  });

  if (state.builds || state.instantiations) throw new Error('nothing is created in this guide');
});
