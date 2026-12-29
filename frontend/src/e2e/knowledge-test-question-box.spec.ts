import { expect, test } from '@playwright/test';
import { json, signIn } from './helpers';

/**
 * Each question of a knowledge test sits wholly inside its own box.
 *
 * The question is the <legend> of a <fieldset>, which a browser centres on the
 * fieldset's top border unless told otherwise, so every question was drawn half
 * in and half out of its card. Only a real browser lays that out. The long
 * question is here because a wrapped one spilled further, over the gap above.
 */

const QUESTIONS = [
  'What is the correct climbing angle for a ground ladder?',
  'You are laddering a second-floor window for a rescue, with one other firefighter and a victim already showing at ' +
    'the sill. Where do you put the tip of the ladder, and why there rather than beside the window?',
];

const ATTEMPT = {
  id: 'a1',
  test_id: 't1',
  user_id: 'member-1',
  user_name: 'Mary Collins',
  status: 'in_progress',
  attempt_number: 1,
  reviewed_at: null,
  started_at: '2026-10-01T10:00:00Z',
  expires_at: null,
  submitted_at: null,
  score: null,
  passed: null,
  credited: false,
  credit_note: null,
  leave_count: 0,
  leave_limit: 3,
  away_seconds: 0,
  ended_by_leaving: false,
  test_name: 'Ground Ladders',
  instructions: 'Answer every question.',
  passing_score: 80,
  points_earned: null,
  points_possible: null,
  answers: {},
  questions: QUESTIONS.map((prompt, index) => ({
    id: `q${index + 1}`,
    prompt,
    question_type: 'single_choice',
    options: [
      { id: `${index}-a`, text: 'About 75 degrees' },
      { id: `${index}-b`, text: 'About 45 degrees' },
    ],
    points: 1,
    image_url: null,
    scenario: null,
    locked: false,
    config: {},
  })),
  review: null,
  hidden_question_count: 0,
  pending_question_count: 0,
  evidence: [],
  seconds_remaining: null,
  open_leave_id: null,
};

for (const { name, width, height } of [
  { name: 'phone', width: 390, height: 844 },
  { name: 'laptop', width: 1280, height: 800 },
]) {
  test(`a knowledge test question sits inside its box on a ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await signIn(page, { permissions: ['training.view'] });
    await page.route(
      /\/api\/v1\/training\/knowledge-tests\/attempts\/a1(\?|$)/,
      (route) => void route.fulfill(json(ATTEMPT))
    );
    await page.goto('/training/knowledge-tests/attempts/a1');

    for (const prompt of QUESTIONS) {
      // The legend still names the group, which is what a screen reader reads.
      const box = page.getByRole('group', { name: prompt });
      await expect(box).toBeVisible();
      const gaps = await box.evaluate((fieldset) => {
        const legend = fieldset.querySelector('legend');
        const firstAnswer = fieldset.querySelector('label');
        if (!legend || !firstAnswer) return null;
        const card = fieldset.getBoundingClientRect();
        const title = legend.getBoundingClientRect();
        return {
          above: title.top - card.top,
          left: title.left - card.left,
          right: card.right - title.right,
          toAnswers: firstAnswer.getBoundingClientRect().top - title.bottom,
        };
      });
      expect(gaps).not.toBeNull();
      expect(gaps?.above).toBeGreaterThanOrEqual(8);
      expect(gaps?.left).toBeGreaterThanOrEqual(8);
      expect(gaps?.right).toBeGreaterThanOrEqual(8);
      expect(gaps?.toAnswers).toBeGreaterThanOrEqual(0);
    }
  });
}
