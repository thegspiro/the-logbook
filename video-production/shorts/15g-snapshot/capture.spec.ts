import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, offCamera, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';
import { LIBRARY, MODULE_CONFIG, PERMISSIONS, TRAUMA, TRAUMA_ITEM } from '../../guides/15-skills-01-sheet/skills';
import { queue, type Test } from '../../guides/15-skills-03-validate/queue';

/**
 * Short 15G — "Editing a Skill Sheet Used to Rewrite Old Scorecards".
 *
 * On a phone, John Smith's accepted trauma result shows the airway scored.
 * The officer deletes "Assesses the airway" from the published sheet and
 * saves (the PUT is asserted to drop it). Reopened, the scorecard still shows
 * the airway step (asserted), because it reads the copy of the sheet the test
 * was taken against. Every name is invented.
 */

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

async function mock(page: Page) {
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

test('capture 15g-snapshot', async ({ page }) => {
  test.setTimeout(600_000);
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);

  const main = page.getByRole('main');
  const airwayRow = () => main.getByText(AIRWAY).first();
  const openScorecard = async () => {
    await page.goto(`/training/skills-testing/test/${accepted.id}`);
    await airwayRow().waitFor();
    await settle(page);
  };
  const openEditor = async () => {
    await page.goto('/training/skills-testing/templates/tpl-trauma/edit');
    await main.getByRole('heading', { name: 'Edit Template' }).waitFor();
    await settle(page);
  };
  await openScorecard();

  await recordShots(page, '15g-snapshot', async (shot) => {
    await shot('hook', async () => {
      await centre(page, airwayRow());
    });
    await shot('position', async () => {
      await page.waitForTimeout(1000);
    });
    await shot('shift', async () => {
      await page.waitForTimeout(1000);
      await offCamera(openEditor);
    });
    await shot('delete', async () => {
      const airway = main.getByRole('textbox', { name: 'Criterion Label' }).nth(2);
      await expect(airway).toHaveValue(AIRWAY);
      await centre(page, airway);
      await page.waitForTimeout(800);
      await tap(page, main.getByRole('button', { name: 'Remove criterion' }).nth(2));
      await expect(main.getByRole('textbox', { name: 'Criterion Label' })).toHaveCount(4);
      await tap(page, main.getByRole('button', { name: 'Save Changes' }));
      await page.getByText('Template updated').first().waitFor();
      const sections = state.puts[0]?.sections as { criteria: { label: string }[] }[] | undefined;
      const labels = (sections ?? []).flatMap((s) => s.criteria.map((c) => c.label));
      expect(labels).toHaveLength(4);
      expect(labels).not.toContain(AIRWAY);
      await page.waitForTimeout(1000);
      await offCamera(openScorecard);
    });
    await shot('now', async () => {
      await expect(main.getByText(AIRWAY)).not.toHaveCount(0);
      await centre(page, airwayRow());
    });
    await shot('spot', async () => {
      await page.waitForTimeout(1000);
    });
  });
});
