import { expect, test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, offCamera, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { VOID_REASON, mockTraining, state } from './results';

/**
 * Skills Testing, Chapter 7 — "What the Member Sees", on a landscape tablet.
 *
 * Alex Tester, an ordinary member, opens Skills Tests on My Training: an
 * accepted result, a practice attempt, a voided result and one awaiting
 * validation (its row shows no outcome; asserted). The accepted result's
 * breakdown flags Scene Size-Up as contributing no points, which is how a
 * failed step sits beside 100% (asserted). The voided one shows its reason
 * (asserted). With the department withholding results, the list is empty and
 * says so without claiming anything is held back. Every name is invented.
 */

const SCREEN = { width: 1180, height: 820 };

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 15-skills-09-member', async ({ page }) => {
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
  await mockTraining(page);

  const main = page.getByRole('main');
  const section = main.getByRole('button', { name: /^Skills Tests/ });
  const row = (examiner: string) => main.getByRole('button', { name: new RegExp(`Examiner: ${examiner}`) });
  const openList = async () => {
    await page.goto('/training/my-training');
    await section.waitFor();
    await tap(page, section);
    await settle(page);
  };
  await openList();

  await recordShots(page, '15-skills-09-member', async (shot) => {
    await shot('other', async () => {
      await row('Dana Smiley').waitFor();
      await centre(page, section);
    });
    await shot('list', async () => {
      await expect(row('Kara Smithers')).toContainText('Practice');
      await expect(row('Sam Ortiz')).toContainText('Withdrawn');
      await page.waitForTimeout(800);
    });
    await shot('open', async () => {
      await tap(page, row('Dana Smiley'));
      await page.waitForURL('**/my-skill-tests/t-official');
      await main.getByText('How this score was calculated').waitFor();
      await settle(page);
    });
    await shot('working', async () => {
      await centre(page, main.getByText('How this score was calculated'));
    });
    await shot('flag', async () => {
      const flag = main.getByText(/holds no steps carrying points/);
      await expect(flag).toContainText('Scene Size-Up');
      await centre(page, flag);
    });
    await shot('why', async () => {
      await centre(page, main.getByText('1 passed · 1 failed'));
    });
    await shot('optin', async () => {
      await page.waitForTimeout(800);
    });
    await shot('small', async () => {
      await page.waitForTimeout(800);
    });
    await shot('voided', async () => {
      await offCamera(openList);
      await tap(page, row('Sam Ortiz'));
      await page.waitForURL('**/my-skill-tests/t-voided');
      await main.getByText(`Reason: ${VOID_REASON}`).waitFor();
      await settle(page);
    });
    await shot('pending', async () => {
      await offCamera(openList);
      const pending = row('Jordan Small');
      await expect(pending).toContainText('Awaiting validation');
      await expect(pending).toContainText('Under review');
      await expect(pending).not.toContainText(/Passed|Failed|%/);
      await centre(page, pending);
    });
    await shot('honest', async () => {
      await page.waitForTimeout(800);
    });
    await shot('withheld', async () => {
      state.withheld = true;
      await offCamera(openList);
      await centre(page, main.getByText(/No skills-test results to show/));
    });
    await shot('silence', async () => {
      await page.waitForTimeout(800);
    });
    await shot('outro', async () => {
      await page.waitForTimeout(600);
    });
  });
});
