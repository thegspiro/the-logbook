import { expect, test } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { mockHubFigures } from '../../lib/adminHub';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import {
  ATTEMPT_ID,
  MEMBER_NAME,
  MEMBER_PERMISSIONS,
  OPEN_ENDED_ID,
  RADIO_TEST_NAME,
  bench,
  serve,
} from '../../guides/16-training-07-knowledge-tests/knowledgeTests';

/**
 * Short 8BX — "Your Written Test Is Waiting on an Officer", on a phone.
 *
 * Jordan Reyes submitted Radio and Staging Procedures yesterday; its last
 * question is open-ended, so the attempt is pending review and the card reads
 * Awaiting officer review with no Start button. Off camera the phone becomes
 * the training officer's (Alex Tester, training.manage): Grading Queue ›
 * Review attempt, 3 of 4 points on the open answer, Finalize attempt, sent as
 * one review POST (asserted). Back on Jordan's phone the card shows the score
 * the backend's rule gives, 7 of 8 points or 87.5%, Passed against the 80%
 * mark, and the requirement credit.
 *
 * The API is the stand-in in guides/16-training-07-knowledge-tests/
 * knowledgeTests.ts. Every name is invented.
 */

const FEEDBACK = 'Good report. Also say if anyone is at the windows.';

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8bx-awaiting-review', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/') && r.method() !== 'GET')
        console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''), r.postData() ?? '');
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  const b = bench('pending');
  await prepare(page);
  await signIn(page, { permissions: MEMBER_PERMISSIONS });
  await mockHubFigures(page, 'training');
  await serve(page, b, TEST_USER.permissions);
  await page.goto('/training/knowledge-tests');

  const main = page.getByRole('main');
  const card = main.getByRole('listitem').filter({ hasText: RADIO_TEST_NAME });
  await expect(card).toContainText('Awaiting officer review');
  await settle(page);

  await recordShots(page, '8bx-awaiting-review', async (shot) => {
    await shot(
      'waiting',
      async () => {
        await expect(card).toContainText('Your result and credit are pending.');
        await expect(card.getByRole('button')).toHaveCount(0);
        await page.waitForTimeout(1000);
      },
      async () => {
        b.viewer = 'officer';
        await page.goto('/training/admin?page=evaluations&tab=knowledge-tests');
        const sections = main.getByRole('navigation', { name: 'Knowledge test sections' });
        await sections.getByRole('button', { name: 'Grading Queue' }).click();
        await expect(main.getByText(/^Pending review ·/)).toBeVisible();
        await settle(page);
      }
    );

    await shot(
      'grade',
      async () => {
        const row = main.getByRole('listitem').filter({ hasText: `${MEMBER_NAME} · ${RADIO_TEST_NAME}` });
        await centre(page, row);
        await tap(page, row.getByRole('button', { name: /^Review attempt for Jordan Reyes/ }));
        const review = page.getByRole('dialog', { name: `Review attempt: ${MEMBER_NAME}` });
        const enter = review.getByRole('button', { name: 'Enter grade' });
        await centre(page, enter);
        await tap(page, enter);
        const points = review.getByLabel('Points for question 3');
        await tap(page, points);
        await points.pressSequentially('3', { delay: 80 });
        await review.getByLabel('Officer feedback for question 3').fill(FEEDBACK);
        await tap(page, review.getByRole('button', { name: 'Finalize attempt' }));
        const ask = page.getByRole('alertdialog').or(page.getByRole('dialog', { name: 'Finalize attempt?' }));
        await tap(page, ask.getByRole('button', { name: 'Finalize', exact: true }));
        await expect(review.getByText('Attempt finalized.')).toBeVisible();
        expect(b.writes.filter((w) => w.path === `/knowledge-tests/attempts/${ATTEMPT_ID}/review`)).toEqual([
          {
            method: 'POST',
            path: `/knowledge-tests/attempts/${ATTEMPT_ID}/review`,
            body: { grades: { [OPEN_ENDED_ID]: { points_awarded: 3, feedback: FEEDBACK } }, finalize: true },
          },
        ]);
        await centre(page, review.getByText('Passed — 87.5%'));
      },
      async () => {
        b.viewer = 'member';
        await page.goto('/training/knowledge-tests');
        await expect(card).toContainText('Passed');
        await settle(page);
      }
    );

    await shot('result', async () => {
      await expect(card).toContainText('Last result: 87.5%');
      await expect(card).toContainText('Requirement credit recorded.');
      await expect(card.getByRole('button', { name: 'Take again' })).toBeVisible();
      await centre(page, card.getByText('Requirement credit recorded.'));
    });
  });
});
