import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, offCamera, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';
import { LIBRARY, MODULE_CONFIG, PERMISSIONS, SUMMARY, TRAUMA_ITEM } from '../../guides/15-skills-01-sheet/skills';
import { OFFICER_ID, SELF_REFUSAL, listRow, queue } from '../../guides/15-skills-03-validate/queue';

/**
 * Short 15J — "You Can't Sign Off Your Own Skills Test".
 *
 * On a phone, training officer Alex Tester finds their own result, examined
 * by Kara Smithers, in the validation queue marked for another officer, and
 * its scorecard offers no accept, send-back or void (asserted). Signed in as
 * a second officer, Morgan Reyes, the same result is accepted (asserted). The
 * mock answers Alex with the backend's refusal, and nothing reaches it.
 * Every name is invented.
 */

const QUEUE_URL = '/training/admin?page=skills-testing&tab=tests&status=pending_validation';
const self = queue().find((t) => t.candidate_id === OFFICER_ID);
const SECOND = { id: 'u-mreyes', name: 'Morgan Reyes' };

const state = { who: OFFICER_ID, validated: [] as string[], refused: 0 };

async function mock(page: Page) {
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, MODULE_CONFIG));
  await page.route('**/api/v1/roles', (route) => json(route, []));
  const base = '/api/v1/training/skills-testing';
  await page.route(
    (url) => url.pathname.startsWith(base),
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.slice(base.length);
      if (!self) return json(route, []);
      if (path === '/summary') return json(route, { ...SUMMARY, pending_validation: self.pending_validation ? 1 : 0 });
      if (path === '/templates') return json(route, [TRAUMA_ITEM, ...LIBRARY]);
      if (path === '/tests') return json(route, { items: [listRow(self)], total: 1 });
      if (path === `/tests/${self.id}/viewers`) return json(route, []);
      if (path === `/tests/${self.id}/validate` && request.method() === 'POST') {
        if (state.who === self.candidate_id) {
          state.refused += 1;
          return json(route, { detail: SELF_REFUSAL }, 400);
        }
        state.validated.push(self.id);
        Object.assign(self, {
          pending_validation: false,
          validated_at: '2027-03-10T16:20:00Z',
          validated_by_name: SECOND.name,
          version: self.version + 1,
        });
        return json(route, self);
      }
      if (path === `/tests/${self.id}`) return json(route, self);
      return json(route, []);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 15j-not-your-own', async ({ page }) => {
  test.setTimeout(600_000);
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto(QUEUE_URL);

  const main = page.getByRole('main');
  const row = main.getByRole('group', { name: `${TRAUMA_ITEM.name}, Alex Tester` });
  const another = row.getByText('Another officer decides this one');
  await another.waitFor();
  await settle(page);
  const heading = main.getByRole('heading', { name: `${TRAUMA_ITEM.name} result` });
  const accept = main.getByRole('button', { name: 'Accept result' });
  const openScorecard = async () => {
    await page.goto(`/training/skills-testing/test/${self?.id}`);
    await heading.waitFor();
    await settle(page);
  };

  await recordShots(page, '15j-not-your-own', async (shot) => {
    await shot('hook', async () => {
      await centre(page, another);
    });
    await shot('own', async () => {
      await tap(page, row.getByRole('button', { name: TRAUMA_ITEM.name }));
      await heading.waitFor();
      await settle(page);
      await expect(accept).toHaveCount(0);
      await expect(main.getByRole('button', { name: 'Void result' })).toHaveCount(0);
      await expect(main.getByRole('button', { name: 'Send back to examiner' })).toHaveCount(0);
      await centre(page, main.getByText(/^This is your own result\./));
      await page.waitForTimeout(1500);
      await offCamera(async () => {
        state.who = SECOND.id;
        await page.route('**/api/v1/auth/me', (route) =>
          json(route, {
            ...TEST_USER,
            id: SECOND.id,
            username: 'mreyes',
            email: 'mreyes@example.com',
            first_name: 'Morgan',
            last_name: 'Reyes',
            permissions: PERMISSIONS,
          })
        );
        await openScorecard();
      });
    });
    await shot('second', async () => {
      await centre(page, accept);
      await tap(page, accept);
      await expect.poll(() => state.validated).toEqual([self?.id]);
      const accepted = main.getByText(/^Accepted .* by Morgan Reyes\./);
      await accepted.waitFor();
      await centre(page, accepted);
    });
  });

  expect(state.refused).toBe(0);
});
