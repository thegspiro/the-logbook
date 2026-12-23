import { centre, choose } from '../../lib/recorder';
import { inventoryGuide } from '../../lib/inventory';

/**
 * The Inventory Manager's Guide, Episode 3 — "One Record or a Count?".
 *
 * Eight radios, each on its own line, against one line that counts boxes of
 * gloves. Then the same choice on the item form, its reorder point, the
 * category that picks for you, and the other names a crew uses.
 */

inventoryGuide(
  '23-inventory-03-record',
  'one record or a count?',
  '/inventory/admin/items',
  async ({ page, shot, open, ring, beat, type, find }) => {
    const dialog = page.getByRole('dialog');
    const tracking = dialog.getByRole('combobox', { name: 'Tracking Type' });
    const category = dialog.getByRole('combobox', { name: 'Category' });
    const add = async () => {
      await page.getByRole('button', { name: 'Add Item' }).click();
      await dialog.waitFor();
    };

    await find('Portable Radio');
    await shot(
      'which',
      async () => {
        await beat(1);
        const seven = page.getByRole('row', { name: /Portable Radio 7/ });
        await centre(page, seven);
        await beat(4);
        await ring(seven);
      },
      () => find('Exam Gloves')
    );
    await shot(
      'many',
      async () => {
        const gloves = page.getByRole('row', { name: /Exam Gloves, Large/ });
        await centre(page, gloves);
        await beat(2);
        await ring(gloves);
      },
      () => add()
    );
    await shot('individual', async () => {
      await type(dialog.getByRole('textbox', { name: 'Name' }), 'Portable Radio 9');
      await ring(tracking);
      await beat(2.5);
      await ring(null);
      const serial = dialog.getByRole('textbox', { name: 'Serial #' });
      await centre(page, serial);
      await type(serial, 'RI37333');
      await type(dialog.getByRole('textbox', { name: 'Asset Tag' }), 'OFD-1068');
    });
    await shot('pool', async () => {
      await centre(page, tracking);
      await type(dialog.getByRole('textbox', { name: 'Name' }), 'Work Gloves');
      await choose(page, tracking, { label: 'Pool' });
      const quantity = dialog.getByRole('spinbutton', { name: 'Quantity' });
      await centre(page, quantity);
      await type(quantity, '40');
      await type(dialog.getByRole('textbox', { name: 'Unit of Measure' }), 'pairs');
    });
    await shot(
      'reorder',
      async () => {
        const point = dialog.getByRole('spinbutton', { name: 'Reorder Point' });
        await type(point, '10');
        await ring(point);
      },
      async () => {
        await open('/inventory/admin/items');
        await add();
      }
    );
    await shot(
      'starts',
      async () => {
        await beat(0.5);
        await choose(page, category, { label: 'Exam Gloves' });
        await ring(tracking);
        await beat(2.5);
        await choose(page, category, { label: 'Radios & Pagers' });
      },
      async () => {
        await open('/medical-supplies');
        await page.getByRole('tab', { name: 'All supplies' }).click();
        await page.getByRole('button', { name: 'Edit Bag Valve Mask, Adult' }).click();
        await dialog.waitFor();
      }
    );
    await shot('names', async () => {
      const names = dialog.getByRole('textbox', { name: 'Also called' });
      await centre(page, names);
      await ring(names);
      await beat(6);
      await type(names, 'BVM, Ambu bag');
    });
  }
);
