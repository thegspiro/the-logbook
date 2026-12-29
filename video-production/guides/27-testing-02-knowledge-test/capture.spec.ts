import type { Locator } from '@playwright/test';

import { centre, choose, settle, tap } from '../../lib/recorder';
import { OFFICER, RECRUIT, agreeToRules, builderSelect, pickAnswer, testingGuide } from '../../lib/testing';

/**
 * Knowledge and Skills Tests, Episode 2 — "A Knowledge Test, Start to Finish".
 *
 * The recruit takes the ladder test, the officer grades the one answer a
 * person has to, and the result reaches the recruit's program. Which questions
 * are drawn is up to the application, so the answers below cover the whole
 * bank and only the ones on the paper are used.
 */

const STEPS = [
  'Check overhead for wires',
  'Raise it to vertical',
  'Extend the fly and lock it',
  'Lower it into the building',
];

testingGuide(
  '27-testing-02-knowledge-test',
  'a knowledge test from start to finish',
  RECRUIT,
  '/training/knowledge-tests',
  async ({ page, shot, open, top, ring, beat, type, hub, program, signInAs }) => {
    const card = page.getByRole('listitem').filter({ hasText: 'Ladders Written Test' }).first();
    const question = (words: string): Locator => page.locator('fieldset').filter({ hasText: words });
    const typed = page.getByRole('textbox', { name: 'Your answer' });
    const queue = page.getByRole('button', { name: 'Grading Queue' });

    await shot('hook', () => beat(3));
    await shot('start', async () => {
      await beat(2);
      await ring(card);
      await beat(6.5);
      await tap(page, card.getByRole('button', { name: 'Start' }));
      const agreed = await agreeToRules(page);
      const made = page.waitForResponse((r) => /\/attempts$/.test(r.url()) && r.request().method() === 'POST');
      await tap(page, agreed);
      // The browser's date stands still while filming, so set it to just after the start.
      const { deadline_at } = (await (await made).json()) as {
        deadline_at?: string;
      };
      if (deadline_at) await page.clock.setFixedTime(new Date(new Date(deadline_at).getTime() - 1198_000));
      await typed.waitFor();
    });
    await shot('answers', async () => {
      await settle(page);
      // The result shot shows a question marked incorrect, so one on this paper is
      // missed on purpose. Four of the six are drawn, so one of these always is.
      const drawn = async (words: string) => (await question(words).count()) > 0;
      const missed = (await drawn('How far from the wall'))
        ? 'numeric'
        : (await drawn('What climbing angle'))
          ? 'angle'
          : 'commands';
      for (const [words, answer] of [
        [
          'What climbing angle',
          () => pickAnswer(page, question('What climbing angle'), missed === 'angle' ? '60' : '75'),
        ],
        ['How far from the wall', () => type(question('How far from the wall').getByRole('spinbutton'), '4')],
        ['overhead wires before', () => pickAnswer(page, question('overhead wires before'), 'True')],
        [
          'Which two keep',
          async () => {
            await pickAnswer(page, question('Which two keep'), 'heeling');
            await pickAnswer(page, question('Which two keep'), 'Tying');
          },
        ],
        [
          'Who gives the commands',
          () => pickAnswer(page, question('Who gives the commands'), missed === 'commands' ? 'taller' : 'at the heel'),
        ],
        [
          'Put the steps',
          async () => {
            const list = question('Put the steps');
            const now = () => list.getByRole('listitem').allInnerTexts();
            for (const [n, text] of STEPS.entries())
              for (let at = (await now()).findIndex((t) => t.includes(text)); at > n; at -= 1)
                await tap(page, list.getByRole('button', { name: `Move ${text} up` }));
            const keep = list.getByRole('button', { name: /order/i });
            if ((await keep.count()) > 0) await tap(page, keep.first());
          },
        ],
      ] as const) {
        if ((await question(words).count()) > 0) await answer();
      }
      const saved = page.getByText('Saved', { exact: true });
      await saved.waitFor();
      await ring(saved);
    });
    await shot('written', async () => {
      await centre(page, typed);
      await type(
        typed,
        'Just below the sill. That keeps the window clear, so they can come straight out onto the ladder.'
      );
      await beat(1);
    });
    await shot(
      'submit',
      async () => {
        await tap(page, page.getByRole('button', { name: 'Submit answers' }));
        const sure = page.getByRole('dialog');
        await sure.waitFor();
        await beat(0.8);
        await tap(page, sure.getByRole('button', { name: /submit/i }));
        await sure.waitFor({ state: 'hidden' });
        await settle(page);
      },
      async () => {
        await signInAs(OFFICER);
        await hub('knowledge-tests', queue);
      }
    );
    await shot('queue', async () => {
      await beat(3);
      await tap(page, queue);
      await settle(page);
      await beat(1.5);
      await tap(page, page.getByRole('button', { name: /^Review attempt for Theo Marsh/ }));
      await page.getByRole('dialog').waitFor();
    });
    await shot(
      'grade',
      async () => {
        const dialog = page.getByRole('dialog').first();
        const enter = dialog.getByRole('button', { name: 'Enter grade' });
        await enter.waitFor();
        await centre(page, enter);
        await ring(dialog.getByText('Grading rubric').locator('xpath=..'));
        await beat(3.5);
        await tap(page, enter);
        await type(dialog.getByLabel(/^Points for question/), '4');
        await type(dialog.getByLabel(/^Officer feedback/), 'Both parts. Well put.');
        await tap(page, dialog.getByRole('button', { name: /^Finalize/ }));
        const sure = page.getByRole('dialog').last();
        await tap(page, sure.getByRole('button', { name: 'Finalize', exact: true }));
        await settle(page);
      },
      async () => {
        await signInAs(RECRUIT);
        await open('/training/knowledge-tests');
        await card.getByRole('link', { name: 'View' }).click();
        await page.getByText(/^Passed — /).waitFor();
        await settle(page);
      }
    );
    await shot(
      'result',
      async () => {
        await ring(page.getByRole('status').filter({ hasText: /Passed — / }));
        await beat(3);
        const wrong = page.getByText('Incorrect', { exact: true }).locator('xpath=ancestor::li[1]');
        await top(wrong);
        await ring(wrong);
      },
      () => program()
    );
    await shot(
      'program',
      async () => {
        await beat(4);
        await ring(page.getByText('Ladders Written Test').first().locator('xpath=../..'));
      },
      async () => {
        await signInAs(OFFICER);
        await hub('knowledge-tests', queue);
        await queue.click();
        await settle(page);
      }
    );
    await shot(
      'retake',
      async () => {
        await beat(8);
        const filter = builderSelect(page, page.locator('main'), 'Filter by test');
        await choose(page, filter, { label: 'Ladders Written Test' });
        await settle(page);
        const unlock = page.getByRole('button', { name: /^Unlock retake for/ }).first();
        await centre(page, unlock);
        await ring(unlock);
      },
      async () => {
        await hub('knowledge-tests', queue);
        await page.getByRole('button', { name: 'Questions & results' }).first().click();
        await settle(page);
        await top(page.getByRole('button', { name: 'All tests' }));
      }
    );
    await shot('records', async () => {
      await beat(3);
      const results = page.getByRole('region', { name: 'Results' });
      await centre(page, results);
      await ring(results);
    });
  }
);
