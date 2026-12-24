import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, choose, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';
import {
  LIBRARY,
  MODULE_CONFIG,
  PERMISSIONS,
  listItem,
  searchCandidates,
  storedTemplate,
} from '../../guides/15-skills-01-sheet/skills';

/**
 * Short 8CO — "Who Can See a Skill Sheet", on a phone.
 *
 * A training officer edits a published pump-operations sheet and steps its
 * Visibility through the builder's three options, from All Members to
 * Officers Only to Assigned Members Only, then saves: the PUT is asserted to
 * carry visibility "assigned_only".
 *
 * Then, as a member holding only training.view: the templates list answers as
 * list_templates does for a member a skills test names as the candidate
 * (backend/app/api/v1/endpoints/skills_testing.py, _assigned_template_ids), so
 * the sheet is on their Skills Testing page. They open it, which starts on
 * Practice Run with themselves as the candidate; swapping themselves for a
 * colleague brings up the start screen's assigned-only warning and disables
 * Begin Practice (asserted; no test is created), as create_test refuses one
 * below officer. Last, a member never tested on it gets the list without it.
 *
 * Every name is invented.
 */

const NAME = 'Pump Operations — Driver Qualification';
const SHEET_ID = 'tpl-pump';
const BODY = {
  name: NAME,
  description: 'Drafting, relay pumping and pressure control for driver candidates',
  category: 'Apparatus',
  time_limit_seconds: 1200,
  passing_percentage: 80,
  require_all_critical: true,
  score_pass_fail_criteria: false,
  visibility: 'all_members',
  tags: [],
  sections: [
    {
      name: 'Setup',
      sort_order: 0,
      criteria: [
        { label: 'Chocks the wheels and sets the parking brake', type: 'pass_fail', required: true, sort_order: 0 },
        { label: 'Engages the pump', type: 'pass_fail', required: true, sort_order: 1 },
      ],
    },
    {
      name: 'Water Supply',
      sort_order: 1,
      criteria: [
        {
          label: 'Establishes a draft within 60 seconds',
          type: 'time_limit',
          required: true,
          sort_order: 0,
          time_limit_seconds: 60,
        },
        { label: 'Sets the discharge pressure', type: 'score', required: false, sort_order: 1, max_score: 5 },
      ],
    },
  ],
};
const SHEET_ITEM = (visibility: string) =>
  listItem(SHEET_ID, NAME, 'Apparatus', 2, 4, { description: BODY.description, visibility });

const state = {
  viewer: 'officer' as 'officer' | 'candidate' | 'other',
  permissions: PERMISSIONS,
  visibility: 'all_members',
  updated: [] as Record<string, unknown>[],
  created: [] as Record<string, unknown>[],
  unmocked: new Set<string>(),
};

const stored = () => storedTemplate(SHEET_ID, { ...BODY, visibility: state.visibility }, 'published');

