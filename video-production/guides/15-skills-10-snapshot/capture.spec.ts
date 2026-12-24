import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, offCamera, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import { LIBRARY, MODULE_CONFIG, PERMISSIONS, TRAUMA, TRAUMA_ITEM } from '../15-skills-01-sheet/skills';
import { queue, type Test } from '../15-skills-03-validate/queue';

/**
 * Skills Testing, Chapter 8 — "The Bug Worth Knowing About", on a landscape
 * tablet.
 *
 * John Smith's accepted trauma result is on screen, with the airway scored.
 * The officer then deletes "Assesses the airway" from the published sheet and
 * saves it (the PUT is asserted to drop it). Reopened, the scorecard still
 * shows the airway step and its score (asserted): it reads the copy of the
 * sheet the test was taken against, not the edited template. Every name is
 * invented.
 */

const SCREEN = { width: 1180, height: 820 };
const AIRWAY = 'Assesses the airway';

const [john] = queue();
const accepted: Test = Object.assign(john ?? ({} as Test), {
  pending_validation: false,
  validated_at: '2027-03-10T16:20:00Z',
  validated_by_name: 'Alex Tester',
});

const state = {
  template: { ...TRAUMA } as Record<string, unknown>,
  puts: [] as Record<string, unknown>[],
};

async function mockTesting(page: Page) {
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, MODULE_CONFIG));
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
        state.template = { ...state.template, ...body, version: Number(state.template.version) + 1 };
        return json(route, state.template);
      }
      if (path === '/templates/tpl-trauma') return json(route, state.template);
      if (path === `/tests/${accepted.id}/viewers`) return json(route, []);
      if (path === `/tests/${accepted.id}`) return json(route, accepted);
      return json(route, []);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 15-skills-10-snapshot', async ({ page }) => {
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
  await signIn(page, { permissions: PERMISSIONS });
  await mockTesting(page);

  const main = page.getByRole('main');
  const openScorecard = async () => {
    await page.goto(`/training/skills-testing/test/${accepted.id}`);
    await main.getByText(AIRWAY).first().waitFor();
    await settle(page);
  };
  await openScorecard();

  await recordShots(page, '15-skills-10-snapshot', async (shot) => {
    await shot('promise', async () => {
      await centre(page, main.getByText(AIRWAY).first());
    });
    await shot('position', async () => {
      await page.waitForTimeout(1000);
    });
    await shot('shift', async () => {
      await page.waitForTimeout(1000);
    });
    await shot('quiet', async () => {
      await page.waitForTimeout(800);
    });
    await shot('edit', async () => {
      await offCamera(async () => {
        await page.goto('/training/skills-testing/templates/tpl-trauma/edit');
        await main.getByRole('heading', { name: 'Edit Template' }).waitFor();
        await settle(page);
      });
      const airway = main.getByRole('textbox', { name: 'Criterion Label' }).nth(2);
      await expect(airway).toHaveValue(AIRWAY);
      await centre(page, airway);
    });
    await shot('delete', async () => {
      await tap(page, main.getByRole('button', { name: 'Remove criterion' }).nth(2));
      await expect(main.getByRole('textbox', { name: 'Criterion Label' })).toHaveCount(4);
      await tap(page, main.locator('form').getByRole('button', { name: 'Save Changes' }));
      await page.getByText('Template updated').first().waitFor();
      const sections = state.puts[0]?.sections as { criteria: { label: string }[] }[] | undefined;
      const labels = (sections ?? []).flatMap((s) => s.criteria.map((c) => c.label));
      expect(labels).toHaveLength(4);
      expect(labels).not.toContain(AIRWAY);
    });
    await shot('now', async () => {
      await offCamera(openScorecard);
      await expect(main.getByText(AIRWAY)).not.toHaveCount(0);
      await centre(page, main.getByText(AIRWAY).first());
    });
    await shot('future', async () => {
      await page.waitForTimeout(1000);
    });
    await shot('backfill', async () => {
      await page.waitForTimeout(1000);
    });
    await shot('spot', async () => {
      await page.waitForTimeout(1000);
    });
    await shot('outro', async () => {
      await page.waitForTimeout(800);
    });
  });
});
