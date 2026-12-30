import { expect, test, type Page } from '@playwright/test';
import { json, signIn } from './helpers';

/**
 * Keeping a member in an open knowledge test, in a real browser: only one has
 * a Back button, a reload, and full screen.
 */

const base = {
  id: 'a1',
  test_id: 'kt-1',
  user_id: 'e2e-user-id',
  user_name: 'Mary Collins',
  attempt_number: 1,
  reviewed_at: null,
  started_at: '2026-10-01T10:00:00Z',
  expires_at: null,
  score: null,
  passed: null,
  credited: false,
  credit_note: null,
  leave_limit: 3,
  test_name: 'Ground Ladders',
  instructions: null,
  passing_score: 80,
  points_earned: null,
  points_possible: null,
  answers: {},
  review: null,
  hidden_question_count: 0,
  pending_question_count: 0,
  evidence: [],
  seconds_remaining: null,
};
const QUESTION = {
  id: 'q1',
  prompt: 'What is the correct climbing angle?',
  question_type: 'short_text',
  options: [],
  points: 1,
  image_url: null,
  scenario: null,
  locked: false,
  locked_progression: false,
  config: { multiline: false, max_length: 500 },
};

/** The server's side of leaving: one absence at a time, the third submits. */
async function mockAttempt(page: Page) {
  const leaves: string[] = [];
  let away: string | null = null;
  const body = () => {
    const ended = leaves.length >= 3;
    return json({
      ...base,
      status: ended ? 'submitted' : 'in_progress',
      submitted_at: ended ? '2026-10-01T10:20:00Z' : null,
      ...(ended && { score: 0, passed: false, points_earned: 0, points_possible: 1 }),
      questions: ended ? [] : [QUESTION],
      leave_count: leaves.length,
      away_seconds: leaves.length * 5,
      ended_by_leaving: ended,
      open_leave_id: ended ? null : away,
    });
  };
  await page.route(/\/api\/v1\/training\/knowledge-tests\/(kt-1\/attempts|attempts\/a1)/, (route) => {
    const request = route.request();
    if (/\/(leave|return)$/.test(request.url())) {
      const { leave_id: id } = request.postDataJSON() as { leave_id: string };
      if (request.url().endsWith('/return')) away = away === id ? null : away;
      else if (!away && !leaves.includes(id)) {
        leaves.push(id);
        away = id;
      }
    }
    return route.fulfill(body());
  });
  return leaves;
}

/** Playwright never hides a page, so switching away is played by hand. */
const setVisible = (page: Page, state: 'hidden' | 'visible') =>
  page.evaluate((value) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);

