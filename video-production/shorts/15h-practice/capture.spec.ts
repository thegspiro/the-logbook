import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';
import { LIBRARY, MODULE_CONFIG, TRAUMA, TRAUMA_ITEM, searchCandidates } from '../../guides/15-skills-01-sheet/skills';
import { TESTS } from '../../guides/15-skills-09-member/results';

/**
 * Short 15H — "Any Member Can Run a Practice Test".
 *
 * On a phone, a member with no training permission opens the trauma sheet,
 * which starts on Practice Run (asserted), swaps themselves for Kara Smithers
 * and begins (the create is asserted as a practice test of Kara). Then, as a
 * candidate, they open their own practice result and delete it (the discard is
 * asserted). Last, back on the setup screen, Official Evaluation is chosen to
 * show the other mode. Every name is invented.
 */

const TEST_ID = 'test-practice-kara';
const mine = TESTS.find((t) => t.id === 't-practice');

const state = {
  created: null as null | Record<string, unknown>,
  current: null as null | Record<string, unknown>,
  deleted: [] as string[],
};

async function mock(page: Page) {
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, MODULE_CONFIG));
  await page.route('**/api/v1/training/module-config/my-training**', (route) =>
    json(route, { visibility: {}, requirements_detail: [], training_records: [] })
  );
  await page.route('**/api/v1/training/programs/requirements**', (route) => json(route, []));
  const base = '/api/v1/training/skills-testing';
  await page.route(
    (url) => url.pathname.startsWith(base),
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname.slice(base.length);
      if (path === '/templates') return json(route, [TRAUMA_ITEM, ...LIBRARY]);
      if (path === '/templates/tpl-trauma') return json(route, TRAUMA);
      if (path.startsWith('/templates/')) return json(route, { ...TRAUMA, id: path.split('/')[2] });
      if (path === '/candidates') return json(route, searchCandidates(url.searchParams.get('q') ?? ''));
      if (path === '/tests' && request.method() === 'POST') {
        const body = request.postDataJSON() as Record<string, unknown>;
        state.created = body;
        state.current = {
          id: TEST_ID,
          organization_id: 'org-demo',
          template_id: TRAUMA.id,
          template_name: TRAUMA_ITEM.name,
          candidate_id: body.candidate_id,
          candidate_name: 'Kara Smithers',
          examiner_id: 'e2e-user-id',
          examiner_name: 'Alex Tester',
          status: 'in_progress',
          result: 'incomplete',
          is_practice: body.is_practice,
          version: 1,
          section_results: [],
          created_at: '2027-03-13T10:00:00Z',
          updated_at: '2027-03-13T10:00:00Z',
          started_at: '2027-03-13T10:00:00Z',
          template_sections: TRAUMA.sections,
          template_time_limit_seconds: 600,
          template_require_all_critical: true,
        };
        return json(route, state.current, 201);
      }
      if (path === `/tests/${TEST_ID}`) return json(route, state.current);
      if (mine && path === `/tests/${mine.id}/discard`) {
        state.deleted.push(mine.id);
        return route.fulfill({ status: 204 });
      }
      if (mine && path === `/tests/${mine.id}`) return json(route, mine);
      if (path === '/tests') {
        const items = TESTS.filter((t) => !state.deleted.includes(t.id));
        return json(route, { items, total: items.length });
      }
      return json(route, []);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 15h-practice', async ({ page }) => {
  test.setTimeout(600_000);
  await prepare(page);
  await signIn(page, { permissions: ['training.view'] });
  await mock(page);
  await page.goto('/training/skills-testing');
  await settle(page);

  const main = page.getByRole('main');
  const card = main.getByRole('button', { name: /^Patient Assessment — Trauma/ });
  await card.waitFor();
  const search = main.getByRole('textbox', { name: 'Search candidates by name' });
  const practice = main.getByRole('button', { name: /^Practice Run/ });
  const remove = main.getByRole('button', { name: 'Delete this practice attempt' });

  await recordShots(page, '15h-practice', async (shot) => {
    await shot('hook', async () => {
      await centre(page, card);
    });
    await shot('pick', async () => {
      await tap(page, card);
      await page.waitForURL('**/skills-testing/test/new**');
      await main.getByRole('button', { name: 'Change template' }).waitFor();
      await expect(practice).toHaveAttribute('aria-pressed', 'true');
      await centre(page, practice);
      await page.waitForTimeout(800);
      const self = main.getByRole('button', { name: 'Remove Alex Tester' });
      await centre(page, self);
      await tap(page, self);
      await tap(page, search);
      await search.pressSequentially('kara', { delay: 120 });
      await tap(page, main.getByRole('button', { name: 'Kara Smithers' }));
      await main.getByRole('button', { name: 'Remove Kara Smithers' }).waitFor();
    });
    await shot(
      'begin',
      async () => {
        await tap(page, main.getByRole('button', { name: 'Begin Practice' }));
        await page.waitForURL(`**/test/${TEST_ID}/active`);
        expect(state.created).toMatchObject({ template_id: TRAUMA.id, candidate_id: 'u-ksmithers', is_practice: true });
        await main.getByRole('button', { name: 'PASS' }).first().waitFor();
        await settle(page);
        await tap(page, main.getByRole('button', { name: 'PASS' }).first());
      },
      async () => {
        await page.goto(`/training/my-skill-tests/${mine?.id}`);
        await remove.waitFor();
        await settle(page);
      }
    );
    await shot(
      'theirs',
      async () => {
        await centre(page, remove);
        await page.waitForTimeout(1000);
        await tap(page, remove);
        const dialog = page.getByRole('dialog', { name: 'Delete practice attempt?' });
        await tap(page, dialog.getByRole('button', { name: 'Delete', exact: true }));
        await expect.poll(() => state.deleted).toEqual([mine?.id]);
        await page.getByText('Practice attempt deleted').first().waitFor();
      },
      async () => {
        await page.goto('/training/skills-testing');
        await card.waitFor();
        await card.click();
        await main.getByRole('button', { name: 'Change template' }).waitFor();
        await settle(page);
      }
    );
    await shot('official', async () => {
      // The same setup screen, with the other mode: recorded, and sent to a
      // training officer to validate.
      const official = main.getByRole('button', { name: /^Official Evaluation/ });
      await centre(page, official);
      await page.waitForTimeout(600);
      await tap(page, official);
      await expect(official).toHaveAttribute('aria-pressed', 'true');
    });
  });
});
