import { expect, test, type Locator, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { menuEntry } from '../../lib/sideMenu';
import {
  ANSWERS,
  ATTEMPT_ID,
  MEMBER_PERMISSIONS,
  OPEN_ENDED_ID,
  PAPER,
  RADIO_TEST_ID,
  RADIO_TEST_NAME,
  REQUIREMENTS,
  bench,
  serve,
} from '../16-training-07-knowledge-tests/knowledgeTests';

/**
 * Member Guide, Chapter 4 insert — online knowledge tests, as Jordan Reyes,
 * an ordinary member (no training.manage), on a landscape tablet.
 *
 * Training › Knowledge Tests lists the published tests. Start shows the rules;
 * agreeing to them opens a new attempt (`POST …/attempts`). Switching away
 * records a leave (`POST …/leave`, asserted) and covers the questions until
 * Return to the test ends it (`POST …/return`).
 * Ordinary answers save on their own (`PUT …/answers`, asserted); in the
 * locked scenario each answer is sent only by Lock answer and continue, which
 * reveals the next question. The last question is open-ended, so Submit
 * answers leaves the attempt awaiting an officer: the card loses its Start
 * button. Two other cards show the retake states the backend's
 * `retake_status` reports: a cooldown with its next-eligible time, and an
 * officer unlock.
 *
 * The API is the stand-in in 16-training-07-knowledge-tests/knowledgeTests.ts.
 * Every name is invented.
 */

const SCREEN = { width: 1180, height: 820 };
const [Q1, Q2, Q3] = PAPER;

const setVisible = (page: Page, state: 'hidden' | 'visible') =>
  page.evaluate((value) => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => value,
    });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 6-member-10-knowledge-tests', async ({ page }) => {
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
  if (!Q1 || !Q2 || !Q3) throw new Error('paper missing');
  const b = bench('fresh');
  await prepare(page);
  await signIn(page, { permissions: MEMBER_PERMISSIONS });
  await serve(page, b, MEMBER_PERMISSIONS);
  await page.goto('/events');

  const main = page.getByRole('main');
  const nav = page.getByRole('navigation', { name: 'Side navigation' });
  const training = menuEntry(nav, { name: 'Training', exact: true });
  await training.waitFor({ timeout: 15_000 });
  await settle(page);

  const card = (name: string): Locator => main.getByRole('listitem').filter({ hasText: name });
  const radio = card(RADIO_TEST_NAME);
  const starts = () =>
    b.writes.filter((w) => w.method === 'POST' && w.path === `/knowledge-tests/${RADIO_TEST_ID}/attempts`);

  await recordShots(page, '6-member-10-knowledge-tests', async (shot) => {
    await shot('list', async () => {
      await tap(page, training);
      const item = menuEntry(nav, { name: 'Knowledge Tests', exact: true });
      await centre(page, item);
      await tap(page, item);
      await expect(main.getByRole('heading', { name: 'Knowledge Tests', exact: true })).toBeVisible();
      await expect(radio).toContainText('3 questions · pass at 80%');
      await expect(radio).toContainText(
        `Counts toward: ${REQUIREMENTS[0]?.name ?? ''}, ${REQUIREMENTS[1]?.name ?? ''}`
      );
      await settle(page);
      await centre(page, radio);
    });

    await shot('start', async () => {
      await tap(page, radio.getByRole('button', { name: 'Start' }));
      const rules = page.getByRole('dialog', {
        name: `Before you start: ${RADIO_TEST_NAME}`,
      });
      await expect(rules.getByRole('button', { name: 'Start the test' })).toBeDisabled();
      await page.waitForTimeout(2500);
      await tap(page, rules.getByRole('checkbox', { name: /one sitting/ }));
      await tap(page, rules.getByRole('button', { name: 'Start the test' }));
      await expect(page).toHaveURL(new RegExp(`/training/knowledge-tests/attempts/${ATTEMPT_ID}$`));
      await expect(main.getByText('1 more scenario question unlocks as you progress.')).toBeVisible();
      await settle(page);
      await tap(page, main.getByLabel(Q1.options[0]?.text ?? ''));
      await expect(main.getByText('Saved', { exact: true })).toBeVisible();
      expect(b.saves.at(-1)).toEqual({ [Q1.id]: ANSWERS[Q1.id] });
    });

    await shot('stay', async () => {
      // Playwright never hides a page, so switching to another app is played by hand.
      await setVisible(page, 'hidden');
      await setVisible(page, 'visible');
      const left = page.getByRole('dialog', { name: 'You left the test' });
      await expect(left).toBeVisible();
      await expect(left).toContainText('You have left this test once.');
      expect(b.leaves).toHaveLength(1);
      await page.waitForTimeout(6000);
      await tap(page, left.getByRole('button', { name: 'Return to the test' }));
      await expect(left).toHaveCount(0);
      await expect(main.getByLabel(Q1.options[0]?.text ?? '')).toBeChecked();
      expect(starts()).toHaveLength(1);
      await settle(page);
    });

    await shot('lock', async () => {
      const scenario = main.getByRole('heading', { name: Q2.scenario?.title ?? '' });
      await centre(page, scenario);
      await page.waitForTimeout(800);
      await tap(page, main.getByLabel(Q2.options[0]?.text ?? ''));
      await expect(main.getByText('Confirm locked answers to save them')).toBeVisible();
      await tap(page, main.getByRole('button', { name: 'Lock answer and continue' }));
      await expect(main.getByText('Answer locked')).toBeVisible();
      expect(b.saves.at(-1)).toEqual({ [Q1.id]: ANSWERS[Q1.id], [Q2.id]: ANSWERS[Q2.id] });
      const next = main.getByRole('textbox', { name: 'Your answer' });
      await expect(next).toBeVisible();
      await centre(page, next);
    });

    await shot('submit', async () => {
      const answer = main.getByRole('textbox', { name: 'Your answer' });
      await tap(page, answer);
      await answer.pressSequentially(String(ANSWERS[OPEN_ENDED_ID]), { delay: 14 });
      await tap(page, main.getByRole('button', { name: 'Lock answer and continue' }));
      await expect(main.getByText('Answer locked')).toHaveCount(2);
      // A locked answer is not sent again; the server keeps the one it holds.
      expect(b.saves.at(-1)).toEqual({ [Q1.id]: ANSWERS[Q1.id], [Q3.id]: ANSWERS[Q3.id] });
      expect(b.attempt.answers).toEqual(ANSWERS);
      await tap(page, main.getByRole('button', { name: 'Submit answers' }));
      const confirm = page.getByRole('alertdialog').or(page.getByRole('dialog', { name: 'Submit your answers?' }));
      await expect(confirm.getByText('You cannot change your answers after submitting.')).toBeVisible();
      await page.waitForTimeout(800);
      await tap(page, confirm.getByRole('button', { name: 'Submit', exact: true }));
      await expect(main.getByText('Awaiting officer review')).toBeVisible();
      expect(
        b.writes.some((w) => w.method === 'POST' && w.path === `/knowledge-tests/attempts/${ATTEMPT_ID}/submit`)
      ).toBe(true);
      expect(b.attempt.status).toBe('pending_review');
      await settle(page);
    });

    await shot('waiting', async () => {
      await tap(page, main.getByRole('link', { name: 'Back to knowledge tests' }));
      await expect(radio).toContainText('Awaiting officer review');
      await expect(radio).toContainText('Your result and credit are pending.');
      await expect(radio.getByRole('button')).toHaveCount(0);
      await settle(page);
      await centre(page, radio);
    });

    await shot('retake', async () => {
      const pump = card('Pump Operations');
      await expect(pump).toContainText('Retake cooldown');
      await expect(pump).toContainText('Next eligible:');
      const hazmat = card('Hazmat Awareness Refresher');
      await expect(hazmat).toContainText('Officer unlock needed');
      await expect(hazmat).toContainText('An officer must unlock a retake');
      await centre(page, pump);
      await page.waitForTimeout(2500);
      await centre(page, hazmat);
    });
  });
});
