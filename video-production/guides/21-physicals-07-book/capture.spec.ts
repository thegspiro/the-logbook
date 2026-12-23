import { TAB, dayFrom, halfPastNine, physicalsGuide } from '../../lib/physicals';
import { choose, settle, tap, centre } from '../../lib/recorder';

/**
 * Physicals Coordinator, Episode 7 — "Book a Physical and Let the Reminders
 * Work".
 *
 * Hugo Silva gets a place in the clinic's block, and the three emails that
 * follow from it. The emails are the ones the application sent.
 */

physicalsGuide(
  '21-physicals-07-book',
  'physicals coordinator: book a physical and let the reminders work',
  `${TAB}records`,
  async ({ page, shot, inbox, ring, beat }) => {
    const dialog = page.getByRole('dialog', { name: 'Add Screening Record' });
    await shot('hook', async () => {
      await beat(4);
      await tap(page, page.getByRole('button', { name: 'Add Record' }));
      await dialog.waitFor();
      await beat(0.6);
      await choose(page, dialog.getByRole('combobox', { name: 'Member' }), {
        label: 'Hugo Silva',
      });
    });
    await shot('link', async () => {
      await beat(1.5);
      const link = dialog.getByRole('combobox', {
        name: /^Linked Requirement/,
      });
      await choose(page, link, { label: 'Annual Physical' });
      await ring(link);
    });
    await shot('date', async () => {
      const status = dialog.getByRole('combobox', { name: 'Status' });
      await centre(page, status);
      await ring(status);
      await beat(1);
      await ring();
      await dialog.getByLabel('Scheduled Date').fill(await dayFrom(page, 16, { weekday: true }));
      await beat(0.5);
      await halfPastNine(dialog);
    });
    await shot(
      'email',
      async () => {
        const send = dialog.getByRole('checkbox', {
          name: /^Email the member a confirmation/,
        });
        await centre(page, send);
        await ring(send.locator('xpath=ancestor::label'));
        await beat(0.8);
        await ring();
        await tap(page, dialog.getByRole('button', { name: 'Add Record' }));
        await dialog.waitFor({ state: 'hidden' });
        await settle(page);
      },
      () => inbox('Hugo Silva', 'confirmation')
    );
    await shot(
      'invite',
      async () => {
        await beat(3);
        await ring(page.getByText('appointment.ics'));
      },
      () => inbox('Hugo Silva', 'tomorrow', 'confirmation')
    );
    await shot(
      'tomorrow',
      () => beat(0.1),
      () => inbox('Jordan Pike', 'due')
    );
    await shot('due', () => beat(0.1));
    await shot('phone', () => beat(0.1));
  }
);
