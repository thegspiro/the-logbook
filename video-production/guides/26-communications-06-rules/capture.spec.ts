import { choose, tap } from '../../lib/recorder';
import { MEMBER, OFFICER, communicationsGuide } from '../../lib/communications';

/**
 * The Communications Guide, Episode 6 — "Switch Off a Notification for Everybody".
 *
 * The empty rules page and what it means, one rule made and switched off, and the short list of
 * notices a rule can stop.
 */

communicationsGuide(
  '26-communications-06-rules',
  'switch off a notification for everybody',
  OFFICER,
  '/notifications?tab=rules',
  async ({ page, shot, as, top, ring, beat, type }) => {
    const dialog = page.getByRole('dialog');

    await shot('hook', () => beat(2));
    await shot('what', async () => {
      await ring(page.getByText(/already go out with their default settings/));
    });
    await shot('make', async () => {
      await beat(7);
      await tap(page, page.getByRole('button', { name: 'Add Rule' }));
      await dialog.waitFor();
      await type(dialog.getByLabel('Rule Name'), 'Equipment request updates');
      await choose(page, dialog.getByLabel('Trigger Event'), { label: 'Equipment Request Update' });
      await ring(dialog.getByText(/To stop it for the whole department/));
    });
    await shot('off', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Create Rule' }));
      await dialog.waitFor({ state: 'hidden' });
      const power = page
        .getByRole('switch')
        .or(page.getByRole('button', { name: /disable|turn off|switch off/i }))
        .first();
      await power.waitFor();
      await beat(0.6);
      await tap(page, power);
      await page.waitForTimeout(600);
      await ring(page.getByText('Equipment request updates').first());
    });
    await shot(
      'before',
      async () => {
        await tap(page, page.getByRole('button', { name: 'Add Rule' }));
        await dialog.waitFor();
        const trigger = dialog.getByLabel('Trigger Event');
        await ring(trigger);
        await beat(4);
        await choose(page, trigger, { label: 'Event Reminder' });
        await beat(2);
        await choose(page, trigger, { label: 'Training Expiry' });
      },
      async () => {
        await as(MEMBER, '/account?tab=notifications');
        await top(page.getByRole('region', { name: 'Emails you can turn off' }));
      }
    );
    await shot('one', async () => {
      await ring(page.getByRole('switch', { name: 'Equipment and inventory updates' }));
    });
  }
);
