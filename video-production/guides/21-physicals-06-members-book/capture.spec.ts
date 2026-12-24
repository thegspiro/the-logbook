import { BACKUP, COORDINATOR, TAB, dayFrom, pencil, physicalsGuide, recordLine } from '../../lib/physicals';
import { choose, settle, tap } from '../../lib/recorder';

/**
 * Physicals Coordinator, Episode 6 — "Let Members Book Their Own".
 *
 * Jordan Pike sets a date and, after the visit, marks it done. Morgan checks it against the
 * clinic's paperwork, and Priya Nair, the backup, checks Morgan's own.
 */

physicalsGuide(
  '21-physicals-06-members-book',
  'physicals coordinator: let members book their own',
  '/medical-screening/info',
  async ({ page, shot, open, ring, beat, signInAs }) => {
    const dialog = page.getByRole('dialog');
    const setDate = page.getByRole('button', { name: /^Set date/ }).first();
    const markDone = page.getByRole('button', { name: /^Mark done/ }).first();
    const record = page.getByRole('dialog', { name: 'Edit Screening Record' });
    const pass = async (member: string) => {
      await tap(page, pencil(page, member));
      await record.waitFor();
      await beat(2);
      await choose(page, record.getByRole('combobox', { name: 'Status' }), {
        label: 'Passed',
      });
      const year = record.getByRole('textbox', { name: 'Expiration Date' });
      if (!(await year.inputValue())) await year.fill(await dayFrom(page, 365));
      await beat(1);
      await tap(page, record.getByRole('button', { name: 'Save Changes' }));
      await record.waitFor({ state: 'hidden' });
      await settle(page);
    };

    await shot('hook', async () => {
      await beat(5);
      await ring(setDate, markDone);
    });
    await shot(
      'setdate',
      async () => {
        await beat(0.8);
        await tap(page, setDate);
        await dialog.waitFor();
        await dialog.getByLabel(/^Date/).fill(await dayFrom(page, 0));
        await dialog.getByLabel(/^Time/).fill('09:30');
        await beat(0.8);
        await tap(page, dialog.getByRole('button', { name: 'Save appointment' }));
        await dialog.waitFor({ state: 'hidden' });
        await settle(page);
        await tap(page, markDone);
        await dialog.waitFor();
        await beat(0.8);
        await tap(page, dialog.getByRole('button', { name: 'Mark done' }));
        await dialog.waitFor({ state: 'hidden' });
        await settle(page);
      },
      async () => {
        await signInAs(COORDINATOR);
        await open(`${TAB}records`);
      }
    );

    const badges = page.getByText('Self-recorded', { exact: false });
    await shot('badge', async () => {
      await beat(4);
      await ring(badges.first());
    });
    await shot('notclear', () => ring(recordLine(page, 'Jordan Pike')));
    await shot('check', () => pass('Jordan Pike'));
    await shot('gone', () => ring(recordLine(page, 'Jordan Pike')));
    await shot(
      'yours',
      async () => {
        await beat(1.5);
        await ring(recordLine(page, 'Morgan Ellis'));
      },
      async () => {
        await signInAs(BACKUP);
        await open(`${TAB}records`);
      }
    );
    await shot('backup', () => pass('Morgan Ellis'));
  },
  undefined,
  'jpike'
);