async function mock(page: Page) {
  await page.route('**/api/v1/auth/me', (route) => json(route, { ...TEST_USER, permissions: state.permissions }));
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'scheduling', 'training'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  // Positions for the builder's named-viewer picker; none are needed here.
  await page.route('**/api/v1/roles', (route) => json(route, []));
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
      const method = request.method();
      if (path === '/templates') {
        // list_templates: an officer sees every sheet; a member sees an
        // assigned_only one only once a skills test names them as candidate.
        const own = state.viewer === 'other' ? [] : [SHEET_ITEM(state.visibility)];
        return json(route, [...own, ...LIBRARY]);
      }
      if (path === `/templates/${SHEET_ID}` && method === 'PUT') {
        const body = request.postDataJSON() as Record<string, unknown>;
        state.updated.push(body);
        if (typeof body.visibility === 'string') state.visibility = body.visibility;
        return json(route, stored());
      }
      if (path === `/templates/${SHEET_ID}`) return json(route, stored());
      if (path.startsWith('/templates/')) return json(route, { detail: 'Skill template not found' }, 404);
      if (path === '/candidates') return json(route, searchCandidates(url.searchParams.get('q') ?? ''));
      if (path === '/tests' && method === 'POST') {
        state.created.push(request.postDataJSON() as Record<string, unknown>);
        return json(route, { detail: 'Only an officer can assign this skill sheet to another member' }, 403);
      }
      if (path === '/tests') return json(route, { items: [], total: 0 });
      if (path === '/summary') {
        return json(route, {
          total_templates: LIBRARY.length + 1,
          published_templates: LIBRARY.length + 1,
          total_tests: 0,
          tests_this_month: 0,
          pass_rate: null,
          average_score: null,
          pending_validation: 0,
        });
      }
      return json(route, []);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8co-who-sees-a-sheet', async ({ page }) => {
  test.setTimeout(600_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto(`/training/skills-testing/templates/${SHEET_ID}/edit`);

  const main = page.getByRole('main');
  const visibility = main.getByRole('combobox', { name: 'Visibility', exact: true });
  await expect(visibility).toHaveValue('all_members');
  await settle(page);

  const card = main.getByRole('button', { name: new RegExp(`^${NAME}`) });
  const search = main.getByRole('textbox', { name: 'Search candidates by name' });
  const warning = main.getByText(
    'This skill sheet is for assigned members only, so only an officer can test someone else on it. You can still practice it yourself.',
    { exact: true }
  );

  async function asMember(viewer: 'candidate' | 'other') {
    // The same fixture user with the officer's permission taken away: a
    // reload reads /auth/me again, which is quicker off camera than a new
    // sign-in and leaves the screen frozen for less time.
    state.viewer = viewer;
    state.permissions = ['training.view'];
    await page.goto('/training/skills-testing');
    await main
      .getByText(LIBRARY[0]?.name ?? '', { exact: true })
      .first()
      .waitFor();
    await settle(page);
  }

  await recordShots(page, '8co-who-sees-a-sheet', async (shot) => {
    await shot('hook', async () => {
      await centre(page, visibility);
      await expect(visibility.locator('option:checked')).toHaveText('All Members');
      await expect(main.getByText('Controls who can see this test. Officers always have full access.')).toBeVisible();
      await page.waitForTimeout(800);
    });

    await shot('officers', async () => {
      await choose(page, visibility, 'officers_only');
      await expect(visibility.locator('option:checked')).toHaveText('Officers Only');
      await page.waitForTimeout(600);
    });

    await shot('assigned', async () => {
      await choose(page, visibility, 'assigned_only');
      await expect(visibility.locator('option:checked')).toHaveText('Assigned Members Only');
      await page.waitForTimeout(600);
    });

    await shot(
      'save',
      async () => {
        const save = main.locator('form').getByRole('button', { name: 'Save Changes' });
        await centre(page, save);
        await tap(page, save);
        await expect.poll(() => state.updated.length).toBe(1);
        expect(state.updated[0]).toEqual(
          expect.objectContaining({ name: NAME, visibility: 'assigned_only', passing_percentage: 80 })
        );
        await page.getByText('Template updated').first().waitFor();
      },
      () => asMember('candidate')
    );

    await shot('member', async () => {
      await centre(page, card);
      await page.waitForTimeout(900);
      await tap(page, card);
      await page.waitForURL('**/skills-testing/test/new**');
      await main.getByRole('button', { name: 'Change template' }).waitFor();
      await expect(main.getByRole('button', { name: /^Practice Run/ })).toHaveAttribute('aria-pressed', 'true');
      const self = main.getByRole('button', { name: 'Remove Alex Tester' });
      await centre(page, self);
    });

    await shot(
      'peer',
      async () => {
        await tap(page, main.getByRole('button', { name: 'Remove Alex Tester' }));
        await tap(page, search);
        await search.pressSequentially('jordan', { delay: 120 });
        await tap(page, main.getByRole('button', { name: 'Jordan Small' }));
        await main.getByRole('button', { name: 'Remove Jordan Small' }).waitFor();
        await centre(page, warning);
        await expect(warning).toBeVisible();
        // The start screen holds Begin Practice back while the warning shows,
        // as create_test would refuse the test below officer.
        await expect(main.getByRole('button', { name: 'Begin Practice' })).toBeDisabled();
      },
      () => asMember('other')
    );

    await shot('others', async () => {
      await expect(card).toHaveCount(0);
      await centre(page, main.getByText(LIBRARY[0]?.name ?? '', { exact: true }).first());
      await page.waitForTimeout(1200);
    });
  });

  expect(state.created).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
