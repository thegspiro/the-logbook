import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, offCamera, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';
import { LIBRARY, PERMISSIONS, TRAUMA_ITEM } from '../../guides/15-skills-01-sheet/skills';
import { listRow, queue, type Test } from '../../guides/15-skills-03-validate/queue';

/**
 * Short 15C — "Deliver a Failure in Person".
 *
 * On a phone, a training officer sets the department's skills-test results to
 * wait for an officer's release (the PUT is asserted to carry only that), then
 * releases John Smith's accepted result from Test Records once they have
 * talked to him (the release is asserted). Every name is invented.
 */

const [john] = queue();
const accepted: Test = Object.assign(john ?? ({} as Test), {
  pending_validation: false,
  result: 'fail',
  overall_score: 58,
  validated_at: '2027-03-10T16:20:00Z',
  validated_by_name: 'Alex Tester',
  effective_result_release: 'on_release',
});

const state = {
  config: {
    practical_skills_method: 'skills_testing',
    skills_result_disclosure: 'full',
    skills_result_release: 'on_completion',
  } as Record<string, unknown>,
  puts: [] as unknown[],
  released: [] as string[],
};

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
      const request = route.request();
      const path = new URL(request.url()).pathname.slice(base.length);
      if (path === '/templates') return json(route, [TRAUMA_ITEM, ...LIBRARY]);
      if (path === '/tests') {
        return json(route, { items: [{ ...listRow(accepted), released_at: accepted.released_at }], total: 1 });
      }
      if (path === `/tests/${accepted.id}/release`) {
        state.released.push(accepted.id);
        Object.assign(accepted, { released_at: '2027-03-10T17:00:00Z' });
        return json(route, accepted);
      }
      return json(route, []);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 15c-deliver-in-person', async ({ page }) => {
  test.setTimeout(600_000);
  await prepare(page);
  await signIn(page, { permissions: [...PERMISSIONS, 'training.configure'] });
  await mock(page);
  await page.goto('/training/my-training');

  const main = page.getByRole('main');
  await main.getByRole('button', { name: /Member Visibility Settings/ }).click();
  const when = main.getByRole('combobox', { name: 'When they see it' });
  await when.waitFor();
  await settle(page);
  const row = main.getByRole('group', { name: `${TRAUMA_ITEM.name}, John Smith` });
  const release = row.getByRole('button', { name: 'Release results to John Smith' });

  await recordShots(page, '15c-deliver-in-person', async (shot) => {
    await shot('hook', async () => {
      await centre(page, main.getByRole('combobox', { name: 'What the member sees' }));
    });
    await shot('set', async () => {
      await centre(page, when);
      await when.selectOption({ label: 'Only after an officer releases the result' });
      await settle(page);
      await tap(page, main.getByRole('button', { name: 'Save 1 Change' }));
      await expect.poll(() => state.puts).toEqual([{ skills_result_release: 'on_release' }]);
      await page.waitForTimeout(1500);
      await offCamera(async () => {
        await page.goto('/training/admin?page=skills-testing&tab=tests');
        await row.waitFor();
        await settle(page);
      });
    });
    await shot('held', async () => {
      await centre(page, release);
    });
    await shot('release', async () => {
      await tap(page, release);
      await expect.poll(() => state.released).toEqual([accepted.id]);
      await page.getByText('Results released to John Smith').first().waitFor();
    });
    await shot('scope', async () => {
      await page.waitForTimeout(800);
    });
  });
});
