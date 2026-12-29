import { centre, choose, settle, tap } from '../../lib/recorder';
import { inventoryGuide } from '../../lib/inventory';

/**
 * The Inventory Manager's Guide, Episode 7 — "A Place for Everything".
 *
 * Shelves inside a rack, their labels, and three items scanned onto the top
 * one, with a radio that is signed out left alone. Then the rack changes
 * rooms in one edit, and the camera is found by searching for it.
 */

inventoryGuide(
  '23-inventory-07-places',
  'a place for everything',
  '/inventory/storage-areas',
  async ({ page, shot, open, ring, beat, scan, find }) => {
    const dialog = page.getByRole('dialog');
    const box = page.getByRole('textbox', {
      name: 'Scan or type a shelf or item barcode',
    });

    await shot('hook', () => beat(6));
    await shot('nest', async () => {
      await beat(1);
      await tap(page, page.getByRole('button', { name: 'Expand Rack A' }));
      await beat(1);
      await ring(page.getByText('Middle Shelf', { exact: true }));
    });
    await shot('shelf', async () => {
      await beat(0.5);
      await ring(page.getByRole('button', { name: /^Print \d+ labels/ }));
      await beat(3);
      await ring(page.getByText('SA-000002', { exact: true }));
    });
    await shot('scan', async () => {
      await beat(1.5);
      await tap(page, page.getByRole('button', { name: 'Put away', exact: true }));
      await box.waitFor();
      await scan(box, 'SA-000002');
      await beat(1);
      for (const code of ['INV-000035', 'INV-000036', 'INV-000034', 'INV-000001']) {
        await scan(box, code);
        await beat(0.6);
      }
      await beat(0.5);
      await tap(page, page.getByRole('button', { name: /^File \d+ items?/ }));
      await settle(page);
    });
    await shot(
      'filed',
      async () => {
        await beat(5);
        await ring(page.getByText(/assigned to a member/));
      },
      () => open('/inventory/storage-areas')
    );
    await shot(
      'move',
      async () => {
        await beat(1.5);
        await tap(page, page.getByRole('button', { name: 'Edit Rack A' }));
        await dialog.waitFor();
        await beat(2);
        const room = dialog.getByRole('combobox', { name: 'Room' });
        await centre(page, room);
        await choose(page, room, { label: 'Apparatus Bay' });
        await ring(room);
        await beat(0.7);
        await tap(page, dialog.getByRole('button', { name: 'Update' }));
        await dialog.waitFor({ state: 'hidden' });
        await settle(page);
      },
      () => find('Thermal')
    );
    await shot('found', async () => {
      await tap(page, page.getByRole('link', { name: 'Thermal Camera 2', exact: true }));
      const area = page.getByText('Storage Area', { exact: true });
      await area.waitFor();
      await settle(page);
      await centre(page, area);
      await ring(area.locator('xpath=..'));
    });
  }
);
