import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, offCamera, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';
import { PERMISSIONS } from '../../guides/15-skills-01-sheet/skills';
import { TESTS } from '../../guides/15-skills-09-member/results';

/**
 * Short 15D — "Your Notes Aren't Always for the Candidate".
 *
 * On a phone, a member's accepted trauma result shows the examiner's candid
 * note. A training officer sets "What the member sees" to Scores only (the PUT
 * is asserted to carry only that), and the same result then reads with every
 * mark but no written notes (asserted). The second answer stands in for the
 * server's `redact_test_for_view`, which strips the test's notes and every
 * section review note under that tier. Every name is invented.
 */

const NOTE = 'Hesitant on the airway. Needed two prompts before the jaw thrust.';
const [official] = TESTS;

const state = {
  config: {
    practical_skills_method: 'skills_testing',
    skills_result_disclosure: 'full',
    skills_result_release: 'on_completion',
  } as Record<string, unknown>,
  puts: [] as unknown[],
};

function asTheMemberSeesIt() {
  if (state.config.skills_result_disclosure === 'scores') {
    return { ...official, notes: null, effective_result_disclosure: 'scores' };
  }
  return { ...official, notes: NOTE };
}

async function mock(page: Page) {
  await page.route('**/api/v1/training/module-config/config', async (route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      state.puts.push(body);
      state.config = { ...state.config, ...body };
    }
    return json(route, state.config);
  });
  await page.route('**/api/v1/training/module-config/my-training**', (route) =>
    json(route, { visibility: {}, requirements_detail: [], training_records: [] })
  );
  await page.route('**/api/v1/roles', (route) => json(route, []));
  const base = '/api/v1/training/skills-testing';
  await page.route(
    (url) => url.pathname.startsWith(base),
    async (route) => {
      const path = new URL(route.request().url()).pathname.slice(base.length);
      if (path === `/tests/${official?.id}`) return json(route, asTheMemberSeesIt());
      if (path === '/tests') return json(route, { items: [asTheMemberSeesIt()], total: 1 });
      return json(route, []);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 15d-scores-only', async ({ page }) => {
  test.setTimeout(600_000);
  await prepare(page);
  await signIn(page, { permissions: [...PERMISSIONS, 'training.configure'] });
  await mock(page);

  const main = page.getByRole('main');
  const notes = main.getByText('Examiner notes');
  const breakdown = main.getByText('How this score was calculated');
  const openResult = async () => {
    await page.goto(`/training/my-skill-tests/${official?.id}`);
    await breakdown.waitFor();
    await settle(page);
  };
  await openResult();
  await expect(main.getByText(NOTE)).toBeVisible();

  await recordShots(page, '15d-scores-only', async (shot) => {
    await shot('hook', async () => {
      await centre(page, main.getByText(NOTE));
      await page.waitForTimeout(1500);
      await offCamera(async () => {
        await page.goto('/training/my-training');
        await main.getByRole('button', { name: /Member Visibility Settings/ }).click();
        await main.getByRole('combobox', { name: 'What the member sees' }).waitFor();
        await settle(page);
      });
    });
    await shot('set', async () => {
      const what = main.getByRole('combobox', { name: 'What the member sees' });
      await centre(page, what);
      await what.selectOption({ value: 'scores' });
      await settle(page);
      await tap(page, main.getByRole('button', { name: 'Save 1 Change' }));
      await expect.poll(() => state.puts).toEqual([{ skills_result_disclosure: 'scores' }]);
      await page.waitForTimeout(1500);
      await offCamera(openResult);
    });
    await shot('after', async () => {
      await expect(notes).toHaveCount(0);
      await expect(main.getByText(NOTE)).toHaveCount(0);
      await centre(page, breakdown);
      await page.waitForTimeout(1500);
      await page.mouse.wheel(0, 900);
      await settle(page);
    });
  });
});
