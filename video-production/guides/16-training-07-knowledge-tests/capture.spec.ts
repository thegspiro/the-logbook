import { expect, test } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { mockHubFigures } from '../../lib/adminHub';
import { SCALE, ZONE, centre, choose, prepare, recordShots, settle, tap } from '../../lib/recorder';
import {
  ATTEMPT_ID,
  BANK,
  MEMBER_NAME,
  NEW_TEST_ID,
  OPEN_ENDED_ID,
  RADIO_TEST_NAME,
  REQUIREMENTS,
  bench,
  serve,
} from './knowledgeTests';

/**
 * Training Officer Part 2, Chapter 2 insert — online knowledge tests, as a
 * training officer (training.manage) on a landscape tablet: Training
 * Administration › Evaluations › Knowledge Tests.
 *
 * New test writes one POST with everything the form holds (asserted): there
 * is no separate settings step when creating, and the same form opens later
 * from Settings. The passing score is left blank, so the test shows the first
 * linked requirement's mark. The test then gets a locked scenario and an
 * open-ended question in it (both POSTs asserted), and Publish sends
 * `{status: "published"}`. The Grading Queue holds Jordan Reyes's attempt at
 * another test; the grade and Finalize go in one review POST (asserted), and
 * the score shown is the one the backend's rule gives: 7 of 8 points, 87.5%.
 *
 * The API is the stand-in in knowledgeTests.ts. Every name is invented.
 */