const question = (page: Page) => page.getByRole('textbox', { name: 'Your answer' });
const comeBack = async (page: Page) => {
  await page.getByRole('button', { name: 'Return to the test' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(question(page)).toBeVisible();
};

/** The page covers the questions first and reports the leave after, so a count
 *  read as soon as the dialog shows can be one short. */
const expectLeaves = (leaves: string[], count: number) => expect.poll(() => leaves).toHaveLength(count);

/** Up to the "Start the test" button, with its box ticked. */
async function openStartDialog(page: Page) {
  await signIn(page, { permissions: ['training.view'] });
  const leaves = await mockAttempt(page);
  page.on('dialog', (dialog) => void dialog.accept());
  await page.goto('/training/knowledge-tests');
  await page
    .getByRole('button', { name: /^(Start|Take again)$/ })
    .first()
    .click();
  await expect(page.getByRole('button', { name: 'Start the test' })).toBeDisabled();
  await page.getByRole('checkbox', { name: /one sitting/ }).check();
  return leaves;
}

test('asks even when Back is pressed as the first question appears', async ({ page }) => {
  const leaves = await openStartDialog(page);
  // Pressed in the same task that draws the question, before anything React
  // leaves for after the paint.
  await page.evaluate(() => {
    new MutationObserver((_, observer) => {
      if (!document.querySelector('main input')) return;
      observer.disconnect();
      window.history.back();
    }).observe(document.body, { childList: true, subtree: true });
  });
  await page.getByRole('button', { name: 'Start the test' }).click();
  await page.getByRole('button', { name: 'Stay in the test' }).click();
  await expect(question(page)).toBeVisible();
  expect(leaves).toHaveLength(0);
});

test('counts a switch to another app made as the first question appears', async ({ page }) => {
  const leaves = await openStartDialog(page);
  await page.evaluate(() => {
    new MutationObserver((_, observer) => {
      if (!document.querySelector('main input')) return;
      observer.disconnect();
      for (const state of ['hidden', 'visible']) {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
        document.dispatchEvent(new Event('visibilitychange'));
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
  await page.getByRole('button', { name: 'Start the test' }).click();
  await expect(page.getByRole('dialog', { name: 'You left the test' })).toBeVisible();
  await expectLeaves(leaves, 1);
});

test.describe('an open knowledge test', () => {
  let leaves: string[];

  test.beforeEach(async ({ page }) => {
    leaves = await openStartDialog(page);
    await page.getByRole('button', { name: 'Start the test' }).click();
    await expect(question(page)).toBeVisible();
  });

  test('offers no way out, and refuses a paste', async ({ page }) => {
    await expect(page.getByRole('navigation')).toHaveCount(0);
    await expect(page.getByRole('contentinfo')).toHaveCount(0);
    await expect(page.locator('main a:visible')).toHaveCount(0);
    await page.keyboard.press('Control+k');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    const refused = await question(page).evaluate(
      (input) => !input.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true }))
    );
    expect(refused).toBe(true);
    expect(leaves).toHaveLength(0);
  });

  test('covers the questions after each leave and submits on the third', async ({ page }) => {
    for (const count of [1, 2]) {
      await setVisible(page, 'hidden');
      await setVisible(page, 'visible');
      await expect(page.getByRole('dialog', { name: 'You left the test' })).toBeVisible();
      await expect(page.getByText(QUESTION.prompt)).toBeHidden();
      await expectLeaves(leaves, count);
      await comeBack(page);
    }
    await setVisible(page, 'hidden');
    await setVisible(page, 'visible');
    await expect(page.getByText(/submitted because you left it 3 times/)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Back to knowledge tests' })).toBeVisible();
  });

  test('asks before the Back button leaves, and stays when told to', async ({ page }) => {
    await page.goBack();
    await page.getByRole('button', { name: 'Stay in the test' }).click();
    await expect(question(page)).toBeVisible();
    expect(leaves).toHaveLength(0);

    await page.goBack();
    await page.getByRole('button', { name: 'Leave the test' }).click();
    await expect(page).toHaveURL(/\/training\/knowledge-tests$/);
    await expectLeaves(leaves, 1);
  });

  test('counts a reload once', async ({ page }) => {
    await page.reload();
    await expect(page.getByRole('dialog', { name: 'You left the test' })).toBeVisible();
    await comeBack(page);
    await expectLeaves(leaves, 1);
  });

  test('keeps its heading below the clock of an installed app', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'safe-area insets can only be emulated in Chromium');
    // The app header normally clears it, and it is hidden here.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 59, right: 0, bottom: 34, left: 0 } });
    await expect
      .poll(async () => (await page.getByRole('heading', { level: 1 }).boundingBox())?.y ?? 0)
      .toBeGreaterThanOrEqual(59);
  });

  test('counts ending full screen', async ({ page, isMobile, browserName }) => {
    test.skip(isMobile || browserName !== 'chromium', 'phones do not run the test in full screen');
    await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);
    await page.evaluate(() => document.exitFullscreen());
    await expect(page.getByRole('dialog', { name: 'You left the test' })).toBeVisible();
    await expectLeaves(leaves, 1);
    await comeBack(page);
    // The questions come back without waiting for the browser's own switch.
    await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);
  });
});
