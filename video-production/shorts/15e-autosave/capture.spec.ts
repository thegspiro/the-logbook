import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';
import { MODULE_CONFIG, TRAUMA, TRAUMA_ITEM } from '../../guides/15-skills-01-sheet/skills';

/**
 * Short 15E — "Stop Losing Scoring When Your Phone Locks".
 *
 * On a phone, an examiner scores the first two steps of John Smith's trauma
 * evaluation and presses nothing. The screen's own autosave writes them
 * within its 30-second interval (asserted, on camera), the page is
 * then loaded afresh from what the server holds. It reopens on the section
 * still to score, Section 1 reads two of two, and back in it both marks are
 * still set (asserted). Then another examiner's save moves the stored test
 * on a version: the next Save is refused with the endpoint's 409, the banner
 * asks for a reload, and nothing retries meanwhile (asserted). Every name is
 * invented.
 */

const TEST_ID = 'test-js-autosave';

const state = {
  saves: [] as Record<string, unknown>[],
  refused: 0,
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
        // The optimistic lock the endpoint applies: a save written against a
        // version someone else has since replaced is refused.
        if (body.expected_version !== state.current.version) {
          state.refused += 1;
          return json(route, { detail: 'This test was changed by someone else. Reload it and try again.' }, 409);
        }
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
    await main.getByRole('button', { name: /^Section 1, / }).waitFor({ timeout: 30_000 });
    await settle(page);
  };
  await openTest();
  await pass.first().waitFor({ timeout: 30_000 });
  // The autosave runs every 30 seconds from the page's load. Started this far
  // ahead, its first tick lands while the 'live' shot is on screen.
  const loaded = Date.now();
  await page.waitForTimeout(12_000);

  await recordShots(page, '15e-autosave', async (shot) => {
    await shot('hook', async () => {
      await tap(page, pass.nth(0));
      await expect(pass.nth(0)).toHaveAttribute('aria-pressed', 'true');
      await page.waitForTimeout(700);
      await tap(page, pass.nth(1));
      await expect(pass.nth(1)).toHaveAttribute('aria-pressed', 'true');
    });
    await shot(
      'live',
      async () => {
        await centre(page, status('Saves as you go'));
        await status('Saved').waitFor({ timeout: Math.max(5_000, 40_000 - (Date.now() - loaded)) });
        expect(state.saves.length).toBeGreaterThan(0);
      },
      async () => {
        await page.goto('about:blank');
        await openTest();
      }
    );
    await shot('back', async () => {
      // Reopened, the screen goes to the first section still to score; the
      // marks are in the section before it, two of two scored.
      const first = main.getByRole('button', { name: 'Section 1, Scene Size-Up: 2 of 2 steps scored' });
      await centre(page, first);
      await page.waitForTimeout(900);
      await tap(page, first);
      await expect(pass.nth(0)).toHaveAttribute('aria-pressed', 'true');
      await expect(pass.nth(1)).toHaveAttribute('aria-pressed', 'true');
      await centre(page, pass.nth(1));
    });
    await shot('save', async () => {
      await centre(page, main.getByRole('button', { name: 'Save', exact: true }));
    });
    await shot('conflict', async () => {
      // Another examiner's save, on another screen, moves the stored test on.
      state.current = { ...state.current, version: Number(state.current.version) + 1 };
      const banner = main.getByText('Someone else changed this test. Your scoring is not being saved.');
      await tap(page, main.getByRole('button', { name: 'Save', exact: true }));
      await banner.waitFor();
      await centre(page, banner);
      const refusals = state.refused;
      await page.waitForTimeout(1500);
      expect(state.refused).toBe(refusals);
      await expect(main.getByRole('button', { name: 'Reload current results' })).toBeVisible();
    });
  });

  const saved = state.saves[0] as { section_results: { criteria_results: { passed?: boolean }[] }[] };
  expect(saved.section_results[0]?.criteria_results.filter((c) => c.passed === true)).toHaveLength(2);
});
