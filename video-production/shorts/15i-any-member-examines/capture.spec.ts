import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, offCamera, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';
import {
  LIBRARY,
  MODULE_CONFIG,
  PERMISSIONS,
  SUMMARY,
  TRAUMA,
  TRAUMA_ITEM,
  searchCandidates,
} from '../../guides/15-skills-01-sheet/skills';
import { listRow, queue } from '../../guides/15-skills-03-validate/queue';

/**
 * Short 15I — "You Don't Have to Be an Officer to Run a Skills Test".
 *
 * On a phone, a member holding only `training.view` opens the trauma sheet,
 * chooses Official Evaluation (asserted) and names John Smith as the
 * candidate. Then, signed in as a training officer, John's submitted result
 * reads as awaiting validation and is accepted (the validate call is
 * asserted). Every name is invented.
 */

const [john] = queue();
const state = { validated: [] as string[] };

async function mock(page: Page) {
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, MODULE_CONFIG));
  await page.route('**/api/v1/training/programs/requirements**', (route) => json(route, []));
  await page.route('**/api/v1/roles', (route) => json(route, []));
  const base = '/api/v1/training/skills-testing';
  await page.route(
    (url) => url.pathname.startsWith(base),
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname.slice(base.length);
      if (path === '/summary') return json(route, { ...SUMMARY, pending_validation: john?.pending_validation ? 1 : 0 });
      if (path === '/templates') return json(route, [TRAUMA_ITEM, ...LIBRARY]);
      if (path === '/templates/tpl-trauma') return json(route, TRAUMA);
      if (path.startsWith('/templates/')) return json(route, { ...TRAUMA, id: path.split('/')[2] });
      if (path === '/candidates') return json(route, searchCandidates(url.searchParams.get('q') ?? ''));
      if (!john) return json(route, []);
      if (path === '/tests') return json(route, { items: [listRow(john)], total: 1 });
      if (path === `/tests/${john.id}/viewers`) return json(route, []);
      if (path === `/tests/${john.id}/validate` && request.method() === 'POST') {
        state.validated.push(john.id);
        Object.assign(john, {
          pending_validation: false,
          validated_at: '2027-03-10T16:20:00Z',
          validated_by_name: 'Alex Tester',
          version: john.version + 1,
        });
        return json(route, john);
      }
      if (path === `/tests/${john.id}`) return json(route, john);
      return json(route, []);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 15i-any-member-examines', async ({ page }) => {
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
  const official = main.getByRole('button', { name: /^Official Evaluation/ });
  const banner = main.getByText("Awaiting a training officer's validation");
  const accept = main.getByRole('button', { name: 'Accept result' });
  const accepted = main.getByText(/^Accepted .* by Alex Tester\./);

  await recordShots(page, '15i-any-member-examines', async (shot) => {
    await shot('hook', async () => {
      await tap(page, card);
      await page.waitForURL('**/skills-testing/test/new**');
      await main.getByRole('button', { name: 'Change template' }).waitFor();
      await settle(page);
      await centre(page, official);
      await tap(page, official);
      await expect(official).toHaveAttribute('aria-pressed', 'true');
    });
    await shot('clipboard', async () => {
      const self = main.getByRole('button', { name: 'Remove Alex Tester' });
      await centre(page, self);
      await tap(page, self);
      await tap(page, search);
      await search.pressSequentially('john s', { delay: 120 });
      await tap(page, main.getByRole('button', { name: 'John Smith' }));
      await main.getByRole('button', { name: 'Remove John Smith' }).waitFor();
      await centre(page, main.getByRole('button', { name: 'Begin Evaluation' }));
      await page.waitForTimeout(1000);
      await offCamera(async () => {
        await signIn(page, { permissions: PERMISSIONS });
        await mock(page);
        await page.goto(`/training/skills-testing/test/${john?.id}`);
        await banner.waitFor();
        await settle(page);
      });
    });
    await shot('pending', async () => {
      await centre(page, banner);
      await page.waitForTimeout(1500);
      await centre(page, main.getByText('Controls major bleeding within 60 seconds'));
    });
    await shot('sign', async () => {
      await centre(page, accept);
      await tap(page, accept);
      await expect.poll(() => state.validated).toEqual([john?.id]);
      await accepted.waitFor();
      await centre(page, accepted);
    });
    await shot('officer', async () => {
      await page.waitForTimeout(1000);
    });
  });
});
