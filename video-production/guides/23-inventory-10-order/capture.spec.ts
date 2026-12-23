import { centre, choose, settle, tap } from '../../lib/recorder';
import { inventoryGuide } from '../../lib/inventory';

/**
 * The Inventory Manager's Guide, Episode 10 — "Order It Once".
 *
 * A vendor on file, three spellings of another one cleaned up, and one
 * reorder request from asked to approved to ordered. An older order that is
 * late shows up on the hub by itself.
 */

/** Two weeks after the recording, as a date box takes it. */
const inTwoWeeks = (now: number) => new Date(now + 14 * 86_400_000).toISOString().slice(0, 10);

inventoryGuide(
  '23-inventory-10-order',
  'order it once',
  '/inventory/admin/reorder',
  async ({ page, shot, top, ring, beat, type, hub }) => {
    const dialog = page.getByRole('dialog');
    const requests = page.getByRole('heading', {
      name: 'Reorder Requests',
      level: 2,
    });
    const vendors = page.getByRole('heading', { name: 'Vendors', level: 2 });
    const due = await page.evaluate(() => Date.now()).then(inTwoWeeks);

    await top(requests);
    await shot(
      'hook',
      () => beat(3),
      () => hub('/inventory/admin/vendors', vendors)
    );
    await shot('vendor', async () => {
      await beat(1.5);
      await tap(page, page.getByRole('button', { name: 'New Vendor' }));
      await dialog.waitFor();
      await type(dialog.getByRole('textbox', { name: 'Vendor Name' }), 'Bramley Tool Company');
      await type(dialog.getByRole('textbox', { name: 'Account Number' }), 'OFD-7718');
      await type(dialog.getByRole('textbox', { name: 'Payment Terms' }), 'Net 30');
      await type(dialog.getByRole('textbox', { name: 'Phone' }).first(), '203-555-0166');
      await tap(page, dialog.getByRole('button', { name: 'Add Vendor' }));
      await dialog.waitFor({ state: 'hidden' });
    });
    await shot(
      'names',
      async () => {
        await ring(page.getByText(/supplier names not on the list/));
        await beat(2.5);
        await tap(page, page.getByRole('button', { name: /Review and attach/ }));
        await dialog.waitFor();
        await choose(
          page,
          dialog.getByRole('combobox', {
            name: 'Attach Bramley Tool to an existing vendor',
          }),
          {
            label: 'Bramley Tool Company',
          }
        );
        await tap(page, dialog.getByRole('button', { name: 'Attach', exact: true }).first());
        await settle(page);
      },
      () => hub('/inventory/admin/reorder', requests)
    );
    await shot('look', async () => {
      const list = page.getByRole('row', { name: /Exam Gloves, Extra Large/ });
      await beat(2);
      await centre(page, list);
      await ring(list);
    });
    await shot('request', async () => {
      await tap(page, page.getByRole('button', { name: 'New Request' }));
      await dialog.waitFor();
      await ring(dialog.getByRole('button', { name: /^Batteries/ }));
      await beat(2.5);
      await ring(null);
      const link = dialog.getByRole('textbox', { name: 'Inventory item' });
      await type(link, 'Fog Nozzle');
      await tap(page, dialog.getByText('Fog Nozzle, 1.75 inch').first());
      await beat(2);
      await type(dialog.getByRole('spinbutton', { name: 'Quantity' }), '4');
      await choose(page, dialog.getByRole('combobox', { name: 'Vendor' }), {
        label: 'Keystone Fire Supply',
      });
      await choose(page, dialog.getByRole('combobox', { name: 'Urgency' }), 'high');
      const wanted = dialog.getByLabel(/Expected Delivery/);
      await centre(page, wanted);
      await wanted.fill(due);
      await beat(0.8);
      await tap(page, dialog.getByRole('button', { name: 'Create Request' }));
      await dialog.waitFor({ state: 'hidden' });
      await settle(page);
    });
    const nozzle = page.getByRole('row', { name: /Fog Nozzle/ });
    await shot('approve', async () => {
      await centre(page, nozzle);
      await tap(page, nozzle.getByRole('button', { name: 'Approve' }));
      await tap(page, dialog.getByRole('button', { name: 'Approve' }));
      await dialog.waitFor({ state: 'hidden' });
      await settle(page);
      await beat(1);
      await tap(page, nozzle.getByRole('button', { name: 'Mark ordered' }));
      await dialog.waitFor();
      await type(dialog.getByRole('textbox', { name: 'Purchase-order reference' }), 'PO-1192');
    });
    await shot('call', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Mark ordered' }));
      await dialog.waitFor({ state: 'hidden' });
    });
    await shot(
      'late',
      async () => {
        const absorbent = page.getByRole('row', { name: /Absorbent/ });
        await tap(page, absorbent.getByRole('button', { name: 'Edit' }));
        const date = dialog.getByLabel(/Expected Delivery/);
        await centre(page, date);
        await date.fill(due);
        await ring(date);
        await beat(3);
        await tap(page, dialog.getByRole('button', { name: /save|update/i }));
        await dialog.waitFor({ state: 'hidden' });
      },
      () => hub('/inventory/admin/reorder', requests)
    );
    await shot('money', () => ring(page.getByText('Est. Outstanding').locator('xpath=..')));
  }
);
