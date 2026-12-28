import { settle, tap } from '../../lib/recorder';
import { overdueLoanEmail, quartermasterGuide } from '../../lib/quartermaster';

/**
 * The Quartermaster's Guide, Episode 9 — "Loans That Come Back".
 *
 * A loaner radio lent, a late one the email chased, one checked in and one
 * given longer.
 */

/** So many days after the recording, as a date box takes it. */
const daysOn = (now: number, days: number) => new Date(now + days * 86_400_000).toISOString().slice(0, 10);

quartermasterGuide(
  '22-quartermaster-09-loans',
  'loans that come back',
  '/inventory/checkouts',
  async ({ page, shot, ring, beat, type, scan, open, member, inbox }) => {
    const dialog = page.getByRole('dialog').last();
    const now = await page.evaluate(() => Date.now());
    const loan = (name: string) => page.getByRole('row', { name: new RegExp(name) });

    await shot(
      'hook',
      () => beat(1),
      async () => {
        await member('Casey Nguyen');
        await page.getByRole('button', { name: 'Hand out gear to Casey Nguyen' }).click();
        await dialog.waitFor();
        await settle(page);
      }
    );
    await shot('lend', async () => {
      await beat(1);
      await tap(page, dialog.getByRole('radio', { name: /Temporary loan/ }));
      const due = dialog.locator('input[type="date"], input[type="datetime-local"]').first();
      await due.waitFor();
      const day = daysOn(now, 4);
      await due.fill((await due.getAttribute('type')) === 'date' ? day : `${day}T18:00`);
      await ring(due);
    });
    await shot(
      'notthat',
      async () => {
        await ring(dialog.getByText('Temporary assignment', { exact: true }).locator('xpath=ancestor::label'));
        await beat(4);
        await ring(null);
        await scan(dialog.getByRole('textbox', { name: /Item to add/ }), 'OFD-1411');
        await dialog.getByText('Loaner Radio 3').waitFor();
        await tap(page, dialog.getByRole('button', { name: /^Review 1/ }));
        await beat(0.6);
        await tap(page, dialog.getByRole('button', { name: /^Confirm/ }));
        await settle(page);
      },
      () => inbox('Devon Park', overdueLoanEmail)
    );
    await shot(
      'nag',
      () => beat(1),
      () => open('/inventory/checkouts')
    );
    await shot('tabs', async () => {
      await ring(page.getByRole('tab', { name: /Active Temporary Loans/ }));
      await beat(4.5);
      await ring(null);
      await tap(page, page.getByRole('tab', { name: /Overdue/ }));
    });
    await shot('checkin', async () => {
      await beat(1.5);
      await tap(page, loan('Loaner Radio 2').getByRole('button', { name: /Check In/ }));
      await dialog.waitFor();
      await ring(dialog.getByRole('combobox', { name: 'Return Condition' }));
      await beat(3);
      await type(dialog.getByRole('textbox', { name: /Damage Notes/ }), 'Belt clip is cracked.');
      await ring(null);
      await tap(page, dialog.getByRole('button', { name: 'Check In' }));
      await dialog.waitFor({ state: 'hidden' });
      await settle(page);
    });
    await shot('extend', async () => {
      await tap(page, page.getByRole('tab', { name: /Active Temporary Loans/ }));
      await tap(page, loan('Loaner Radio 1').getByRole('button', { name: /Extend/ }));
      await dialog.waitFor();
      await dialog.getByLabel(/New return date/).fill(daysOn(now, 14));
      await beat(0.8);
      await tap(page, dialog.getByRole('button', { name: 'Extend', exact: true }));
      await dialog.waitFor({ state: 'hidden' });
      await settle(page);
    });
    await shot('ignore', () => ring(loan('Loaner Radio 1')));
  }
);
