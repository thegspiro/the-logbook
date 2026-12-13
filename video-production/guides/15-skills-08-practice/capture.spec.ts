import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import { LIBRARY, MODULE_CONFIG, TRAUMA, TRAUMA_ITEM, searchCandidates } from '../15-skills-01-sheet/skills';

/**
 * Skills Testing, Chapter 6 (second half) — "Practice", on a landscape
 * tablet.
 *
 * An ordinary member, with no training permission, opens the trauma sheet.
 * The start screen lands on Practice Run (asserted) with the member already
 * named as the candidate. They swap themselves for a peer, Kara Smithers,
 * and begin: the create is asserted as a practice test of Kara. Every name is
 * invented.
 */

const SCREEN = { width: 1180, height: 820 };
const TEST_ID = 'test-practice-1';

const state = { created: null as null | Record<string, unknown>, current: null as null | Record<string, unknown> };

async function mockTesting(page: Page) {
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, MODULE_CONFIG));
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
      if (path === '/tests') return json(route, { items: [], total: 0 });
      return json(route, []);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 15-skills-08-practice', async ({ page }) => {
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
  await signIn(page, { permissions: ['training.view'] });
  await mockTesting(page);
  await page.goto('/training/skills-testing');
  await settle(page);

  const main = page.getByRole('main');
  const card = main.getByRole('button', { name: /^Patient Assessment — Trauma/ });
  await card.waitFor();
  const search = main.getByRole('textbox', { name: 'Search candidates by name' });
  const practice = main.getByRole('button', { name: /^Practice Run/ });

  await recordShots(page, '15-skills-08-practice', async (shot) => {
    await shot('used', async () => {
      await centre(page, card);
    });
    await shot('open', async () => {
      await tap(page, card);
      await page.waitForURL('**/skills-testing/test/new**');
      await main.getByRole('button', { name: 'Change template' }).waitFor();
      await expect(practice).toHaveAttribute('aria-pressed', 'true');
      await centre(page, practice);
    });
    await shot('self', async () => {
      await centre(page, main.getByRole('button', { name: 'Remove Alex Tester' }));
    });
    await shot('peer', async () => {
      await tap(page, main.getByRole('button', { name: 'Remove Alex Tester' }));
      await centre(page, search);
      await tap(page, search);
      await search.pressSequentially('kara', { delay: 150 });
      await tap(page, main.getByRole('button', { name: 'Kara Smithers' }));
      await main.getByRole('button', { name: 'Remove Kara Smithers' }).waitFor();
    });
    await shot('officer', async () => {
      await page.waitForTimeout(1000);
    });
    await shot('begin', async () => {
      await tap(page, main.getByRole('button', { name: 'Begin Practice' }));
      await page.waitForURL(`**/test/${TEST_ID}/active`);
      expect(state.created).toMatchObject({ template_id: TRAUMA.id, candidate_id: 'u-ksmithers', is_practice: true });
      await main.getByRole('button', { name: 'PASS' }).first().waitFor();
      await settle(page);
    });
    await shot('theirs', async () => {
      await page.waitForTimeout(1000);
    });
    await shot('never', async () => {
      await page.waitForTimeout(800);
    });
    await shot('restricted', async () => {
      await page.waitForTimeout(800);
    });
    await shot('outro', async () => {
      await page.waitForTimeout(600);
    });
  });
});
