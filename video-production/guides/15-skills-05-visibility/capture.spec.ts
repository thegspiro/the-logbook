import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, offCamera, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import { LIBRARY, PERMISSIONS, TRAUMA, TRAUMA_ITEM } from '../15-skills-01-sheet/skills';

/**
 * Skills Testing, Chapter 5 (first half) — "Who Sees the Result", on a
 * landscape tablet.
 *
 * A training officer walks the department's Skills-Test Results settings on
 * My Training: what the member sees, when, and how choosing Nothing removes
 * the when (asserted), then leaves the department on the defaults. On the
 * trauma sheet the Inherit options name what they resolve to; the sheet is
 * overridden to scores only, after release (the PUT is asserted), and the
 * release is set back to Inherit, which sends a clear rather than the old
 * value (asserted). The department has no positions, so no picker is drawn
 * (asserted). Every name is invented.
 */

const SCREEN = { width: 1180, height: 820 };

const state = {
  template: { ...TRAUMA } as Record<string, unknown>,
  puts: [] as Record<string, unknown>[],
};

async function mockTraining(page: Page) {
  const config = {
    practical_skills_method: 'skills_testing',
    skills_result_disclosure: 'full',
    skills_result_release: 'on_completion',
  };
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, config));
  await page.route('**/api/v1/training/module-config/my-training**', (route) =>
    json(route, { visibility: {}, requirements_detail: [], training_records: [] })
  );
  await page.route('**/api/v1/roles', (route) => json(route, []));
  const base = '/api/v1/training/skills-testing';
  await page.route(
    (url) => url.pathname.startsWith(base),
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.slice(base.length);
      if (path === '/templates') return json(route, [TRAUMA_ITEM, ...LIBRARY]);
      if (path === '/templates/tpl-trauma' && request.method() === 'PUT') {
        const body = request.postDataJSON() as Record<string, unknown>;
        state.puts.push(body);
        state.template = { ...state.template, ...body };
        return json(route, state.template);
      }
      if (path === '/templates/tpl-trauma') return json(route, state.template);
      return json(route, []);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 15-skills-05-visibility', async ({ page }) => {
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
  await signIn(page, { permissions: [...PERMISSIONS, 'training.configure'] });
  await mockTraining(page);
  await page.goto('/training/my-training');
  await settle(page);

  const main = page.getByRole('main');
  await main.getByRole('button', { name: /Member Visibility Settings/ }).click();
  const heading = main.getByRole('heading', { name: 'Skills-Test Results' });
  await heading.waitFor();
  await settle(page);
  const what = main.getByRole('combobox', { name: 'What the member sees' });
  const when = main.getByRole('combobox', { name: 'When they see it' });
  const choose = async (select: typeof what, label: string) => {
    await centre(page, select);
    await select.selectOption({ label });
    await settle(page);
  };

  await recordShots(page, '15-skills-05-visibility', async (shot) => {
    await shot('decision', async () => {
      await centre(page, heading);
    });
    await shot('before', async () => {
      await page.waitForTimeout(1000);
    });
    await shot('notes', async () => {
      await centre(page, main.getByText(/^Examiner notes are often candid working notes/));
    });
    await shot('three', async () => {
      await page.waitForTimeout(800);
    });
    await shot('what', async () => {
      await choose(what, 'Scores only — pass/fail and points, no written notes');
    });
    await shot('when', async () => {
      await choose(when, 'Only after an officer releases the result');
    });
    await shot('nothing', async () => {
      await choose(what, 'Nothing — results are never shown to the member');
      await expect(when).toHaveCount(0);
    });
    await shot('defaults', async () => {
      await choose(what, 'Full results — scores and examiner notes');
      await choose(when, 'As soon as the examiner submits');
      await expect(main.getByRole('button', { name: /^Save \d+ Change/ })).toHaveCount(0);
    });
    await shot('override', async () => {
      await offCamera(async () => {
        await page.goto('/training/skills-testing/templates/tpl-trauma/edit');
        await main.getByText('Result Disclosure', { exact: true }).waitFor();
        await settle(page);
      });
      await centre(page, main.getByText('Result Disclosure', { exact: true }));
    });
    await shot('inherit', async () => {
      await expect(what).toHaveValue('');
      await centre(page, what);
    });
    await shot('promo', async () => {
      await what.selectOption({ label: 'Scores only — pass/fail and points, no written notes' });
      await settle(page);
      await when.selectOption({ label: 'Only after an officer releases the result' });
      await settle(page);
    });
    await shot('save', async () => {
      await tap(page, main.locator('form').getByRole('button', { name: 'Save Changes' }));
      await expect.poll(() => state.puts.length).toBe(1);
      await page.getByText('Template updated').first().waitFor();
    });
    await shot('clear', async () => {
      await centre(page, when);
      await when.selectOption({ label: 'Inherit — As soon as the examiner submits' });
      await settle(page);
      await tap(page, main.locator('form').getByRole('button', { name: 'Save Changes' }));
      await expect.poll(() => state.puts.length).toBe(2);
    });
    await shot('positions', async () => {
      await expect(main.getByText('Also visible to these positions (optional)')).toHaveCount(0);
      await centre(page, main.getByText('Result Disclosure', { exact: true }));
    });
    await shot('outro', async () => {
      await page.waitForTimeout(800);
    });
  });

  expect(state.puts[0]).toMatchObject({ result_disclosure: 'scores', result_release: 'on_release' });
  expect(state.puts[1]).toMatchObject({ result_disclosure: 'scores', result_release: null });
});
