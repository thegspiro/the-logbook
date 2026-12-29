import { choose, offCamera, settle, tap } from '../../lib/recorder';
import { CHIEF, OFFICER, SECRETARY, WEBSITE, communicationsGuide, emails } from '../../lib/communications';

/**
 * The Communications Guide, Episode 19 — "Your Weekly, Monthly and Yearly Routine".
 *
 * Every screen of the series visited once more, in the order the routine uses them.
 */

communicationsGuide(
  '26-communications-19-routine',
  'your weekly, monthly and yearly routine',
  CHIEF,
  '/communications/messages',
  async ({ page, shot, open, as, signInAs, top, ring, beat, inbox }) => {
    const card = (name: string) =>
      page
        .getByRole('heading', { name, exact: true })
        .locator('xpath=ancestor::*[.//button[contains(., "Edit Fields")]][1]');

    await shot(
      'week',
      async () => {
        await beat(3.5);
        await tap(page, page.getByRole('button', { name: 'View acknowledgments for New SCBA fill procedure' }));
        await page.getByText('Not acknowledged').first().waitFor();
        await ring(page.getByText('Not acknowledged').first());
      },
      async () => {
        await as(SECRETARY, '/forms');
        await card('Membership Interest Form').getByRole('button', { name: 'Submissions' }).click();
        await page
          .getByRole('button', { name: /^Submission by/ })
          .first()
          .waitFor();
        await settle(page);
        await page
          .getByRole('button', { name: /^Submission by/ })
          .first()
          .evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await page.waitForTimeout(500);
      }
    );
    await shot(
      'forms',
      () => beat(1),
      () => open('/suggestions?tab=review')
    );
    await shot(
      'review',
      () => beat(1),
      async () => {
        await as(CHIEF, '/communications/email-templates?tab=history');
        await top(page.getByRole('heading', { name: 'Message History' }));
      }
    );
    await shot(
      'month',
      async () => {
        await beat(3.5);
        await choose(page, page.getByLabel('Filter by status'), 'failed');
        await settle(page);
      },
      () => as(OFFICER, '/communications/messages')
    );
    await shot(
      'old',
      () => ring(page.getByRole('button', { name: 'Delete Bay two door is broken' })),
      async () => {
        await as(SECRETARY, '/forms');
        await card('Pancake Breakfast Helpers').evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await page.waitForTimeout(500);
      }
    );
    await shot(
      'unpublish',
      () => ring(card('Pancake Breakfast Helpers').getByRole('button', { name: 'Unpublish' })),
      async () => {
        await signInAs(CHIEF);
        await page.goto(`${WEBSITE}news`);
        await settle(page);
      }
    );
    await shot(
      'site',
      () => beat(1),
      () => inbox('Ben Harlow', emails.reminder, emails.uniform)
    );
    await shot(
      'year',
      () => beat(1),
      () => open('/communications/email-templates?tab=officers')
    );
    await shot(
      'sign',
      async () => {
        await beat(2);
        await offCamera(() => open('/communications/suggestion-boxes'));
        await ring(page.getByText(/^Reviewers:/).first());
      },
      () => open('/communications/photo-use-consent')
    );
    await shot(
      'photos',
      () => ring(page.getByRole('button', { name: /^Not answered \d/ })),
      () => as(OFFICER, '/communications/messages')
    );
    await shot('good', () => beat(1));
  },
  (call) => call('PUT', '/public-site/settings', { enabled: true, show_news: true })
);
