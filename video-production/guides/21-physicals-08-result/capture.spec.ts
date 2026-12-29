import { TAB, dayFrom, pencil, physicalsGuide, recordLine } from '../../lib/physicals';
import { centre, choose, settle, tap } from '../../lib/recorder';

/**
 * Physicals Coordinator, Episode 8 — "Record the Result".
 *
 * Four outcomes on four invented members: a pass, a fail and what it does on
 * Compliance, one the doctor has not answered, and a waiver that ends. No result says why.
 */

physicalsGuide(
  '21-physicals-08-result',
  'physicals coordinator: record the result',
  `${TAB}records`,
  async ({ page, shot, open, inbox, ring, beat, type }) => {
    const dialog = page.getByRole('dialog', { name: /Screening Record$/ });
    const status = dialog.getByRole('combobox', { name: 'Status' });
    const completed = dialog.getByLabel('Completed Date');
    const expires = dialog.getByLabel('Expiration Date');
    const save = async () => {
      await tap(page, dialog.getByRole('button', { name: 'Save Changes' }));
      await dialog.waitFor({ state: 'hidden' });
      await settle(page);
    };
    const edit = async (member: string) => {
      await tap(page, pencil(page, member));
      await dialog.waitFor();
      await beat(0.5);
    };

    await shot('hook', async () => {
      await beat(1.5);
      await ring(recordLine(page, 'Sam Reyes'));
      await beat(3.5);
      await ring();
      await edit('Sam Reyes');
    });
    await shot('passed', async () => {
      await choose(page, status, { label: 'Passed' });
      await beat(1);
      await completed.fill(await dayFrom(page, -1));
      await beat(1.2);
      await ring(expires);
    });
    const summary = dialog.getByRole('textbox', { name: 'Result Summary' });
    await shot('summary', async () => {
      await centre(page, summary);
      await beat(1);
      await type(summary, 'Cleared for full duty.');
    });
    await shot(
      'less',
      () => ring(dialog.getByRole('textbox', { name: 'Notes' })),
      async () => {
        await dialog.getByRole('button', { name: 'Save Changes' }).click();
        await dialog.waitFor({ state: 'hidden' });
        await open(`${TAB}records`);
      }
    );

    await shot(
      'failed',
      async () => {
        await edit('Erin Walsh');
        await choose(page, status, { label: 'Failed' });
        await completed.fill(await dayFrom(page, -4));
        await beat(1);
        await save();
        await ring(recordLine(page, 'Erin Walsh'));
      },
      async () => {
        await open(`${TAB}compliance`);
        await page.getByRole('button', { name: 'View Erin Walsh compliance' }).click();
        await settle(page);
        await centre(page, page.getByRole('region', { name: 'Erin Walsh' }));
      }
    );
    await shot(
      'tell',
      () =>
        ring(
          page
            .getByRole('region', { name: 'Erin Walsh' })
            .getByText(/not cleared/i)
            .first()
        ),
      () => open(`${TAB}records`)
    );
    await shot(
      'pending',
      async () => {
        await edit('Frank Dubois');
        await choose(page, status, { label: 'Waiting on the Doctor' });
        await beat(1);
        await completed.fill(await dayFrom(page, -2));
        await ring(completed);
      },
      async () => {
        await dialog.getByRole('button', { name: 'Save Changes' }).click();
        await dialog.waitFor({ state: 'hidden' });
        await inbox('Morgan Ellis', 'waiting');
      }
    );
    await shot(
      'remind',
      () => beat(0.1),
      () => open(`${TAB}records`)
    );

    await shot('waived', async () => {
      await tap(page, page.getByRole('button', { name: 'Add Record' }));
      await dialog.waitFor();
      await choose(page, dialog.getByRole('combobox', { name: 'Member' }), {
        label: 'Owen Tate',
      });
      await choose(page, dialog.getByRole('combobox', { name: /^Linked Requirement/ }), { label: 'Annual Physical' });
      await choose(page, status, { label: 'Waived' });
      await ring(status);
    });
    await shot('until', async () => {
      const day = await dayFrom(page, 0);
      await completed.fill(day);
      await expires.fill(await dayFrom(page, 90));
      await ring(expires);
      await beat(0.6);
      const notes = dialog.getByRole('textbox', { name: 'Notes' });
      await centre(page, notes);
      await ring();
      await type(notes, `Approved by the chief, ${Number(day.slice(5, 7))}/${Number(day.slice(8))}`);
    });
  }
);
