import { centre, settle, tap } from '../../lib/recorder';
import { inventoryGuide } from '../../lib/inventory';

/**
 * The Inventory Manager's Guide, Episode 11 — "The Delivery's Here".
 *
 * Half of an order of twenty boxes of gloves received against its request, a
 * date put on a new lot of gauze, and a box nobody ordered taken in on three
 * lines at once.
 */

/** A date box's value, some days after the recording. */
const later = (now: number, days: number) => new Date(now + days * 86_400_000).toISOString().slice(0, 10);

inventoryGuide(
  '23-inventory-11-delivery',
  "the delivery's here",
  '/inventory/admin/reorder',
  async ({ page, shot, open, top, ring, beat, type, hub }) => {
    const dialog = page.getByRole('dialog');
    const requests = page.getByRole('heading', {
      name: 'Reorder Requests',
      level: 2,
    });
    const gloves = page.getByRole('row', { name: /Exam Gloves, Extra Large/ });
    const now = await page.evaluate(() => Date.now());

    await top(requests);
    await shot('hook', async () => {
      await beat(3);
      await centre(page, gloves);
      await ring(gloves.getByRole('cell', { name: /^Qty/ }));
    });
    const received = dialog.getByRole('spinbutton', {
      name: 'Quantity received',
    });
    await shot('receive', async () => {
      await beat(1);
      await tap(page, gloves.getByRole('button', { name: 'Receive stock' }));
      await dialog.waitFor();
      await beat(1);
      await ring(received);
      await beat(1);
      await ring(null);
      await type(dialog.getByRole('textbox', { name: 'Storage location' }), 'Bottom Shelf');
      await type(dialog.getByRole('textbox', { name: 'Lot number' }), 'XG-2081');
    });
    await shot(
      'half',
      async () => {
        await type(received, '10');
        await ring(received);
        await beat(0.6);
        await tap(page, dialog.getByRole('button', { name: 'Receive stock' }));
        await dialog.waitFor({ state: 'hidden' });
        await settle(page);
        await centre(page, gloves);
        await ring(gloves.getByRole('cell', { name: /^Qty/ }));
      },
      async () => {
        await open('/medical-supplies');
        await page.getByRole('tab', { name: 'All supplies' }).click();
        const gauze = page.getByRole('row', { name: /Hemostatic Gauze/ });
        await gauze.waitFor();
        await centre(page, gauze);
      }
    );
    await shot(
      'date',
      async () => {
        await beat(4);
        await tap(page, page.getByRole('button', { name: 'Lots for Hemostatic Gauze' }));
        await dialog.waitFor();
        await tap(page, dialog.getByRole('button', { name: 'Edit lot HG-3410' }));
        const expires = dialog.getByLabel(/^Expiration date for lot/);
        await expires.fill(later(now, 720));
        await ring(expires);
        await beat(1);
        await tap(page, dialog.getByRole('button', { name: /^Save/ }).first());
        await settle(page);
      },
      async () => {
        await open('/inventory/admin/items');
        await top(page.getByRole('heading', { name: 'Inventory Items', exact: true }));
      }
    );
    await shot('lines', async () => {
      await beat(2);
      await tap(page, page.getByRole('button', { name: 'Receive Stock' }));
      await dialog.waitFor();
      const line = (n: number) => dialog.getByRole('listitem').filter({ hasText: `Line ${n}` });
      for (const [n, name, lot, days, count] of [
        [1, 'Exam Gloves, Medium', 'MG-1174', 700, '10'],
        [2, 'AA Batteries', 'AB-0650', 1500, '12'],
        [3, 'Meter Batteries', 'MB-3312', 900, '6'],
      ] as const) {
        if (n > 1) await tap(page, dialog.getByRole('button', { name: 'Add line' }));
        const search = line(n).getByRole('textbox', { name: 'Item' });
        await type(search, name);
        await tap(page, dialog.getByRole('option', { name }).or(dialog.getByRole('button', { name })).first());
        await type(line(n).getByRole('textbox', { name: 'Lot #' }), lot);
        await line(n).getByLabel('Expiration').fill(later(now, days));
        await type(line(n).getByRole('spinbutton', { name: 'Quantity' }), count);
      }
    });
    await shot(
      'together',
      async () => {
        const save = dialog.getByRole('button', { name: 'Receive 3 lots' });
        await ring(save);
        await beat(3);
        await tap(page, save);
        await dialog.waitFor({ state: 'hidden' });
      },
      () => hub('/inventory/admin/reorder', requests)
    );
    await shot(
      'once',
      async () => {
        await centre(page, gloves);
        await ring(gloves.getByRole('button', { name: 'Receive stock' }));
      },
      () => open('/inventory/storage-areas')
    );
    await shot('front', async () => {
      await tap(page, page.getByRole('button', { name: 'Expand Rack A' }));
      await ring(page.getByText('Bottom Shelf', { exact: true }));
    });
  },
  // A lot received against a request, which lands with no expiration date.
  async (call) => {
    const { items } = await call<{ items: { id: string; name: string }[] }>('GET', '/medical-supplies/items?limit=100');
    const gauze = items.find((row) => row.name === 'Hemostatic Gauze');
    if (!gauze) throw new Error('no Hemostatic Gauze; seed the storeroom first');
    await call('POST', `/medical-supplies/items/${gauze.id}/lots`, {
      lot_number: 'HG-3410',
      quantity: 10,
      idempotency_key: 'episode-11-gauze',
    });
  }
);
