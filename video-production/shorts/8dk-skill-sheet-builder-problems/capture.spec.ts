import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';
import { MODULE_CONFIG, PERMISSIONS, storedTemplate } from '../../guides/15-skills-01-sheet/skills';

/**
 * Short 8DK — "When the Skill Sheet Won't Save", on a phone.
 *
 * A training officer has built a new forcible-entry sheet off camera with two
 * problems left in it: Section 1's second criterion has no label, and
 * Section 2's checklist step has no items, with Section 2 collapsed. Create
 * Template is refused on the page (asserted: no POST is sent): each problem
 * is said under its control, "Fix these and save again" lists both by
 * section and criterion, and Section 2 opens by itself (showProblems in
 * frontend/src/pages/SkillTemplateBuilderPage.tsx). The second line of the
 * list jumps to the checklist; typing the items and the label clears each
 * mark and then the list. The second Create Template is asserted to POST
 * /training/skills-testing/templates with exactly the sheet's payload, and
 * the page moves to the new draft's Edit Template.
 *
 * Every name is invented.
 */

const NAME = 'Forcible Entry — Inward Door';
const NEW_ID = 'tpl-forcible';
const LABEL = 'Tries the door before forcing it';
const ITEMS = ['Halligan bar', 'Flat-head axe'];

const EXPECTED = {
  name: NAME,
  description: null,
  category: 'Fire Operations',
  visibility: 'all_members',
  time_limit_seconds: null,
  passing_percentage: 80,
  valid_for_months: null,
  require_all_critical: true,
  score_pass_fail_criteria: false,
  requirement_id: null,
  result_disclosure: null,
  result_release: null,
  result_viewer_positions: null,
  tags: [],
  sections: [
    {
      name: 'Size-Up',
      sort_order: 0,
      criteria: [
        { label: 'Checks the door for heat', type: 'pass_fail', required: true, sort_order: 0, starts_timer: false },
        { label: LABEL, type: 'pass_fail', required: false, sort_order: 1, starts_timer: false },
      ],
    },
    {
      name: 'Forcing the Door',
      sort_order: 1,
      criteria: [
        {
          label: 'Sets up the tools',
          type: 'checklist',
          required: false,
          sort_order: 0,
          checklist_items: ITEMS,
          starts_timer: false,
        },
      ],
    },
  ],
};

const state = {
  created: [] as Record<string, unknown>[],
  stored: null as ReturnType<typeof storedTemplate> | null,
  unmocked: new Set<string>(),
};

async function mock(page: Page) {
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
  await page.route('**/api/v1/training/programs/requirements**', (route) => json(route, []));
  const base = '/api/v1/training/skills-testing';
  await page.route(
    (url) => url.pathname.startsWith(base),
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.slice(base.length);
      const method = request.method();
      if (path === '/templates' && method === 'POST') {
        const body = request.postDataJSON() as Record<string, unknown>;
        state.created.push(body);
        state.stored = storedTemplate(NEW_ID, body, 'draft');
        return json(route, state.stored, 201);
      }
      if (path === `/templates/${NEW_ID}` && method === 'GET' && state.stored) return json(route, state.stored);
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE, hasTouch: true });

