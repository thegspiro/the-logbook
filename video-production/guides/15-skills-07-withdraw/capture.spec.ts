import { expect, test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { PERMISSIONS, TRAUMA_ITEM } from '../15-skills-01-sheet/skills';
import { REASON, RECORDS_URL, mockTesting, practice, state } from './rows';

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
