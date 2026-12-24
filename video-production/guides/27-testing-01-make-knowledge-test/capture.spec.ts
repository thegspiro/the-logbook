import type { Locator } from '@playwright/test';

import { centre, choose, settle, tap } from '../../lib/recorder';
import { OFFICER, builderSelect, testingGuide } from '../../lib/testing';

/**
 * Knowledge and Skills Tests, Episode 1 — "Make a Knowledge Test".
 *
 * The training officer writes the ladder questions into a bank, builds the
 * test that draws from it, adds the one question a person grades, and
 * publishes. The questions nobody needs to watch being typed go in off camera.
 */

const LIBRARY = '/training/knowledge-test-library';

/** The rest of the bank: enough that two members can draw different tests. */
const MORE = [
  {
    question_type: 'numeric',
    prompt: 'Your ladder reaches 20 feet up the wall. How far from the wall do you set the butt?',
    config: { answer: 5, tolerance: 0.5, unit: 'ft' },
  },
  {
    question_type: 'true_false',
    prompt: 'You look for overhead wires before you raise any ladder.',
    options: [
      { text: 'True', correct: true },
      { text: 'False', correct: false },
    ],
  },
  {
    question_type: 'multiple_choice',
    prompt: 'Which two keep a ladder from slipping while somebody climbs?',
    options: [
      { text: 'A firefighter heeling it', correct: true },
      { text: 'Tying it off', correct: true },
      { text: 'Leaving the fly unlocked', correct: false },
    ],
  },
  {
    question_type: 'single_choice',
    prompt: 'Who gives the commands during a two-person raise?',
    options: [
      { text: 'The firefighter at the heel', correct: true },
      { text: 'Whoever is taller', correct: false },
    ],
  },
];

