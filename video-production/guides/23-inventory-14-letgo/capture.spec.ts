import { centre, choose, settle, tap } from '../../lib/recorder';
import { inventoryGuide } from '../../lib/inventory';

/**
 * The Inventory Manager's Guide, Episode 14 — "Let It Go".
 *
 * A worn helmet retired and still on file, a Halligan bar marked lost, and a
 * write-off the quartermaster sent in, decided with a note.
 */

inventoryGuide(
  '23-inventory-14-letgo',
  'let it go',
  '/inventory/admin/items',
  async ({ page, shot, top, ring, beat, type, find, hub }) => {
    const dialog = page.getByRole('dialog');
    const bulk = (name: string) => page.getByRole('button', { name, exact: true }).first();

    await find('Structural Helmet');
    await shot('hook', () => centre(page, page.getByRole('row', { name: /Structural Helmet 2/ })));
    await shot('retire', async () => {
      await beat(1);
      await tap(page, page.getByRole('checkbox', { name: 'Select Structural Helmet 1' }));
      await beat(1);
      await tap(page, bulk('Retire'));
      await dialog.waitFor();
    });
    await shot(
      'stays',
      async () => {
        await tap(page, dialog.getByRole('button', { name: /Retire/ }).last());
        await dialog.waitFor({ state: 'hidden' });
        await settle(page);
        await beat(0.8);
        await choose(page, page.getByRole('combobox', { name: 'Filter by status' }), { label: 'Retired' });
        await settle(page);
        const gone = page.getByRole('row', { name: /Structural Helmet 1/ });
        await gone.waitFor();
        await centre(page, gone);
        await ring(gone);
      },
      () => find('Halligan')
    );
    await shot('lost', async () => {
      await beat(1.5);
      await tap(page, page.getByRole('checkbox', { name: 'Select Halligan Bar 4' }));
      await tap(page, bulk('Change Status'));
      await dialog.waitFor();
      await choose(page, dialog.getByRole('combobox', { name: 'New status' }), 'lost');
      await ring(dialog.getByRole('combobox', { name: 'New status' }));
    });
    await shot(
      'tell',
      async () => {
        await beat(1);
        await tap(page, dialog.getByRole('button', { name: 'Apply' }));
        await settle(page);
      },
      () => hub('/inventory/admin/write-offs', page.getByRole('heading', { name: 'Write-Off Requests' }))
    );
    await shot('queue', () => beat(1));
    await shot('review', async () => {
      await tap(page, page.getByRole('button', { name: 'Review' }));
      await dialog.waitFor();
      await ring(dialog.getByText('Replacement value').locator('xpath=..'));
      await beat(1.5);
      await ring(null);
      const note = dialog.getByRole('textbox', { name: 'Review note' });
      await centre(page, note);
      await type(note, 'Shell is cracked through. Not repairable.');
      await ring(dialog.getByRole('button', { name: 'Approve and retire item' }));
    });
    await shot('second', async () => {
      await beat(7);
      await tap(page, dialog.getByRole('button', { name: 'Approve and retire item' }));
      await dialog.waitFor({ state: 'hidden' });
    });
    void top;
  }
);
