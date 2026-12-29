import { tap } from '../../lib/recorder';
import { MEMBER, OFFICER, communicationsGuide } from '../../lib/communications';

/**
 * The Communications Guide, Episode 3 — "Did They Actually Read It?".
 *
 * A message that asks for an acknowledgment, the button its reader gets, and the report on one
 * posted three days ago, with the address that turned its email away.
 */

communicationsGuide(
  '26-communications-03-acknowledge',
  'did they actually read it',
  OFFICER,
  '/communications/messages',
  async ({ page, shot, as, top, ring, beat, type }) => {
    const person = (name: string) => page.getByRole('listitem').filter({ hasText: name }).last();
    const report = person('Colin Strand');

    await shot('hook', () => beat(2));
    await shot(
      'ask',
      async () => {
        await tap(page, page.getByRole('button', { name: 'New message' }));
        await type(page.getByLabel('Title'), 'New radio check procedure');
        await type(page.getByRole('textbox', { name: /^Message/ }), 'Check in on channel 2 before you leave the bay.');
        const need = page.getByRole('checkbox', { name: 'Require acknowledgment' });
        await tap(page, need);
        await ring(need.locator('xpath=..'));
      },
      async () => {
        await page.getByRole('button', { name: 'Post message' }).click();
        await page.getByRole('button', { name: 'View acknowledgments for New radio check procedure' }).waitFor();
        await as(MEMBER, '/messages');
      }
    );
    await shot(
      'member',
      async () => {
        await tap(page, page.getByText('New radio check procedure').first());
        const yes = page.getByRole('button', { name: 'Acknowledge', exact: true });
        await yes.waitFor();
        await ring(yes);
        await beat(4);
        await tap(page, yes);
        await page.getByText('Acknowledged', { exact: true }).first().waitFor();
      },
      () => as(OFFICER, '/communications/messages')
    );
    await shot('report', async () => {
      const chart = page.getByRole('button', { name: 'View acknowledgments for New SCBA fill procedure' });
      await ring(chart);
      await beat(3.5);
      await tap(page, chart);
      await page.getByText('Read:').waitFor();
      await top(page.getByText('New SCBA fill procedure').first(), 120);
      await ring(page.getByText('Read:').locator('xpath=..'));
      await beat(3);
      await ring(person('Aaron Fielding'));
      await beat(2);
      await ring(person('Wes Calloway'));
      await beat(3.2);
      await ring(person('Colin Strand'));
    });
    await shot('three', async () => {
      await ring(report.locator('xpath=..'));
    });
    await shot('failed', async () => {
      await ring(person('Tyler Cole'));
    });
  }
);