const SCREEN = { width: 1180, height: 820 };
const [RADIO_REQ, DRIVER_REQ] = REQUIREMENTS;
const TEST_NAME = 'Driver Operator Radio Test';

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 16-training-07-knowledge-tests', async ({ page }) => {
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
  if (!RADIO_REQ || !DRIVER_REQ) throw new Error('requirements missing');
  const b = bench('pending');
  b.viewer = 'officer';
  await prepare(page);
  await signIn(page, { permissions: TEST_USER.permissions });
  await mockHubFigures(page, 'training');
  await serve(page, b, TEST_USER.permissions);
  await page.goto('/training/admin?page=evaluations&tab=knowledge-tests');

  const main = page.getByRole('main');
  const sections = main.getByRole('navigation', { name: 'Knowledge test sections' });
  await expect(sections.getByRole('button', { name: 'Tests', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(sections.getByRole('button', { name: 'Question Banks & Topics' })).toBeVisible();
  await expect(sections.getByRole('button', { name: 'Grading Queue' })).toBeVisible();
  await expect(main.getByRole('heading', { name: RADIO_TEST_NAME })).toBeVisible();
  await settle(page);

  const writes = (method: string, path: string) => b.writes.filter((w) => w.method === method && w.path === path);

  await recordShots(page, '16-training-07-knowledge-tests', async (shot) => {
    const dialog = page.getByRole('dialog', { name: 'New knowledge test' });

    await shot('new', async () => {
      await page.waitForTimeout(800);
      await tap(page, main.getByRole('button', { name: 'New test' }).first());
      await expect(dialog).toBeVisible();
      const name = dialog.getByLabel('Name', { exact: true });
      await tap(page, name);
      await name.pressSequentially(TEST_NAME, { delay: 30 });
      const scoring = dialog.getByLabel('Scoring mode');
      await centre(page, scoring);
      await choose(page, scoring, 'partial');
      await expect(dialog.getByLabel('Passing score % (optional)')).toHaveValue('');
    });

    await shot('counts', async () => {
      const legend = dialog.getByText('Counts toward requirements', { exact: true });
      await centre(page, legend);
      await expect(dialog.getByText('Link up to 25 knowledge-test requirements', { exact: false })).toBeVisible();
      await tap(page, dialog.getByLabel(`${RADIO_REQ.name} (pass at 80%)`));
      await tap(page, dialog.getByLabel(`${DRIVER_REQ.name} (pass at 70%)`));
      await expect(dialog.getByText(`Link order: ${RADIO_REQ.name}, ${DRIVER_REQ.name}`)).toBeVisible();
    });

    await shot('banks', async () => {
      const bank = dialog.getByLabel(BANK.name, { exact: true });
      await centre(page, bank);
      await tap(page, bank);
      await tap(page, dialog.getByRole('button', { name: 'Add quota' }));
      const units = dialog.getByLabel('Units to draw');
      await units.first().fill('5');
      await choose(page, dialog.getByLabel('Quota bank').first(), BANK.id);
      await tap(page, dialog.getByRole('button', { name: 'Add quota' }));
      await choose(page, dialog.getByLabel('Quota question type').nth(1), 'open_ended');
      await centre(page, dialog.getByText('Quota 2', { exact: true }));
    });

    await shot('retakes', async () => {
      const cooldown = dialog.getByLabel('Cooldown in hours (optional)');
      await centre(page, cooldown);
      await expect(dialog.getByLabel('Draw a fresh paper on each retake')).toBeChecked();
      await tap(page, cooldown);
      await cooldown.pressSequentially('24', { delay: 60 });
      await page.waitForTimeout(300);
      await tap(page, dialog.getByRole('button', { name: 'Save', exact: true }));
      await expect(dialog).toBeHidden();
      await expect(main.getByRole('heading', { name: TEST_NAME })).toBeVisible();
      const [create] = writes('POST', '/knowledge-tests');
      expect(create?.body).toMatchObject({
        name: TEST_NAME,
        scoring_mode: 'partial',
        requirement_ids: [RADIO_REQ.id, DRIVER_REQ.id],
        bank_ids: [BANK.id],
        draw_rules: [
          { count: 5, bank_id: BANK.id },
          { count: 1, question_type: 'open_ended' },
        ],
        retake_fresh_draw: true,
        retake_cooldown_hours: 24,
        retake_requires_unlock: false,
      });
      expect(create?.body).not.toHaveProperty('passing_score');
      await expect(
        main.getByText('Draft · 12 questions to draw from (a scenario counts as one) · pass at 80%')
      ).toBeVisible();
      await settle(page);
    });

    await shot('scenario', async () => {
      await tap(page, main.getByRole('button', { name: 'Add scenario' }));
      const editor = page.getByRole('dialog', { name: 'Add scenario' });
      const title = editor.getByLabel('Title');
      await tap(page, title);
      await title.pressSequentially('Dispatch: Engine 2 to a house fire', { delay: 25 });
      await editor
        .getByLabel('Story or background (optional)')
        .fill('Engine 2 is second due to a reported kitchen fire. Engine 1 is on scene and has command.');
      const locked = editor.getByLabel('Locked progression: reveal one question at a time and lock submitted answers');
      await tap(page, locked);
      await expect(locked).toBeChecked();
      await page.waitForTimeout(500);
      await tap(page, editor.getByRole('button', { name: 'Save scenario' }));
      await expect(editor).toBeHidden();
      expect(writes('POST', `/knowledge-tests/${NEW_TEST_ID}/scenarios`)[0]?.body).toMatchObject({
        title: 'Dispatch: Engine 2 to a house fire',
        locked_progression: true,
        active: true,
      });
      const row = main.getByRole('region', { name: 'Scenarios' }).getByRole('listitem');
      await expect(row).toContainText('Locked progression');
      await centre(page, row);
    });

    await shot('question', async () => {
      await tap(page, main.getByRole('button', { name: 'Add question' }));
      const editor = page.getByRole('dialog', { name: 'Add question' });
      const type = editor.getByRole('combobox', { name: 'Type', exact: true });
      await expect(type.getByRole('option')).toHaveCount(19);
      const prompt = editor.getByLabel('Question', { exact: true });
      await tap(page, prompt);
      await prompt.pressSequentially('Command sends you to the rear. What do you report when you get there?', {
        delay: 10,
      });
      await choose(page, type, 'matching');
      await expect(editor.getByText('Prompts and correct matches')).toBeVisible();
      await page.waitForTimeout(400);
      await choose(page, type, 'open_ended');
      await editor
        .getByLabel('Officer rubric (optional)')
        .fill('Full marks: names the side, what is showing, and an action or a need.');
      await editor.getByLabel('Points (more than 0)').fill('4');
      const scenario = editor.getByRole('combobox', { name: 'Scenario', exact: true });
      await centre(page, scenario);
      await choose(page, scenario, b.draft?.scenarios[0]?.id ?? '');
      await tap(page, editor.getByRole('button', { name: 'Save question' }));
      await expect(editor).toBeHidden();
      expect(writes('POST', `/knowledge-tests/${NEW_TEST_ID}/questions`)[0]?.body).toMatchObject({
        question_type: 'open_ended',
        points: 4,
        scenario_id: b.draft?.scenarios[0]?.id,
        config: { rubric: 'Full marks: names the side, what is showing, and an action or a need.' },
      });
      const question = main.getByRole('region', { name: 'Questions' }).getByRole('listitem');
      await expect(question).toContainText('Open-ended text · 4 pts');
      await centre(page, question);
    });

    await shot('publish', async () => {
      const publish = main.getByRole('button', { name: 'Publish', exact: true });
      await centre(page, publish);
      await tap(page, publish);
      await expect(main.getByRole('button', { name: 'Unpublish' })).toBeVisible();
      expect(writes('PATCH', `/knowledge-tests/${NEW_TEST_ID}`)[0]?.body).toEqual({ status: 'published' });
      await expect(
        main.getByText('Published · 13 questions to draw from (a scenario counts as one) · pass at 80%')
      ).toBeVisible();
    });

    await shot('queue', async () => {
      await centre(page, sections);
      await tap(page, sections.getByRole('button', { name: 'Grading Queue' }));
      const row = main.getByRole('listitem').filter({ hasText: `${MEMBER_NAME} · ${RADIO_TEST_NAME}` });
      await expect(row).toContainText('Pending review');
      await expect(row).toContainText('1 awaiting review');
      await tap(page, row.getByRole('button', { name: /^Review attempt for Jordan Reyes/ }));
      const review = page.getByRole('dialog', { name: `Review attempt: ${MEMBER_NAME}` });
      await expect(review.getByText('Pending review', { exact: true })).toBeVisible();
      const rubric = review.getByText('Grading rubric');
      await centre(page, rubric);
      await tap(page, review.getByRole('button', { name: 'Enter grade' }));
      const points = review.getByLabel('Points for question 3');
      await tap(page, points);
      await points.pressSequentially('3', { delay: 80 });
      const feedback = review.getByLabel('Officer feedback for question 3');
      await feedback.fill('Good report. Also say if anyone is at the windows.');
    });

    await shot('finalize', async () => {
      const review = page.getByRole('dialog', { name: `Review attempt: ${MEMBER_NAME}` });
      await tap(page, review.getByRole('button', { name: 'Finalize attempt' }));
      const ask = page.getByRole('alertdialog').or(page.getByRole('dialog', { name: 'Finalize attempt?' }));
      await tap(page, ask.getByRole('button', { name: 'Finalize', exact: true }));
      await expect(review.getByText('Attempt finalized.')).toBeVisible();
      expect(writes('POST', `/knowledge-tests/attempts/${ATTEMPT_ID}/review`)[0]?.body).toEqual({
        grades: {
          [OPEN_ENDED_ID]: { points_awarded: 3, feedback: 'Good report. Also say if anyone is at the windows.' },
        },
        finalize: true,
      });
      await expect(review.getByText('Passed — 87.5%')).toBeVisible();
      await expect(review.getByText('7 of 8 points · passing score 80%')).toBeVisible();
      await centre(page, review.getByRole('region', { name: 'Attempt result' }));
    });
  });
});
