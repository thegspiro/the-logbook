import { TAB, physicalsGuide } from '../../lib/physicals';
import { centre, choose, settle, tap } from '../../lib/recorder';

/**
 * Physicals Coordinator, Episode 3 — "Set Up What Your Department Requires".
 *
 * An empty Requirements tab gets two parts of the standard and one requirement
 * Morgan types, which shows the two different grace periods they start with.
 */

physicalsGuide(
  '21-physicals-03-require',
  'physicals coordinator: set up what your department requires',
  `${TAB}requirements`,
  async ({ page, shot, ring, beat, type }) => {
    const dialog = page.getByRole('dialog');
    const part = (name: string) => dialog.getByRole('checkbox', { name: new RegExp(`^${name}`) });

    await shot('hook', async () => {
      const start = page.getByRole('button', { name: 'Start from a standard' });
      await beat(9);
      await ring(start);
      await beat(1.5);
      await ring();
      await tap(page, start);
      await dialog.waitFor();
    });
    await shot('parts', async () => {
      await beat(2.5);
      await tap(page, part('Physical examination'));
      await tap(page, part('Hearing \\(audiometry\\)'));
      await beat(1);
      await tap(page, dialog.getByRole('button', { name: 'Add 2 requirements' }));
      await dialog.waitFor({ state: 'hidden' });
      await page.getByRole('heading', { name: 'Hearing (audiometry)' }).waitFor();
      await settle(page);
    });

    const name = dialog.getByRole('textbox', { name: 'Name' });
    const months = dialog.getByRole('spinbutton', {
      name: 'Frequency (months)',
    });
    await shot('own', async () => {
      await tap(page, page.getByRole('button', { name: 'Add Requirement' }));
      await dialog.waitFor();
      await beat(0.8);
      await type(name, 'Annual Physical');
      await beat(0.6);
      await choose(page, dialog.getByRole('combobox', { name: 'Screening Type' }), { label: 'Physical Exam' });
      await beat(0.6);
      await centre(page, months);
      await ring(months);
      await beat(2.5);
      await ring(dialog.getByText('One-time requirement (not recurring)'));
    });
    await shot('short', async () => {
      await centre(page, name);
      await ring(name);
    });

    const due = dialog.getByRole('combobox', { name: 'When it is due' });
    await shot('due', async () => {
      await centre(page, due);
      await ring(due);
      await beat(4.5);
      await ring();
      await choose(page, due, { label: 'Same date or month for all' });
      await beat(1);
      const month = dialog.getByRole('combobox', { name: 'Month' });
      await choose(page, month, { label: 'June' });
      await ring(month, dialog.getByRole('combobox', { name: 'Day' }));
    });
    await shot(
      'birth',
      async () => {
        await choose(page, due, { label: 'End of their birth month' });
        await beat(1.5);
        await ring(dialog.getByText(/^Anyone without a birthday on file/));
      },
      () => due.selectOption({ label: 'Counted from the last visit' }).then(() => undefined)
    );

    const positions = dialog.getByRole('combobox', {
      name: 'Applies to Positions',
    });
    await shot('everybody', async () => {
      await centre(page, positions);
      await ring(positions);
    });
    await shot('positions', async () => {
      await beat(0.5);
      await choose(page, positions, { label: 'Firefighter' });
      await beat(1.2);
      await choose(page, positions, { label: 'EMT' });
      await beat(0.5);
      await ring(dialog.getByRole('list', { name: 'Applies to Positions' }));
    });

    const grace = dialog.getByRole('spinbutton', { name: /^Grace Period/ });
    await shot('grace', async () => {
      await centre(page, grace);
      await ring(grace);
    });
    await shot('zero', async () => {
      await dialog.getByRole('button', { name: 'Add Requirement' }).click();
      await dialog.waitFor({ state: 'hidden' });
      await page.getByRole('heading', { name: 'Annual Physical' }).waitFor();
      await tap(page, page.getByRole('button', { name: 'Edit Hearing (audiometry)' }));
      await dialog.waitFor();
      await centre(page, grace);
      await ring(grace);
      await beat(4.5);
      await ring(dialog.getByLabel(/^Hard limit/));
    });
  },
  async (call) => {
    const records = await call<{ id: string }[]>('GET', '/medical-screening/records?limit=100');
    for (const { id } of records) await call('DELETE', `/medical-screening/records/${id}`);
    const all = await call<{ id: string }[]>('GET', '/medical-screening/requirements');
    for (const { id } of all) await call('DELETE', `/medical-screening/requirements/${id}`);
  }
);
