import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import { LIBRARY, MODULE_CONFIG, PERMISSIONS, SUMMARY, storedTemplate } from './skills';

/**
 * Skills Testing, Chapters 1 and 2 — "Building a Skill Sheet", on a
 * landscape tablet.
 *
 * From the templates list the officer starts a new template, fills in its
 * settings, adds a Scene Size-Up section with a critical pass/fail step and a
 * Primary Survey section with two scored steps. Ticking Critical on a scored
 * step brings up Passing Points; unticking hides it and keeps the number.
 * Save Draft creates the template (the POST is asserted, threshold included)
 * and Publish saves and publishes it (both asserted). Every name and number
 * is invented.
 */

const SCREEN = { width: 1180, height: 820 };
const NOW = zoned(zoneDay(0), 9, 0);
const NEW_ID = 'tpl-trauma';
const NAME = 'Patient Assessment — Trauma';

const state = {
  created: null as null | Record<string, unknown>,
  updated: null as null | Record<string, unknown>,
  published: false,
};

const stored = () =>
  state.created
    ? storedTemplate(NEW_ID, state.updated ?? state.created, state.published ? 'published' : 'draft')
    : null;

async function mockSkills(page: Page) {
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, MODULE_CONFIG));
  await page.route('**/api/v1/training/programs/requirements**', (route) => json(route, []));
  await page.route('**/api/v1/training/skills-testing/summary', (route) =>
    json(route, { ...SUMMARY, total_templates: SUMMARY.total_templates + (state.created ? 1 : 0) })
  );
  const base = '/api/v1/training/skills-testing/templates';
  await page.route(
    (url) => url.pathname.startsWith(base),
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === base && request.method() === 'POST') {
        state.created = request.postDataJSON() as Record<string, unknown>;
        return json(route, stored(), 201);
      }
      if (path === base) {
        const own = stored();
        const mine = own
          ? [
              {
                ...LIBRARY[0],
                id: NEW_ID,
                name: NAME,
                category: 'EMS',
                status: own.status,
                section_count: 2,
                criteria_count: 3,
              },
            ]
          : [];
        return json(route, [...mine, ...LIBRARY]);
      }
      if (path === `${base}/${NEW_ID}/publish`) {
        state.published = true;
        return json(route, stored());
      }
      if (path === `${base}/${NEW_ID}` && request.method() === 'PUT') {
        state.updated = request.postDataJSON() as Record<string, unknown>;
        return json(route, stored());
      }
      if (path === `${base}/${NEW_ID}`) return json(route, stored());
      return json(route, { detail: 'Not found' }, 404);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 15-skills-01-sheet', async ({ page }) => {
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
  await mockSkills(page);
  await page.goto('/training/admin?page=skills-testing&tab=templates');
  await settle(page);

  const main = page.getByRole('main');
  await main
    .getByText(LIBRARY[0]?.name ?? '', { exact: true })
    .first()
    .waitFor();

  const sectionName = (i: number) => main.getByRole('textbox', { name: 'Section name' }).nth(i);
  const label = (i: number) => main.getByRole('textbox', { name: 'Criterion Label' }).nth(i);
  const type = (i: number) => main.getByRole('combobox', { name: 'Type', exact: true }).nth(i);
  const critical = (i: number) => main.getByRole('checkbox', { name: /^Critical/ }).nth(i);
  const maxPoints = (i: number) => main.getByRole('spinbutton', { name: 'Max Points' }).nth(i);
  const passing = main.getByRole('spinbutton', { name: 'Passing Points' });

  async function typeInto(target: ReturnType<typeof main.getByRole>, text: string) {
    await centre(page, target);
    await tap(page, target);
    await target.pressSequentially(text, { delay: 60 });
  }

  await recordShots(page, '15-skills-01-sheet', async (shot) => {
    await shot('hook', async () => {
      await centre(page, main.getByRole('textbox', { name: 'Search templates...' }));
    });
    await shot('digital', async () => {
      await centre(page, main.getByText(LIBRARY[4]?.name ?? '', { exact: true }).first());
    });
    await shot('cover', async () => {
      await page.waitForTimeout(1000);
    });
    await shot('new', async () => {
      await tap(page, main.getByRole('button', { name: 'New Template' }));
      await page.waitForURL('**/skills-testing/templates/new');
      await main.getByRole('heading', { name: 'New Template' }).waitFor();
      await typeInto(main.getByRole('textbox', { name: 'Template Name' }), NAME);
      await typeInto(main.getByRole('textbox', { name: 'Category' }), 'EMS');
    });
    await shot('numbers', async () => {
      await typeInto(main.getByRole('spinbutton', { name: 'Global Time Limit (minutes)' }), '10');
      await typeInto(main.getByRole('spinbutton', { name: 'Passing Percentage (%)' }), '70');
    });
    await shot('sections', async () => {
      await typeInto(sectionName(0), 'Scene Size-Up');
      await typeInto(label(0), 'Takes body substance isolation precautions');
    });
    await shot('critical', async () => {
      await tap(page, critical(0));
      await expect(critical(0)).toBeChecked();
    });
    await shot('primary', async () => {
      await tap(page, main.getByRole('button', { name: 'Add Section' }));
      await typeInto(sectionName(1), 'Primary Survey');
      await typeInto(label(1), 'Assesses the airway');
      await centre(page, type(1));
      await type(1).selectOption('score');
      await typeInto(maxPoints(0), '3');
    });
    await shot('breathing', async () => {
      await tap(page, main.getByRole('button', { name: 'Add Criterion' }).nth(1));
      await typeInto(label(2), 'Assesses breathing');
      await centre(page, type(2));
      await type(2).selectOption('score');
      await typeInto(maxPoints(1), '3');
    });
    await shot('watch', async () => {
      await centre(page, critical(1));
      await expect(passing).toHaveCount(0);
      await page.waitForTimeout(600);
      await tap(page, critical(1));
      await passing.waitFor();
      await typeInto(passing, '2');
    });
    await shot('why', async () => {
      await centre(page, passing);
    });
    await shot('untick', async () => {
      await tap(page, critical(1));
      await expect(passing).toHaveCount(0);
      await page.waitForTimeout(1500);
      await tap(page, critical(1));
      await expect(passing).toHaveValue('2');
    });
    await shot('keeps', async () => {
      await centre(page, passing);
    });
    await shot('save', async () => {
      await tap(page, main.getByRole('button', { name: 'Save Draft' }));
      await expect.poll(() => state.created).not.toBeNull();
      await page.waitForURL(`**/templates/${NEW_ID}/edit`);
      await main.getByRole('heading', { name: 'Edit Template' }).waitFor();
      await settle(page);
    });
    await shot('publish', async () => {
      await tap(page, main.getByRole('button', { name: 'Publish' }));
      const dialog = page.getByRole('dialog', { name: 'Publish this template?' });
      await dialog.waitFor();
      await centre(page, dialog.getByText('Each test keeps a copy', { exact: false }));
    });
    await shot('freeze', async () => {
      await page.waitForTimeout(1500);
    });
    await shot('published', async () => {
      const dialog = page.getByRole('dialog', { name: 'Publish this template?' });
      await tap(page, dialog.getByRole('button', { name: 'Publish' }));
      await expect.poll(() => state.published).toBe(true);
      await page.waitForURL('**/training/admin**');
      await settle(page);
      await centre(page, main.getByText(NAME, { exact: true }).first());
    });
    await shot('outro', async () => {
      await page.waitForTimeout(1000);
    });
  });

  const sheet = state.created?.sections as { name: string; criteria: Record<string, unknown>[] }[];
  expect(state.created).toMatchObject({
    name: NAME,
    category: 'EMS',
    time_limit_seconds: 600,
    passing_percentage: 70,
    require_all_critical: true,
  });
  expect(sheet.map((s) => s.name)).toEqual(['Scene Size-Up', 'Primary Survey']);
  expect(sheet[0]?.criteria[0]).toMatchObject({
    label: 'Takes body substance isolation precautions',
    type: 'pass_fail',
    required: true,
  });
  expect(sheet[1]?.criteria[0]).toMatchObject({
    label: 'Assesses the airway',
    type: 'score',
    required: true,
    max_score: 3,
    passing_score: 2,
  });
  expect(sheet[1]?.criteria[1]).toMatchObject({
    label: 'Assesses breathing',
    type: 'score',
    required: false,
    max_score: 3,
  });
  expect(state.updated).toMatchObject({ name: NAME, passing_percentage: 70 });
});