test('capture 8dk-skill-sheet-builder-problems', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  // The fixtures' catch-all answers `{}`; a GET answered that way is one this
  // capture forgot to mock.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await signIn(page, { permissions: [...TEST_USER.permissions, ...PERMISSIONS] });
  await mock(page);
  await page.goto('/training/skills-testing/templates/new');

  const main = page.getByRole('main');
  await main.getByRole('heading', { name: 'New Template' }).waitFor();
  await settle(page);

  const labels = main.locator('input[id^="criterion-criterion-label-"]');
  const sectionNames = main.getByRole('textbox', { name: 'Section name' });
  const create = main.getByRole('button', { name: 'Create Template', exact: true });
  const summary = main.getByRole('alert').filter({ hasText: 'Fix these and save again' });
  const checklist = main.locator('textarea[id^="criterion-checklist-items-one-per-line-"]');
  const noLabel = main.getByText('Give the criterion a label.', { exact: true });
  const noItems = main.getByText('At least one checklist item is required.', { exact: true });

  // The sheet as the officer left it, built before the recording starts.
  await main.getByRole('textbox', { name: 'Template Name' }).fill(NAME);
  await main.getByRole('textbox', { name: 'Category' }).fill('Fire Operations');
  await main.getByRole('spinbutton', { name: 'Passing Percentage (%)' }).fill('80');
  await sectionNames.nth(0).fill('Size-Up');
  await labels.nth(0).fill('Checks the door for heat');
  await main
    .getByRole('checkbox', { name: /^Critical/ })
    .first()
    .check();
  await main.getByRole('button', { name: 'Add Criterion' }).first().click();
  await main.getByRole('button', { name: 'Add Section' }).click();
  await sectionNames.nth(1).fill('Forcing the Door');
  await main.locator('select[id^="criterion-type-"]').nth(2).selectOption('checklist');
  await labels.nth(2).fill('Sets up the tools');
  await main.getByRole('button', { name: 'Collapse section' }).nth(1).click();
  await expect(checklist).toHaveCount(0);
  await centre(page, create);
  await settle(page);

  await recordShots(page, '8dk-skill-sheet-builder-problems', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('button', { name: 'Expand section' })).toBeVisible();
      await page.waitForTimeout(1200);
      await tap(page, create);
      await summary.waitFor();
      await page.waitForTimeout(400);
      expect(state.created).toEqual([]);
    });

    await shot('marked', async () => {
      await expect(labels.nth(1)).toHaveAttribute('aria-invalid', 'true');
      await centre(page, noLabel);
      await page.waitForTimeout(1200);
    });

    await shot('list', async () => {
      await expect(summary.getByRole('link')).toHaveText([
        'Section 1, Criterion 2: Give the criterion a label.',
        'Section 2, Criterion 1: At least one checklist item is required.',
      ]);
      await centre(page, summary);
      await page.waitForTimeout(1500);
    });

    await shot('opened', async () => {
      // The line wraps on a phone, so the middle of the inline link's box is
      // the gap beside its second line, which the list item would take. As a
      // block it is the same two lines, with text at its middle.
      const second = summary.getByRole('link').nth(1);
      await second.evaluate((el) => {
        (el as HTMLElement).style.display = 'inline-block';
      });
      await tap(page, second);
      await expect(checklist).toBeFocused();
      await expect(main.getByRole('button', { name: 'Collapse section' }).nth(1)).toHaveAttribute(
        'aria-expanded',
        'true'
      );
      await expect(noItems).toBeVisible();
      await page.waitForTimeout(1200);
    });

    await shot('fix', async () => {
      await checklist.pressSequentially(ITEMS[0] ?? '', { delay: 70 });
      await expect(noItems).toHaveCount(0);
      await checklist.press('Enter');
      await checklist.pressSequentially(ITEMS[1] ?? '', { delay: 70 });
      await page.waitForTimeout(500);
      await centre(page, labels.nth(1));
      await tap(page, labels.nth(1));
      await labels.nth(1).pressSequentially(LABEL, { delay: 55 });
      await expect(noLabel).toHaveCount(0);
      await expect(summary).toHaveCount(0);
      await page.waitForTimeout(600);
    });

    await shot('save', async () => {
      await centre(page, create);
      await tap(page, create);
      await expect.poll(() => state.created.length).toBe(1);
      expect(state.created[0]).toEqual(EXPECTED);
      await page.waitForURL(`**/skills-testing/templates/${NEW_ID}/edit`);
      await main.getByRole('heading', { name: 'Edit Template' }).waitFor();
      await page.getByText('Template created').first().waitFor();
      await page.waitForTimeout(1500);
    });
  });

  expect(state.created).toHaveLength(1);
  expect([...state.unmocked]).toEqual([]);
});
