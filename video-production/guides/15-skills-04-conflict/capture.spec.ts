import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import { MODULE_CONFIG, TRAUMA, TRAUMA_ITEM } from '../15-skills-01-sheet/skills';

/**
 * Skills Testing, Chapter 4 — "Two People, One Test", on a landscape tablet.
 *
 * A member is part way through John Smith's evaluation when a training
 * officer corrects the spelling in a note on the same test elsewhere (the
 * mock stores the corrected note and bumps the version). The examiner's next save, by hand or by autosave, carries
 * the old version and is refused with a 409: the banner says scoring is not
 * being saved and autosave stops (asserted: no write lands while the banner
 * is up). Reloading fetches the stored results, with the officer's corrected
 * note and without the examiner's unsaved mark (both asserted), the examiner re-scores the
 * step that was lost, and the next save carries the new version (asserted).
 * Every name and number is invented.
 */

const SCREEN = { width: 1180, height: 820 };
const TEST_ID = 'test-js-2';
const BSI_NOTE = 'Note for Takes body substance isolation precautions';
const TYPO = 'Glvoes and eye protecton on before aproach';
const FIXED = 'Gloves and eye protection on before approach';

const stored = (note: string): unknown[] => [
  {
    section_id: 'section-0',
    section_name: 'Scene Size-Up',
    criteria_results: [
      {
        criterion_id: 'criterion-0-0',
        criterion_label: 'Takes body substance isolation precautions',
        passed: true,
        notes: note,
      },
    ],
  },
];

const state = {
  version: 3,
  results: stored(TYPO),
  officerSaved: false,
  refused: [] as number[],
  accepted: [] as { expected: unknown; results: unknown }[],
  reloads: 0,
};

const current = () => ({
  id: TEST_ID,
  organization_id: 'org-demo',
  template_id: TRAUMA.id,
  template_name: TRAUMA_ITEM.name,
  candidate_id: 'u-jsmith',
  candidate_name: 'John Smith',
  examiner_id: 'e2e-user-id',
  examiner_name: 'Alex Tester',
  status: 'in_progress',
  result: 'incomplete',
  is_practice: false,
  version: state.version,
  section_results: state.results,
  elapsed_seconds: 95,
  created_at: '2027-03-11T09:00:00Z',
  updated_at: '2027-03-11T09:02:00Z',
  started_at: '2027-03-11T09:00:00Z',
  template_sections: TRAUMA.sections,
  template_time_limit_seconds: 600,
  template_require_all_critical: true,
});

async function mockTesting(page: Page) {
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, MODULE_CONFIG));
  const base = '/api/v1/training/skills-testing';
  await page.route(
    (url) => url.pathname.startsWith(base),
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.slice(base.length);
      if (path === `/tests/${TEST_ID}` && request.method() === 'PUT') {
        const body = request.postDataJSON() as { expected_version?: number; section_results?: unknown[] };
        if (body.expected_version !== state.version) {
          state.refused.push(Number(body.expected_version));
          return json(route, { detail: 'This test was changed by someone else. Reload it and try again.' }, 409);
        }
        state.accepted.push({ expected: body.expected_version, results: body.section_results });
        if (body.section_results) state.results = body.section_results;
        state.version += 1;
        return json(route, current());
      }
      if (path === `/tests/${TEST_ID}`) {
        if (state.officerSaved) state.reloads += 1;
        return json(route, current());
      }
      if (path === '/templates/tpl-trauma') return json(route, TRAUMA);
      return json(route, []);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 15-skills-04-conflict', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, { permissions: ['training.view'] });
  await mockTesting(page);
  await page.goto(`/training/skills-testing/test/${TEST_ID}/active`);
  await settle(page);

  const main = page.getByRole('main');
  await main.getByRole('heading', { name: 'Scene Size-Up' }).waitFor();
  const passes = main.getByRole('button', { name: 'PASS' });
  const mechanism = passes.nth(1);
  const banner = main.getByText('Someone else changed this test. Your scoring is not being saved.');
  const save = main.getByRole('button', { name: 'Save', exact: true });

  await recordShots(page, '15-skills-04-conflict', async (shot) => {
    await shot('hook', async () => {
      await centre(page, main.getByText('John Smith').first());
    });
    await shot('score', async () => {
      // The officer's save, on another screen: the stored test moves on a
      // version, so everything this tablet sends from here is out of date.
      state.officerSaved = true;
      state.results = stored(FIXED);
      state.version += 1;
      await centre(page, mechanism);
      await tap(page, mechanism);
      await expect(mechanism).toHaveAttribute('aria-pressed', 'true');
    });
    await shot('save', async () => {
      // Autosave may have tried first; either way the same refusal lands.
      if (!(await banner.isVisible())) await tap(page, save);
      await banner.waitFor();
      await settle(page);
    });
    await shot('banner', async () => {
      await centre(page, banner);
    });
    await shot('paused', async () => {
      await centre(page, main.getByText('Not saved', { exact: true }));
      const refusals = state.refused.length;
      await page.waitForTimeout(1500);
      expect(state.refused.length).toBe(refusals);
    });
    await shot('retry', async () => {
      await page.waitForTimeout(1000);
    });
    await shot('reload', async () => {
      await tap(page, main.getByRole('button', { name: 'Reload current results' }));
      await expect(banner).toHaveCount(0);
      // The refusal stays until it is closed, and would contradict what follows.
      const refusal = page.getByRole('button', { name: 'Close this notice' });
      if (await refusal.isVisible()) await tap(page, refusal);
      await expect(mechanism).toHaveAttribute('aria-pressed', 'false');
      await expect(main.getByRole('textbox', { name: BSI_NOTE })).toHaveValue(FIXED);
      await settle(page);
      await centre(page, main.getByRole('textbox', { name: BSI_NOTE }));
    });
    await shot('reenter', async () => {
      await tap(page, mechanism);
      await expect(mechanism).toHaveAttribute('aria-pressed', 'true');
    });
    await shot('saved', async () => {
      await tap(page, save);
      await expect.poll(() => state.accepted.length).toBeGreaterThan(0);
      await main.getByText('Saved', { exact: true }).waitFor();
      await centre(page, main.getByText('Saved', { exact: true }));
    });
    await shot('outro', async () => {
      await page.waitForTimeout(800);
    });
  });

  expect(state.refused.length).toBeGreaterThan(0);
  expect(state.reloads).toBeGreaterThan(0);
  // The save after the reload carried the version the officer's change left.
  const last = state.accepted[state.accepted.length - 1];
  expect(last?.expected).toBe(state.version - 1);
});
