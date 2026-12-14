import { expect, test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, offCamera, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { mockTraining, state } from '../../guides/15-skills-09-member/results';

/**
 * Short 15A — "Your Skills Test Results Are on My Training Now".
 *
 * On a phone, an ordinary member opens Skills Tests on My Training (official
 * results and a practice attempt listed; asserted), taps their accepted
 * trauma result and reads how its score was calculated (asserted). With the
 * department sharing no results, the same section reads as empty, saying so
 * without claiming anything is held back (asserted). Every name is invented.
 */

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 15a-my-results', async ({ page }) => {
  test.setTimeout(600_000);
  await prepare(page);
  await signIn(page, { permissions: ['training.view'] });
  await mockTraining(page);

  const main = page.getByRole('main');
  const section = main.getByRole('button', { name: /^Skills Tests/ });
  const row = (examiner: string) => main.getByRole('button', { name: new RegExp(`Examiner: ${examiner}`) });
  const openPage = async () => {
    await page.goto('/training/my-training');
    await section.waitFor();
    await settle(page);
  };
  await openPage();

  await recordShots(page, '15a-my-results', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(600);
    });
    await shot('where', async () => {
      await centre(page, section);
      await tap(page, section);
      await row('Dana Smiley').waitFor();
      await expect(row('Kara Smithers')).toContainText('Practice');
      await centre(page, row('Jordan Small'));
    });
    await shot('open', async () => {
      await tap(page, row('Dana Smiley'));
      await page.waitForURL('**/my-skill-tests/t-official');
      const working = main.getByText('How this score was calculated');
      await working.waitFor();
      await settle(page);
      await centre(page, working);
      await page.waitForTimeout(2500);
      // Reloaded here rather than in the next shot, so the frame held while
      // the screencast is paused sits under this shot's caption.
      state.withheld = true;
      await offCamera(async () => {
        await openPage();
        await tap(page, section);
      });
    });
    await shot('empty', async () => {
      const empty = main.getByText(/No skills-test results to show/);
      await expect(empty).toContainText("Results your department doesn't share won't appear here");
      await centre(page, empty);
    });
  });
});
