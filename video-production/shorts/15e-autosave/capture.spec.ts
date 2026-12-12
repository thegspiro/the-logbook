import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, offCamera, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';
import { MODULE_CONFIG, TRAUMA, TRAUMA_ITEM } from '../../guides/15-skills-01-sheet/skills';

/**
 * Short 15E — "Stop Losing Scoring When Your Phone Locks".
 *
 * On a phone, an examiner scores the first two steps of John Smith's trauma
 * evaluation and presses nothing. The screen's own autosave writes them
 * within its 30-second interval (asserted, waited out off camera), the page is
 * then loaded afresh from what the server holds, and both marks are still set
 * (asserted). Every name is invented.
 */

const TEST_ID = 'test-js-autosave';

const state = {
  saves: [] as Record<string, unknown>[],
  current: {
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
    version: 1,
    section_results: [],
    elapsed_seconds: 0,
    created_at: '2027-03-09T14:00:00Z',
    updated_at: '2027-03-09T14:00:00Z',
    started_at: '2027-03-09T14:00:00Z',
    template_sections: TRAUMA.sections,
    template_time_limit_seconds: 600,
    template_require_all_critical: true,
  } as Record<string, unknown>,
};

async function mock(page: Page) {
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, MODULE_CONFIG));
  await page.route('**/api/v1/training/programs/requirements**', (route) => json(route, []));
  const base = '/api/v1/training/skills-testing';
  await page.route(
    (url) => url.pathname.startsWith(base),
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.slice(base.length);
      if (path === '/templates/tpl-trauma') return json(route, TRAUMA);
      if (path === `/tests/${TEST_ID}` && request.method() === 'PUT') {
        const body = request.postDataJSON() as Record<string, unknown>;
        state.saves.push(body);
        const { expected_version: _ignored, ...rest } = body;
        state.current = { ...state.current, ...rest, version: Number(state.current.version) + 1 };
        return json(route, state.current);
      }
      if (path === `/tests/${TEST_ID}`) return json(route, state.current);
      if (path === '/tests') return json(route, { items: [], total: 0 });
      return json(route, []);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 15e-autosave', async ({ page }) => {
  test.setTimeout(600_000);
  await prepare(page);
  await signIn(page, { permissions: ['training.view'] });
  await mock(page);

  const main = page.getByRole('main');
  const pass = main.getByRole('button', { name: 'PASS' });
  const status = (label: string) => main.getByText(label, { exact: true });
  const openTest = async () => {
    await page.goto(`/training/skills-testing/test/${TEST_ID}/active`);
    await pass.first().waitFor();
    await settle(page);
  };
  await openTest();

  await recordShots(page, '15e-autosave', async (shot) => {
    await shot('hook', async () => {
      await tap(page, pass.nth(0));
      await expect(pass.nth(0)).toHaveAttribute('aria-pressed', 'true');
      await page.waitForTimeout(700);
      await tap(page, pass.nth(1));
      await expect(pass.nth(1)).toHaveAttribute('aria-pressed', 'true');
    });
    await shot('live', async () => {
      await centre(page, status('Saves as you go'));
      await page.waitForTimeout(1200);
      // The interval is 30 seconds; waited out off camera rather than on it.
      await offCamera(async () => {
        await expect.poll(() => state.saves.length, { timeout: 45_000 }).toBeGreaterThan(0);
        await status('Saved').waitFor();
      });
      await page.waitForTimeout(1500);
      await offCamera(async () => {
        await page.goto('about:blank');
        await openTest();
      });
    });
    await shot('back', async () => {
      await expect(pass.nth(0)).toHaveAttribute('aria-pressed', 'true');
      await expect(pass.nth(1)).toHaveAttribute('aria-pressed', 'true');
      await centre(page, pass.nth(1));
      await page.waitForTimeout(1200);
    });
    await shot('save', async () => {
      await page.waitForTimeout(800);
    });
  });

  const saved = state.saves[0] as { section_results: { criteria_results: { passed?: boolean }[] }[] };
  expect(saved.section_results[0]?.criteria_results.filter((c) => c.passed === true)).toHaveLength(2);
});
