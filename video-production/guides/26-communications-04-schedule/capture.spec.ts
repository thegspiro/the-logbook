import { centre, tap } from '../../lib/recorder';
import { MEMBER, OFFICER, communicationsGuide } from '../../lib/communications';

/**
 * The Communications Guide, Episode 4 — "Schedule It, Pin It, Take It Down".
 *
 * A message written at midnight for the morning, a standing notice that stays put and expires, a
 * typo mended without a second email, and an old message deleted.
 */

communicationsGuide(
  '26-communications-04-schedule',
  'schedule it, pin it, take it down',
  OFFICER,
  '/communications/messages',
  async ({ page, shot, as, top, ring, beat, type }) => {
    /** A date-time field's value, `days` from the day of the recording. */
    const at = (days: number, time: string) =>
      page.evaluate(
        ([ahead, clock]) => {
          const day = new Date();
          day.setDate(day.getDate() + Number(ahead));
          return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}T${clock}`;
        },
        [days, time] as const
      );
    const stamp = page.getByLabel('Schedule for later (optional)');
    const expires = page.getByLabel('Expires (optional)');

    await shot('hook', async () => {
      await tap(page, page.getByRole('button', { name: 'New message' }));
      await type(page.getByLabel('Title'), 'Boot drive this Saturday');
      await type(page.getByRole('textbox', { name: /^Message/ }), 'Meet at Station 1 at 8 AM. Boots are in the bay.');
    });
    await shot('later', async () => {
      await centre(page, stamp);
      await tap(page, stamp);
      await stamp.fill(await at(1, '09:00'));
      await ring(page.getByRole('button', { name: 'Schedule message' }));
    });
    await shot('listed', async () => {
      await tap(page, page.getByRole('button', { name: 'Schedule message' }));
      const row = page.getByText('Boot drive this Saturday').first();
      await row.waitFor();
      await top(row, 260);
      await ring(page.getByText(/^Scheduled/).first());
    });
    await shot(
      'pin',
      async () => {
        await tap(page, page.getByRole('button', { name: 'Edit Bay two door is broken' }));
        const pin = page.getByRole('checkbox', { name: 'Pin to top' }).locator('xpath=..');
        await pin.waitFor();
        await centre(page, pin);
        await ring(pin);
        await beat(2);
        await ring(page.getByRole('checkbox', { name: 'Keep in inbox after it is read' }).locator('xpath=..'));
      },
      async () => {
        await as(MEMBER, '/dashboard');
        await top(page.getByRole('heading', { name: 'My Updates' }));
      }
    );
    await shot(
      'stays',
      () =>
        ring(page.getByText('Bay two door is broken').first().locator('xpath=ancestor::*[self::li or self::div][2]')),
      async () => {
        await as(OFFICER, '/communications/messages');
        await page.getByRole('button', { name: 'Edit Bay two door is broken' }).click();
        await expires.waitFor();
        await centre(page, expires);
      }
    );
    await shot('expires', async () => {
      await tap(page, expires);
      await expires.fill(await at(7, '17:00'));
      await ring(expires);
      await beat(2);
      await tap(page, page.getByRole('button', { name: 'Save changes' }));
      await expires.waitFor({ state: 'hidden' });
    });
    await shot('typo', async () => {
      await tap(page, page.getByRole('button', { name: 'Edit Hose testing on Saterday' }));
      const title = page.getByLabel('Title');
      await title.waitFor();
      await beat(1);
      await type(title, 'Hose testing on Saturday');
      await tap(page, page.getByRole('button', { name: 'Save changes' }));
      const fixed = page.getByRole('button', { name: 'Edit Hose testing on Saturday' });
      await fixed.waitFor();
      await ring(fixed);
    });
    await shot('delete', async () => {
      await tap(page, page.getByRole('button', { name: 'Delete Uniform order closes Friday' }));
      const sure = page.getByRole('dialog');
      await sure.waitFor();
      await beat(1.8);
      await tap(page, sure.getByRole('button', { name: /^Delete/ }));
      await sure.waitFor({ state: 'hidden' });
    });
  },
  (call) =>
    call('POST', '/messages', {
      title: 'Hose testing on Saterday',
      body: 'Two crews, starting at 9 AM behind Station 1.',
      priority: 'normal',
      target_type: 'all',
    })
);
