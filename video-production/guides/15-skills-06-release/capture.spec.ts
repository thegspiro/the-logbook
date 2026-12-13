import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, offCamera, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import { LIBRARY, MODULE_CONFIG, PERMISSIONS, TRAUMA_ITEM, searchCandidates } from '../15-skills-01-sheet/skills';
import { listRow, queue, type Test } from '../15-skills-03-validate/queue';

/**
 * Skills Testing, Chapter 5 (second half) — "Who Else, and Releasing One",
 * on a landscape tablet.
 *
 * John Smith's accepted trauma result is held until release, at scores only.
 * The officer searches "Sm": the candidate and the examiner are left out of
 * the matches (asserted), and Kara Smithers is named as a viewer (the POST is
 * asserted). In Test Records, Release sits beside Void on John's row and is
 * absent from a result still awaiting acceptance (asserted); releasing it is
 * asserted. Every name is invented.
 */

const SCREEN = { width: 1180, height: 820 };
const RECORDS_URL = '/training/admin?page=skills-testing&tab=tests';

const [john, , jordan] = queue();
const accepted: Test = Object.assign(john ?? ({} as Test), {
  pending_validation: false,
  validated_at: '2027-03-10T16:20:00Z',
  validated_by_name: 'Alex Tester',
  effective_result_disclosure: 'scores',
  effective_result_release: 'on_release',
});
const waiting: Test = Object.assign(jordan ?? ({} as Test), {
  id: 't-jsmall',
  candidate_id: 'u-jsmall',
  candidate_name: 'Jordan Small',
  examiner_id: 'u-ksmithers',
  examiner_name: 'Kara Smithers',
});

const state = {
  viewers: [] as Record<string, unknown>[],
  granted: [] as unknown[],
  released: [] as string[],
};

async function mockTesting(page: Page) {
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, MODULE_CONFIG));
  const base = '/api/v1/training/skills-testing';
  await page.route(
    (url) => url.pathname.startsWith(base),
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname.slice(base.length);
      if (path === '/templates') return json(route, [TRAUMA_ITEM, ...LIBRARY]);
      if (path === '/candidates') return json(route, searchCandidates(url.searchParams.get('q') ?? ''));
      if (path === '/tests')
        return json(route, {
          items: [accepted, waiting].map((t) => ({ ...listRow(t), released_at: t.released_at })),
          total: 2,
        });
      if (path === `/tests/${accepted.id}/viewers` && request.method() === 'POST') {
        const body = request.postDataJSON() as { user_id?: string };
        state.granted.push(body.user_id);
        const viewer = {
          id: `v-${state.viewers.length + 1}`,
          test_id: accepted.id,
          user_id: body.user_id,
          user_name: 'Kara Smithers',
          granted_by_name: 'Alex Tester',
          granted_at: '2027-03-10T16:30:00Z',
        };
        state.viewers.push(viewer);
        return json(route, viewer, 201);
      }
      if (path === `/tests/${accepted.id}/viewers`) return json(route, state.viewers);
      if (path === `/tests/${accepted.id}/release` && request.method() === 'POST') {
        state.released.push(accepted.id);
        Object.assign(accepted, { released_at: '2027-03-10T16:40:00Z', version: accepted.version + 1 });
        return json(route, accepted);
      }
      if (path === `/tests/${accepted.id}`) return json(route, accepted);
      return json(route, []);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 15-skills-06-release', async ({ page }) => {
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
  await page.goto(`/training/skills-testing/test/${accepted.id}`);
  await settle(page);

  const main = page.getByRole('main');
  const panel = main.getByText('Who else can see this result');
  await panel.waitFor();
  const search = main.getByRole('searchbox', { name: 'Search for a member to grant access to' });
  const match = (name: string) => main.getByRole('button', { name, exact: true });
  const row = (who: string) => main.getByRole('group', { name: `${TRAUMA_ITEM.name}, ${who}` });

  await recordShots(page, '15-skills-06-release', async (shot) => {
    await shot('hook', async () => {
      await centre(page, panel);
    });
    await shot('pertest', async () => {
      await page.waitForTimeout(1000);
    });
    await shot('search', async () => {
      await tap(page, search);
      await page.keyboard.type('Sm', { delay: 120 });
      await match('Kara Smithers').waitFor();
      await expect(match('John Smith')).toHaveCount(0);
      await expect(match('Dana Smiley')).toHaveCount(0);
      await settle(page);
    });
    await shot('why', async () => {
      await page.waitForTimeout(800);
    });
    await shot('add', async () => {
      await tap(page, match('Kara Smithers'));
      await expect.poll(() => state.granted).toEqual(['u-ksmithers']);
      await page.getByText('Kara Smithers can now see this result').first().waitFor();
    });
    await shot('never', async () => {
      await centre(page, main.getByText(/never\s+more\./));
    });
    await shot('held', async () => {
      await centre(page, main.getByRole('button', { name: 'Release to candidate' }));
    });
    await shot('records', async () => {
      await offCamera(async () => {
        await page.goto(RECORDS_URL);
        await row('Jordan Small').waitFor();
        await settle(page);
      });
      await centre(page, row('John Smith').getByRole('button', { name: 'Release results to John Smith' }));
    });
    await shot('any', async () => {
      await page.waitForTimeout(1000);
    });
    await shot('pending', async () => {
      await expect(row('Jordan Small').getByRole('button', { name: /^Release results/ })).toHaveCount(0);
      await centre(page, row('Jordan Small'));
    });
    await shot('release', async () => {
      await tap(page, row('John Smith').getByRole('button', { name: 'Release results to John Smith' }));
      await expect.poll(() => state.released).toEqual([accepted.id]);
      await page.getByText('Results released to John Smith').first().waitFor();
    });
    await shot('outro', async () => {
      await page.waitForTimeout(800);
    });
  });
});