testingGuide(
  '27-testing-01-make-knowledge-test',
  'make a knowledge test',
  OFFICER,
  '/training/programs',
  async ({ page, shot, top, ring, beat, type, hub, behind }) => {
    const dialog = page.getByRole('dialog');
    const save = async (name: string) => {
      await tap(page, dialog.getByRole('button', { name, exact: true }));
      await dialog.waitFor({ state: 'hidden' });
      await settle(page);
    };
    const press = (name: string) => tap(page, page.getByRole('button', { name, exact: true }).first());
    const field = (name: string): Locator => dialog.getByLabel(name, { exact: true });
    const sections = page.getByRole('button', {
      name: 'Question Banks & Topics',
    });

    await shot(
      'hook',
      () => beat(3),
      async () => {
        await page.getByText('Recruit Firefighter Program').first().click();
        await page.getByText('Ladders Written Test').first().waitFor();
        await settle(page);
      }
    );
    await shot(
      'requirement',
      async () => {
        await beat(4);
        const line = page.getByText('Ladders Written Test').first();
        await centre(page, line);
        await ring(line.locator('xpath=..'));
      },
      () => hub('knowledge-tests', sections)
    );
    await shot('bank', async () => {
      await beat(4);
      await tap(page, sections);
      await settle(page);
      await beat(2);
      await press('New bank');
      await type(field('Name'), 'Ground Ladders');
      await type(field('Description (optional)'), 'Every ladder question we have.');
      await beat(0.5);
      await save('Save bank');
    });
    await shot('question', async () => {
      await beat(1);
      await press('Add question');
      await type(field('Question'), 'What climbing angle do you set a ground ladder to?');
      await type(field('Option 1'), 'About 75 degrees');
      await type(field('Option 2'), 'About 60 degrees');
      await tap(page, dialog.getByRole('button', { name: 'Add option' }));
      await type(field('Option 3'), 'About 45 degrees');
      await tap(page, field('Option 1 is correct'));
      await type(field('Explanation (optional)'), 'A quarter of the working height out from the wall.');
      await beat(1);
      await save('Save question');
    });
    await shot(
      'types',
      async () => {
        await press('Add question');
        await type(field('Question'), 'Put the steps of a ladder raise in order.');
        await choose(page, builderSelect(page, dialog, 'Type'), {
          label: 'Ordering',
        });
        await beat(1);
        const steps = [
          'Check overhead for wires',
          'Raise it to vertical',
          'Extend the fly and lock it',
          'Lower it into the building',
        ];
        for (const [n, text] of steps.entries()) {
          const box = field(`step ${n + 1}`);
          if ((await box.count()) === 0) await tap(page, dialog.getByRole('button', { name: 'Add step' }));
          await type(box, text);
        }
        await beat(1);
        await save('Save question');
      },
      async () => {
        await behind(async (call) => {
          const [bank] = await call<{ id: string }[]>('GET', `${LIBRARY}/banks`);
          for (const [n, question] of MORE.entries())
            await call('POST', `${LIBRARY}/banks/${bank?.id ?? ''}/questions`, {
              sort_order: n + 2,
              ...question,
            });
        });
        await hub('knowledge-tests', sections);
        await sections.click();
        await page.getByRole('button', { name: 'Open bank' }).click();
        await settle(page);
        await top(page.getByRole('heading', { name: 'Ground Ladders' }));
      }
    );
    await shot(
      'more',
      () => ring(page.getByRole('region', { name: 'Questions', exact: true })),
      async () => {
        await hub('knowledge-tests', sections);
      }
    );
    await shot('test', async () => {
      await beat(1);
      await press('New test');
      await type(field('Name'), 'Ladders Written Test');
      await type(field('Time limit in minutes (optional)'), '20');
      await choose(page, builderSelect(page, dialog, 'Scoring mode'), {
        label: 'Partial credit',
      });
      await tap(page, field('Show correct answers after grading'));
    });
    await shot('link', async () => {
      await tap(page, dialog.getByRole('checkbox', { name: /Ladders Written Test/ }));
      await beat(3);
      await tap(page, dialog.getByRole('checkbox', { name: 'Ground Ladders' }));
    });
    await shot('draw', async () => {
      const units = dialog.getByLabel('Units to draw', { exact: true });
      await tap(page, dialog.getByRole('button', { name: 'Add quota' }));
      await type(units.nth(0), '1');
      await choose(page, builderSelect(page, dialog, 'Quota question type').first(), { label: 'Open-ended text' });
      await tap(page, dialog.getByRole('button', { name: 'Add quota' }));
      await type(units.nth(1), '4');
      await choose(page, builderSelect(page, dialog, 'Quota bank').nth(1), {
        label: 'Ground Ladders',
      });
      await centre(page, units.nth(1));
    });
    await shot('retake', async () => {
      await type(field('Cooldown in hours (optional)'), '24');
      await ring(field('Cooldown in hours (optional)'));
      await beat(3);
      await save('Save');
    });
    await shot('written', async () => {
      const open = page.getByRole('button', {
        name: 'Add question',
        exact: true,
      });
      if ((await open.count()) === 0)
        await tap(page, page.getByRole('button', { name: 'Questions & results' }).first());
      await settle(page);
      await tap(page, open);
      await type(
        field('Question'),
        'You are laddering a second-floor window for a rescue. Where does the tip go, and why?'
      );
      await choose(page, builderSelect(page, dialog, 'Type'), {
        label: 'Open-ended text',
      });
      await type(
        field('Officer rubric (optional)'),
        '2 points: tip at or just below the sill. 2 points: the window stays clear.'
      );
      await type(field('Points (more than 0)'), '4');
      await beat(1);
      await save('Save question');
    });
    await shot('publish', async () => {
      const publish = page.getByRole('button', {
        name: 'Publish',
        exact: true,
      });
      await top(page.getByRole('button', { name: 'All tests' }));
      await ring(publish);
      await beat(2);
      await ring(null);
      await tap(page, publish);
      await settle(page);
      await ring(page.getByText(/^published · /));
    });
  }
);
