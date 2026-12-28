import { expect, type Page } from '@playwright/test';

import { centre, offCamera, settle, tap } from '../../lib/recorder';
import { PHONE } from '../../lib/recorded';
import { RECORDING } from '../../lib/replay';
import { EXAMINER, OFFICER, RECRUIT, step, testingGuide } from '../../lib/testing';

/**
 * Knowledge and Skills Tests, Episode 4 — "Run a Skills Test on Your Phone".
 *
 * Filmed on a phone screen throughout. An ordinary member examines the recruit
 * on the ladder raise, loses signal for the last section, and submits; the
 * training officer accepts the result on a phone too.
 */

/**
 * Answer each autosave with the marks it carried, as the server does. The
 * recording holds the marks as they stood at each save it saw, and the page
 * saves on its own timing: on a slower render a recorded answer without the
 * newest mark would take that mark off the screen.
 */
async function echoSaves(page: Page, saved: () => void): Promise<void> {
  if (RECORDING) return;
  let test: Record<string, unknown> = {};
  page.on('response', async (answer) => {
    const asked = answer.request();
    if (asked.method() === 'POST' && asked.url().endsWith('/skills-testing/tests'))
      test = (await answer.json()) as Record<string, unknown>;
  });
  await page.route(/\/skills-testing\/tests\/[^/]+$/, async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    const { expected_version: _, ...sent } = route.request().postDataJSON() as Record<string, unknown>;
    test = { ...test, ...sent, version: Number(test.version ?? 1) + 1 };
    saved();
    await route.fulfill({ json: test });
  });
}

testingGuide(
  '27-testing-04-skills-test-phone',
  'run a skills test on a phone',
  EXAMINER,
  '/training/skills-testing',
  async ({ page, shot, open, top, ring, beat, type, mark, later, runTo, program, signInAs, changed }) => {
    const press = (name: string | RegExp) => tap(page, page.getByRole('button', { name }).first());
    const next = page.getByRole('button', { name: 'Next', exact: true });

    await echoSaves(page, changed);
    await shot('hook', () => beat(3));
    await shot('open', async () => {
      await beat(5);
      await press(/24-Foot Ladder Raise/);
      await page.getByRole('heading', { name: /2\. Test Mode/ }).waitFor();
      await settle(page);
    });
    await shot('who', async () => {
      await press(/Official Evaluation/);
      await beat(2);
      await press('Remove Walt Brennan');
      await type(page.getByLabel('Search candidates by name'), 'Theo');
      const theo = page.getByRole('button', {
        name: 'Theo Marsh',
        exact: true,
      });
      await theo.waitFor();
      await tap(page, theo);
      await beat(0.5);
      await press('Begin Evaluation');
      await next.waitFor();
      await settle(page);
    });
    await shot('read', async () => {
      await ring(page.getByText('Read aloud to candidate').locator('..'));
      await beat(3.5);
      await ring(null);
      await mark('Checks overhead for wires', 'PASS');
      await beat(3);
      for (const part of ['Rungs', 'Halyard', 'Pawls']) await mark('Checks the ladder', part);
      await beat(0.5);
      await tap(page, next);
    });
    await shot(
      'raise',
      async () => {
        const go = page.getByRole('button', {
          name: 'Start timer for Ladder in place',
        });
        await centre(page, go);
        await beat(1.5);
        await tap(page, go);
        await beat(3);
      },
      // The viewer has seen the stopwatch start and need not wait for the ladder.
      () => runTo('Ladder in place', 52)
    );
    await shot('stop', async () => {
      await tap(page, page.getByRole('button', { name: 'Stop timer for Ladder in place' }));
      // The narration says the time, so a reading a second off must not reach the video.
      await expect(step(page, 'Ladder in place')).toContainText('0:52');
      await beat(3);
      await mark('Keeps control of the ladder', '4');
      await mark('Gives clear commands', '5');
      await mark('Locks the fly before lowering in', 'PASS');
    });
    await shot('note', async () => {
      const control = step(page, 'Keeps control of the ladder');
      await tap(page, control.getByRole('button', { name: 'Add a note' }));
      await type(page.getByLabel('Note for Keeps control of the ladder'), 'Drifted left at vertical. Caught it alone.');
      await beat(1);
    });
    await shot('signal', async () => {
      await offCamera(async () => {
        await page.context().setOffline(true);
        await page.evaluate(() => window.dispatchEvent(new Event('offline')));
        await page.getByText(/^No signal\./).waitFor();
        // Below the clock and section numbers, which stay at the top.
        await top(page.getByText(/^No signal\./), 240);
      });
      await beat(0.5);
      await ring(page.getByText(/^No signal\./));
      await beat(3);
      await ring(null);
      await tap(page, next);
      await mark('Sets the climbing angle', '5');
      await mark('Ladder is heeled or tied off', 'PASS');
      await offCamera(async () => {
        await page.context().setOffline(false);
        await page.evaluate(() => window.dispatchEvent(new Event('online')));
        await later(5);
        await settle(page);
      });
    });
    await shot(
      'finish',
      async () => {
        await press('Finish & Review');
        // Marks made without a signal may still be going in.
        await expect(page.getByRole('button', { name: 'Submit Test' })).toBeEnabled();
        await settle(page);
        await beat(1);
        await page.mouse.wheel(0, 500);
        await beat(3);
        await press('Submit Test');
        const sure = page.getByRole('dialog');
        await sure.waitFor();
        await beat(0.5);
        await tap(page, sure.getByRole('button', { name: 'Submit', exact: true }));
        await sure.waitFor({ state: 'hidden' });
        await settle(page);
      },
      async () => {
        const at = new URL(page.url()).pathname;
        await signInAs(OFFICER);
        await open(at);
      }
    );
    await shot(
      'accept',
      async () => {
        await beat(6);
        const accept = page.getByRole('button', { name: 'Accept result' });
        await centre(page, accept);
        await beat(2);
        await tap(page, accept);
        await settle(page);
      },
      async () => {
        await signInAs(RECRUIT);
        await program();
        await top(page.getByText('Phase 1: Ground Ladders'), 140);
      }
    );
    await shot('done', async () => {
      await ring(page.getByText('24-Foot Ladder Raise').first().locator('xpath=../..'));
    });
  },
  { screen: PHONE }
);
