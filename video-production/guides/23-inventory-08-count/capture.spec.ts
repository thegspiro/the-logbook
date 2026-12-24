import { centre, settle, tap } from '../../lib/recorder';
import { inventoryGuide } from '../../lib/inventory';

/**
 * The Inventory Manager's Guide, Episode 8 — "Count a Shelf Without Losing a Weekend".
 *
 * The middle shelf counted by scanning, with one tool that lives elsewhere,
 * then the two places a count is typed, the items nobody has handled, and the
 * audit schedule for a department that uses NFC tags.
 */

inventoryGuide(
  '23-inventory-08-count',
  'count a shelf',
  '/inventory/storage-areas',
  async ({ page, shot, open, ring, beat, type, scan, find, item, hub }) => {
    const dialog = page.getByRole('dialog');
    const box = page.getByRole('textbox', {
      name: 'Scan or type a container or item barcode',
    });

    await shot('hook', () => beat(3));
    await shot('scan', async () => {
      await beat(0.5);
      await tap(page, page.getByRole('button', { name: 'Check contents' }));
      await box.waitFor();
      await beat(1.5);
      await scan(box, 'SA-000003');
      await beat(4.5);
      for (const code of ['INV-000032', 'INV-000033', 'INV-000035', 'INV-000048', 'INV-000049']) {
        await scan(box, code);
        await beat(0.5);
      }
      await ring(page.getByText(/^\d+ of \d+ found$/));
    });
    await shot('stray', async () => {
      await scan(box, 'INV-000040');
      const stray = page.getByText(/recorded in Tool Wall/);
      await ring(stray);
      await beat(3);
      await ring(page.getByRole('button', { name: 'File it here' }));
    });
    await shot(
      'lost',
      () => ring(page.getByText(/^Not scanned yet/)),
      () => find('Exam Gloves, Medium')
    );
    await shot(
      'gloves',
      async () => {
        await beat(2);
        await tap(page, page.getByRole('button', { name: 'Edit', exact: true }).first());
        await dialog.waitFor();
        const quantity = dialog.getByRole('spinbutton', { name: 'Quantity' });
        await centre(page, quantity);
        await type(quantity, '24');
        await ring(quantity);
        await beat(0.8);
        await tap(page, dialog.getByRole('button', { name: 'Update' }));
        await dialog.waitFor({ state: 'hidden' });
      },
      () => item('AA Batteries')
    );
    await shot(
      'lots',
      async () => {
        await tap(page, page.getByRole('button', { name: 'Stock Lots' }));
        const more = page.getByRole('button', { name: 'Increase lot AB-0588' });
        await more.waitFor();
        await centre(page, more);
        await beat(1);
        await ring(more.locator('xpath=..'));
        await beat(0.5);
        await tap(page, page.getByRole('button', { name: 'Decrease lot AB-0588' }));
        await settle(page);
      },
      () =>
        hub('/inventory/admin/not-seen', page.getByRole('heading', { name: 'Items Not Seen', level: 2, exact: true }))
    );
    await shot(
      'unseen',
      async () => {
        await beat(4);
        await ring(page.getByRole('row', { name: /Never/ }).first());
      },
      () => open('/inventory/shelf-audit')
    );
    await shot('tags', async () => {
      await ring(page.getByRole('heading', { name: /Audit schedule/ }));
      await beat(6);
      await ring(page.getByRole('button', { name: 'Audit now' }).first());
    });
  },
  async (call) => {
    const areas = await call<{ id: string; name: string }[]>('GET', '/inventory/storage-areas?flat=true');
    for (const [name, audit_frequency] of [
      ['Top Shelf', 'monthly'],
      ['SCBA Cabinet', 'quarterly'],
    ] as const) {
      const area = areas.find((a) => a.name === name);
      if (!area) throw new Error(`no storage area called ${name}; seed the storeroom first`);
      await call('PUT', `/inventory/storage-areas/${area.id}/audit-schedule`, { audit_frequency });
    }
    const { items } = await call<{ items: { id: string }[] }>('GET', '/inventory/items?search=AA%20Batteries');
    await call('POST', `/inventory/items/${items[0]?.id ?? ''}/lots`, {
      lot_number: 'AB-0588',
      quantity: 6,
      idempotency_key: 'episode-8-batteries',
    });
  }
);
