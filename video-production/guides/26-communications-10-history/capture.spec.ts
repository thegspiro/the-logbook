import { settle, tap } from '../../lib/recorder';
import { CHIEF, MEMBER, communicationsGuide } from '../../lib/communications';

/**
 * The Communications Guide, Episode 10 — ""I Never Got That Email"".
 *
 * The delivery history searched for one address, the reason one email failed, the log a member can
 * read, and everything the Chief was sent in a month.
 */

communicationsGuide(
  '26-communications-10-history',
  'i never got that email',
  CHIEF,
  '/communications/email-templates?tab=history',
  async ({ page, shot, as, top, ring, beat, type }) => {
    const search = page.getByLabel('Search by subject or recipient');
    const table = page.getByRole('table');

    await shot('hook', () => beat(1));
    await shot('sent', async () => {
      await beat(2);
      await type(search, 'bharlow@oakvillefd.example.org');
      await settle(page);
      await beat(1);
      await ring(table.getByText('Sent', { exact: true }).first());
    });
    await shot('failed', async () => {
      await type(search, 'tcole@oakvillefd.example.org');
      await settle(page);
      const failed = table.getByText('Failed', { exact: true }).first();
      await ring(failed);
      await failed.hover();
    });
    await shot(
      'never',
      async () => {
        await type(search, 'leah.goldman@example.org');
        await settle(page);
      },
      () => as(MEMBER, '/notifications')
    );
    await shot(
      'log',
      async () => {
        await beat(3);
        await tap(page, page.getByRole('tab', { name: 'Send Log' }));
        await settle(page);
        await ring(page.getByText(/^(Reminder: Winter Drill Night)/).first());
      },
      () => as(CHIEF, '/communications/email-templates?tab=recipients')
    );
    await shot('many', async () => {
      await beat(6);
      await tap(page, page.getByRole('button', { name: 'By position' }));
      const fire = page.getByRole('button', { name: /^(Fire )?Chief Held by/ });
      await fire.waitFor();
      await tap(page, fire);
      await top(fire, 90);
    });
    await shot('change', async () => {
      await ring(page.getByText('Change it in').first().locator('xpath=..'));
    });
  }
);
