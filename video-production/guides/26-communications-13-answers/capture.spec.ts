import { settle, tap } from '../../lib/recorder';
import { SECRETARY, communicationsGuide } from '../../lib/communications';

/**
 * The Communications Guide, Episode 13 — "Read the Answers".
 *
 * One answer opened, an email set up for the next one, a survey read as charts and exported, and the applicant a membership form
 * left in the pipeline.
 */

communicationsGuide(
  '26-communications-13-answers',
  'read the answers',
  SECRETARY,
  '/forms',
  async ({ page, shot, open, top, ring, beat }) => {
    const card = (name: string) =>
      page
        .getByRole('heading', { name, exact: true })
        .locator('xpath=ancestor::*[.//button[contains(., "Edit Fields")]][1]');

    const answers = page.getByRole('button', { name: /^Submission by/ });
    const interest = card('Membership Interest Form');

    await interest.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(500);
    await shot('hook', async () => {
      await beat(0.6);
      await ring(interest.getByText(/16 submissions/));
    });
    await shot(
      'read',
      async () => {
        await beat(1);
        await tap(page, interest.getByRole('button', { name: 'Submissions' }));
        await answers.first().waitFor();
        await beat(1.5);
        await tap(page, answers.first());
        await top(answers.first(), 120);
      },
      async () => {
        await open('/forms');
        await interest.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await page.waitForTimeout(500);
      }
    );
    await shot(
      'notify',
      async () => {
        await beat(1.5);
        await tap(page, interest.getByRole('button', { name: 'Edit Fields' }));
        const emailSomeone = page.getByLabel('Email someone about each response');
        await emailSomeone.waitFor();
        await top(emailSomeone, 160);
        await tap(page, emailSomeone);
        await page.getByLabel(/^Send to/).pressSequentially('membership@oakvillefd.example.org', { delay: 45 });
        await tap(page, page.getByRole('button', { name: 'Save email setting' }));
        await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor();
        await ring(emailSomeone.locator('xpath=ancestor::*[contains(@class, "card-secondary")][1]'));
      },
      async () => {
        await open('/forms');
        await interest.getByRole('button', { name: 'Submissions' }).click();
        await answers.first().waitFor();
        await page.getByLabel('Form:').selectOption({ label: 'Training Night Survey (30 submissions)' });
        await settle(page);
        await page.getByLabel('Form:').evaluate((el) => el.scrollIntoView({ block: 'start' }));
        await page.mouse.wheel(0, -90);
        await page.waitForTimeout(400);
      }
    );
    await shot(
      'results',
      async () => {
        await tap(page, page.getByRole('button', { name: 'Results', exact: true }));
        const weeknight = page.getByText('A weeknight', { exact: true }).first();
        await weeknight.waitFor();
        await beat(6);
        await ring(weeknight.locator('xpath=../..'));
      },
      async () => {
        await page.getByRole('button', { name: 'Responses', exact: true }).click();
        await answers.first().waitFor();
        await settle(page);
      }
    );
    await shot(
      'export',
      async () => {
        const csv = page.getByRole('button', { name: 'Export CSV' });
        await beat(1.5);
        await tap(page, csv);
        await ring(csv);
      },
      async () => {
        await page.getByLabel('Form:').selectOption({ label: 'Membership Interest Form (16 submissions)' });
        await answers.first().waitFor();
        await settle(page);
        await answers.first().evaluate((el) => el.scrollIntoView({ block: 'center' }));
      }
    );
    await shot(
      'next',
      async () => {
        await beat(2);
        await ring(answers.first());
      },
      () => open('/prospective-members')
    );
    await shot(
      'applicant',
      () => beat(1),
      async () => {
        await open('/forms');
        await card('Membership Interest Form').getByRole('button', { name: 'Submissions' }).click();
        await answers.first().waitFor();
        await settle(page);
        await answers.first().click();
        await answers.first().evaluate((el) => el.scrollIntoView({ block: 'start' }));
        await page.mouse.wheel(0, -120);
        await page.waitForTimeout(500);
      }
    );
    await shot('retry', () => beat(1));
  }
);
