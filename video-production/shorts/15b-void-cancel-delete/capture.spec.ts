import { expect, test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { PERMISSIONS, TRAUMA_ITEM } from '../../guides/15-skills-01-sheet/skills';
import { REASON, RECORDS_URL, mockTesting, practice, state } from '../../guides/15-skills-07-withdraw/rows';

/**
 * Short 15B — "Void, Cancel, Delete — Which One?".
 *
 * On a phone, in Test Records, a training officer deletes a practice attempt
 * (DELETE asserted), voids an accepted result with a typed reason (POST
 * asserted) and cancels an unfinished test with no reason (POST asserted, no
 * reason sent). Every name is invented.
 */

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 15b-void-cancel-delete', async ({ page }) => {
  test.setTimeout(600_000);
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mockTesting(page);
  await page.goto(RECORDS_URL);

  const main = page.getByRole('main');
  const row = (who: string) => main.getByRole('group', { name: `${TRAUMA_ITEM.name}, ${who}` });
  await row('Jordan Small').waitFor();
  await settle(page);
  const dialog = page.getByRole('dialog');

  await recordShots(page, '15b-void-cancel-delete', async (shot) => {
    await shot('hook', async () => {
      await centre(page, row('Kara Smithers'));
    });
    await shot('delete', async () => {
      await tap(page, row('Kara Smithers').getByRole('button', { name: 'Delete practice attempt for Kara Smithers' }));
      await tap(page, dialog.getByRole('button', { name: 'Delete' }));
      await expect.poll(() => state.deleted).toEqual([practice.id]);
      await expect(row('Kara Smithers')).toHaveCount(0);
    });
    await shot('void', async () => {
      await centre(page, row('John Smith'));
      await tap(page, row('John Smith').getByRole('button', { name: 'Void test for John Smith' }));
      await tap(page, dialog.getByLabel('Reason for voiding'));
      await page.keyboard.type(REASON, { delay: 20 });
      await tap(page, dialog.getByRole('button', { name: 'Void result' }));
      await expect.poll(() => state.voided).toEqual([{ reason: REASON }]);
      await expect(dialog).toHaveCount(0);
    });
    await shot('cancel', async () => {
      await centre(page, row('Jordan Small'));
      await tap(page, row('Jordan Small').getByRole('button', { name: 'Cancel unfinished test for Jordan Small' }));
      await tap(page, dialog.getByRole('button', { name: 'Cancel test' }));
      await expect.poll(() => state.cancelled).toEqual([{}]);
    });
    await shot('erase', async () => {
      await centre(page, row('John Smith'));
    });
  });
});
