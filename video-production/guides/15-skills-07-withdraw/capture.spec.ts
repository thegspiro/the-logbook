import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import { LIBRARY, MODULE_CONFIG, PERMISSIONS, TRAUMA_ITEM } from '../15-skills-01-sheet/skills';
import { listRow, queue, type Test } from '../15-skills-03-validate/queue';

/**
 * Skills Testing, Chapter 6 (first half) — "When a Result Shouldn't Stand",
 * on a landscape tablet.
 *
 * Test Records holds one row of each kind, and each offers only its own
 * action: a practice attempt is deleted (DELETE asserted, row gone), an
 * accepted official result is voided with a typed reason (POST asserted), and
 * an unfinished test is cancelled with no reason at all (POST asserted, no
 * reason sent). Every name is invented.
 */

const SCREEN = { width: 1180, height: 820 };
const RECORDS_URL = '/training/admin?page=skills-testing&tab=tests';
const REASON = 'Scored against the wrong sheet: this was the medical assessment.';

const [john, kara, self] = queue();
const accepted: Test = Object.assign(john ?? ({} as Test), {
  pending_validation: false,
  validated_at: '2027-03-10T16:20:00Z',
  validated_by_name: 'Alex Tester',
});
const practice: Test = Object.assign(kara ?? ({} as Test), {
  id: 't-practice',
  is_practice: true,
  pending_validation: false,
});
const unfinished: Test = Object.assign(self ?? ({} as Test), {
  id: 't-unfinished',
  candidate_id: 'u-jsmall',
  candidate_name: 'Jordan Small',
  examiner_id: 'u-dsmiley',
  examiner_name: 'Dana Smiley',
  status: 'in_progress',
  result: 'incomplete',
  overall_score: null,
  completed_at: null,
  pending_validation: false,
});

const state = {
  deleted: [] as string[],
  voided: [] as unknown[],
  cancelled: [] as unknown[],
};

async function mockTesting(page: Page) {
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, MODULE_CONFIG));
  const base = '/api/v1/training/skills-testing';
  await page.route(
    (url) => url.pathname.startsWith(base),
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.slice(base.length);
      if (path === '/templates') return json(route, [TRAUMA_ITEM, ...LIBRARY]);
      if (path === '/tests') {
        const rows = [practice, accepted, unfinished].filter((t) => !state.deleted.includes(t.id));
        return json(route, { items: rows.map(listRow), total: rows.length });
      }
      if (path === `/tests/${practice.id}` && request.method() === 'DELETE') {
        state.deleted.push(practice.id);
        return route.fulfill({ status: 204, body: '' });
      }
      if (path === `/tests/${accepted.id}/void`) {
        state.voided.push(request.postDataJSON());
        return json(route, { ...accepted, status: 'voided', voided_at: '2027-03-11T09:00:00Z' });
      }
      if (path === `/tests/${unfinished.id}/cancel`) {
        state.cancelled.push(request.postDataJSON());
        return json(route, { ...unfinished, status: 'cancelled' });
      }
      return json(route, []);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 15-skills-07-withdraw', async ({ page }) => {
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
  await page.goto(RECORDS_URL);

  const main = page.getByRole('main');
  const row = (who: string) => main.getByRole('group', { name: `${TRAUMA_ITEM.name}, ${who}` });
  await row('Jordan Small').waitFor();
  await settle(page);
  const dialog = page.getByRole('dialog');

  await recordShots(page, '15-skills-07-withdraw', async (shot) => {
    await shot('hook', async () => {
      await centre(page, row('John Smith'));
    });
    await shot('three', async () => {
      await expect(row('Kara Smithers').getByRole('button', { name: /^Void test/ })).toHaveCount(0);
      await expect(row('John Smith').getByRole('button', { name: /^Delete practice/ })).toHaveCount(0);
      await expect(row('Jordan Small').getByRole('button', { name: /^Void test/ })).toHaveCount(0);
      await page.waitForTimeout(1000);
    });
    await shot('delete', async () => {
      await tap(page, row('Kara Smithers').getByRole('button', { name: 'Delete practice attempt for Kara Smithers' }));
      await dialog.getByRole('button', { name: 'Delete' }).waitFor();
    });
    await shot('deleted', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Delete' }));
      await expect.poll(() => state.deleted).toEqual([practice.id]);
      await expect(row('Kara Smithers')).toHaveCount(0);
      await page.getByText('Practice attempt deleted').first().waitFor();
    });
    await shot('void', async () => {
      await tap(page, row('John Smith').getByRole('button', { name: 'Void test for John Smith' }));
      await dialog.getByText(/stays in the member's history/).waitFor();
    });
    await shot('keeps', async () => {
      await centre(page, dialog.getByText(/releases any training requirement/));
    });
    await shot('reason', async () => {
      await tap(page, dialog.getByLabel('Reason for voiding'));
      await page.keyboard.type(REASON, { delay: 25 });
    });
    await shot('voided', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Void result' }));
      await expect.poll(() => state.voided).toEqual([{ reason: REASON }]);
      await expect(dialog).toHaveCount(0);
      await settle(page);
    });
    await shot('erase', async () => {
      await centre(page, row('John Smith'));
    });
    await shot('cancel', async () => {
      await tap(page, row('Jordan Small').getByRole('button', { name: 'Cancel unfinished test for Jordan Small' }));
      await dialog.getByText(/Anything already scored is kept/).waitFor();
    });
    await shot('cancelled', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Cancel test' }));
      await expect.poll(() => state.cancelled).toEqual([{}]);
      await page.getByText('Test cancelled').first().waitFor();
    });
    await shot('outro', async () => {
      await page.waitForTimeout(800);
    });
  });
});
