import { expect, type Locator } from '@playwright/test';

import { centre, choose, settle, tap } from '../../lib/recorder';
import { OFFICER, RECRUIT, agreeToRules, echoSaves, pickAnswer, step, testingGuide } from '../../lib/testing';

/**
 * Knowledge and Skills Tests, Episode 5 — "Test Day".
 *
 * One recruit, two tests in one morning: a written test the application grades
 * on the spot, then a hands-on one an officer runs, and the phase of the
 * program that both of them close.
 */

testingGuide(
  '27-testing-05-test-day',
  'test day',
  RECRUIT,
  '/training/my-training',
  async ({ page, shot, open, top, ring, beat, type, mark, runTo, program, signInAs, changed }) => {
    const press = (name: string | RegExp) => tap(page, page.getByRole('button', { name }).first());
    const question = (words: string): Locator => page.locator('fieldset').filter({ hasText: words });
    const phaseTwo = async () => {
      await program();
      await top(page.getByText('Phase 2: Breathing Apparatus'), 150);
    };
    const row = (name: string) => page.getByText(name, { exact: true }).first().locator('xpath=../..');

    await echoSaves(page, changed);
    await shot('hook', () => beat(3), phaseTwo);
    await shot(
      'phase',
      async () => {
        await beat(3);
        await ring(page.getByText('Phase 2: Breathing Apparatus').locator('xpath=../..'));
      },
      () => open('/training/knowledge-tests')
    );
    await shot('written', async () => {
      const card = page.getByRole('listitem').filter({ hasText: 'SCBA Written Test' }).first();
      await ring(card);
      await beat(1);
      await tap(page, card.getByRole('button', { name: 'Start' }));
      await tap(page, await agreeToRules(page));
      await question('low-air alarm').waitFor();
      await settle(page);
    });
    await shot('answers', async () => {
      await pickAnswer(page, question('low-air alarm'), 'Tell your partner');
      await pickAnswer(page, question('check the cylinder gauge'), 'True');
      for (const [part, does] of [
        ['Regulator', 'Feeds air to the mask'],
        ['PASS device', 'Sounds if you stop moving'],
        ['Shoulder gauge', 'Shows how much air is left'],
      ] as const)
        await choose(page, question('Match each part').locator('label').filter({ hasText: part }).locator('select'), {
          label: does,
        });
      await pickAnswer(page, question('mask is sealed'), 'Cover the opening');
    });
    await shot(
      'instant',
      async () => {
        await press('Submit answers');
        const sure = page.getByRole('dialog');
        await sure.waitFor();
        await beat(1);
        await tap(page, sure.getByRole('button', { name: /submit/i }));
        await sure.waitFor({ state: 'hidden' });
        const passed = page.getByText(/^Passed — /);
        await passed.waitFor();
        await settle(page);
        await top(passed, 160);
        await ring(passed);
      },
      async () => {
        await signInAs(OFFICER);
        await open('/training/skills-testing/test/new');
      }
    );
    await shot('setup', async () => {
      await beat(1.5);
      await press(/SCBA Donning/);
      const search = page.getByLabel('Search candidates by name');
      await type(search, 'Theo');
      const theo = page.getByRole('button', {
        name: 'Theo Marsh',
        exact: true,
      });
      await theo.waitFor();
      await tap(page, theo);
      await ring(search);
      await beat(4);
      await press('Begin Evaluation');
      await page.getByRole('button', { name: 'Next', exact: true }).waitFor();
      await settle(page);
    });
    await shot('checks', async () => {
      await beat(1);
      await mark('Checks the cylinder gauge', 'PASS');
      await mark('Straps and mask ready', '5');
      await beat(0.5);
      await press('Next');
    });
    await shot(
      'don',
      async () => {
        await tap(page, page.getByRole('button', { name: 'Start timer for On air' }));
        await beat(3);
      },
      () => runTo('On air', 44)
    );
    await shot('air', async () => {
      await tap(page, page.getByRole('button', { name: 'Stop timer for On air' }));
      // The narration says the time, so a reading a second off must not reach the video.
      await expect(step(page, 'On air')).toContainText('0:44');
      await beat(1.5);
      await mark('Mask sealed, no skin showing', 'PASS');
      await mark('Pack on and straps tight', '4');
      await centre(page, step(page, 'On air'));
    });
    await shot(
      'submit',
      async () => {
        await press('Finish & Review');
        await page.getByRole('button', { name: 'Submit Test' }).waitFor();
        await settle(page);
        await beat(1);
        await press('Submit Test');
        const sure = page.getByRole('dialog');
        await sure.waitFor();
        await beat(0.5);
        await tap(page, sure.getByRole('button', { name: 'Submit', exact: true }));
        await sure.waitFor({ state: 'hidden' });
        await settle(page);
      },
      async () => {
        await signInAs(RECRUIT);
        await phaseTwo();
      }
    );
    await shot(
      'done',
      async () => {
        await beat(2);
        await ring(row('SCBA Written Test'));
        await beat(1.5);
        await ring(row('SCBA Donning'));
        await beat(3);
        const here = page.getByText('You are here');
        await centre(page, here);
        await ring(here.locator('xpath=../..'));
      },
      async () => {
        await signInAs(OFFICER);
        await open('/training/programs');
        await page.getByText('Recruit Firefighter Program').first().click();
        await page
          .getByRole('button', { name: 'Enrollments' })
          .or(page.getByRole('tab', { name: 'Enrollments' }))
          .first()
          .click();
        await page.getByText('Theo Marsh').first().waitFor();
        await settle(page);
      }
    );
    await shot('everyone', async () => {
      await beat(2);
      const theo = page.getByText('Theo Marsh').first();
      await centre(page, theo);
      await ring(theo.locator('xpath=../..'));
    });
  }
);
