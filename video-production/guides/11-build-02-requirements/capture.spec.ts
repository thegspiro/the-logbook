import { test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import {
  LIBRARY,
  ORIENTATION_STEPS,
  PERMISSIONS,
  PHASE_NAMES,
  fillProgramAndPhases,
  mockLibrary,
} from '../11-build-01-program/wizard';

/**
 * Building a Training Pipeline, Chapter 4 — "Adding and Linking
 * Requirements", on a landscape tablet.
 *
 * The first guide's program and phases are entered off camera, then the page
 * is reloaded so the wizard restores its browser draft on the Requirements
 * step. On camera: the requirement types (each shown with the wizard's own
 * help line), an hours requirement with the external-credit box left off, a
 * knowledge test, an optional item, an orientation checklist with two
 * officer-only steps, and a library requirement linked into the live-fire
 * phase with a due date. Nothing is created — the build is the third
 * guide's. Every name and number is invented. The browser clock is fixed at
 * 9 AM.
 */

const SCREEN = { width: 1180, height: 820 };
const NOW = zoned(zoneDay(0), 9, 0);

const HIDDEN = [3, 4];

const TYPES = [
  'hours',
  'courses',
  'certification',
  'shifts',
  'calls',
  'skills_evaluation',
  'checklist',
  'knowledge_test',
];

const state = { builds: 0 };

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 11-build-02-requirements', async ({ page }) => {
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
  await mockLibrary(page);
  await page.route('**/api/v1/training/programs/programs/build', (route) => {
    state.builds += 1;
    return json(route, { detail: 'not in this guide' }, 500);
  });
  await page.goto('/training/admin?page=curriculum&tab=pipelines&view=new');
  await settle(page);

  const main = page.getByRole('main');
  const card = (n: number) =>
    main.locator('div.card').filter({ has: page.getByRole('heading', { name: `Phase ${n + 1}: ${PHASE_NAMES[n]}` }) });

  // The first guide's work, then a reload so the draft is what restores it.
  await main.getByRole('heading', { name: 'Program Information' }).waitFor();
  await fillProgramAndPhases(page);
  await main.getByRole('button', { name: 'Next' }).click();
  await main.getByRole('heading', { name: 'Requirements', exact: true }).waitFor();
  await main.getByText(/^Draft saved /).waitFor();
  await page.reload();
  await settle(page);
  await main.getByText('Picked up where you left off', { exact: false }).waitFor();

  await recordShots(page, '11-build-02-requirements', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1500);
    });
    await shot('layout', async () => {
      await tap(page, main.getByRole('button', { name: 'Dismiss' }));
      await centre(page, card(1));
    });
    const skills = card(1);
    const lab = skills.locator('div.bg-theme-surface-secondary').nth(0);
    await shot('new', async () => {
      await tap(page, skills.getByRole('button', { name: 'New Requirement' }));
      await lab.getByLabel('Requirement Name *').waitFor();
      await centre(page, lab);
      await lab.getByLabel('Requirement Name *').pressSequentially('Manipulative skills lab hours', { delay: 40 });
    });
    const type = lab.getByLabel('Type', { exact: true });
    await shot('types', async () => {
      for (const t of TYPES) {
        await type.selectOption(t);
        await page.waitForTimeout(1700);
      }
    });
    await shot('evaluations', async () => {
      for (const t of ['evaluated_shifts', 'transports', 'refusals']) {
        await type.selectOption(t);
        await page.waitForTimeout(1800);
      }
    });
    await shot('hours', async () => {
      await type.selectOption('hours');
      await page.waitForTimeout(500);
      await lab.getByLabel('Required Hours').pressSequentially('40', { delay: 120 });
    });
    await shot('external', async () => {
      await centre(page, lab.getByText('Accept external / imported training credit'));
    });
    const exam = skills.locator('div.bg-theme-surface-secondary').nth(1);
    await shot('test', async () => {
      await tap(page, skills.getByRole('button', { name: 'New Requirement' }));
      await exam.getByLabel('Requirement Name *').waitFor();
      await centre(page, exam);
      await exam.getByLabel('Requirement Name *').fill('Fireground operations exam');
      await exam.getByLabel('Type', { exact: true }).selectOption('knowledge_test');
      await page.waitForTimeout(400);
      await centre(page, exam.getByLabel('Passing Score (%)'));
      await exam.getByLabel('Passing Score (%)').pressSequentially('70', { delay: 120 });
      await exam.getByLabel('Max Attempts').pressSequentially('2', { delay: 120 });
    });
    const extra = skills.locator('div.bg-theme-surface-secondary').nth(2);
    await shot('optional', async () => {
      await tap(page, skills.getByRole('button', { name: 'New Requirement' }));
      await extra.getByLabel('Requirement Name *').waitFor();
      await centre(page, extra);
      await extra.getByLabel('Requirement Name *').fill('Extra drill night hours');
      await extra.getByLabel('Required Hours').fill('6');
      await page.waitForTimeout(400);
      const required = extra.getByRole('checkbox', { name: 'Required to complete the phase' });
      await centre(page, required);
      await tap(page, required);
    });
    const orientation = card(0);
    const steps = orientation.locator('div.bg-theme-surface-secondary').nth(0);
    await shot('checklist', async () => {
      await centre(page, orientation);
      await tap(page, orientation.getByRole('button', { name: 'New Requirement' }));
      await steps.getByLabel('Requirement Name *').waitFor();
      await steps.getByLabel('Requirement Name *').fill('Station orientation');
      await steps.getByLabel('Type', { exact: true }).selectOption('checklist');
      await page.waitForTimeout(400);
      for (let i = 0; i < ORIENTATION_STEPS.length; i++) {
        await steps.getByRole('button', { name: 'Add step' }).click();
        const box = steps.getByLabel(`Checklist step ${i + 1}`);
        await centre(page, box);
        await box.pressSequentially(ORIENTATION_STEPS[i] ?? '', { delay: 30 });
      }
    });
    await shot('hidden', async () => {
      for (const i of HIDDEN) {
        const eye = steps.getByRole('button', { name: `Hide step ${i + 1} from the member` });
        await centre(page, eye);
        await tap(page, eye);
        await page.waitForTimeout(600);
      }
    });
    await shot('counts', async () => {
      await centre(page, steps.getByText('it still counts toward their progress', { exact: false }));
    });
    await shot('member', async () => {
      const own = steps.getByRole('button', { name: 'Allow member to complete step 1' });
      await centre(page, own);
      await tap(page, own);
    });
    await shot('rename', async () => {
      await centre(page, steps.getByLabel('Checklist step 3'));
    });
    const live = card(2);
    const linked = live.locator('div.bg-theme-surface-secondary').nth(0);
    await shot('link', async () => {
      await centre(page, live);
      await tap(page, live.getByRole('button', { name: 'Link Existing' }));
      await linked.getByPlaceholder('Search requirements…').waitFor();
      await centre(page, linked);
      await linked.getByPlaceholder('Search requirements…').pressSequentially('live', { delay: 90 });
      const choice = linked.getByRole('radio', { name: new RegExp(LIBRARY[3]?.name ?? '') });
      await choice.waitFor();
      await tap(page, choice);
    });
    await shot('feeds', async () => {
      await centre(page, linked.getByText('Required to complete the phase'));
    });
    await shot('settings', async () => {
      const due = linked.getByLabel('Due after enrollment (days)');
      await centre(page, due);
      await due.pressSequentially('120', { delay: 120 });
      await page.waitForTimeout(400);
      await centre(page, linked.getByLabel('Message when completed'));
    });
    await shot('outro', async () => {
      await page.waitForTimeout(500);
    });
  });

  if (state.builds) throw new Error('nothing is created in this guide');
});
