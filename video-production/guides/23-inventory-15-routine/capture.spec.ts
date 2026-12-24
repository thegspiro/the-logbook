import { centre, choose, settle, tap } from '../../lib/recorder';
import { inventoryGuide } from '../../lib/inventory';

/**
 * The Inventory Manager's Guide, Episode 15 — "Your Weekly, Monthly and Yearly Routine".
 *
 * The screens of the series once more, in the order the year uses them.
 */

inventoryGuide(
  '23-inventory-15-routine',
  'your weekly, monthly and yearly routine',
  '/inventory/admin',
  async ({ page, shot, open, top, ring, beat, scan, hub, item }) => {
    const waiting = page.getByRole('heading', { name: 'Waiting for action' });
    const items = page.getByRole('heading', {
      name: 'Inventory Items',
      exact: true,
    });
    const box = page.getByRole('textbox', {
      name: 'Scan or type a container or item barcode',
    });

    await top(waiting);
    await shot(
      'week',
      async () => {
        await beat(4);
        await ring(waiting);
        await beat(2);
        await ring(
          page
            .getByRole('button', { name: 'Receive', exact: true })
            .or(page.getByRole('link', { name: 'Receive', exact: true }))
            .first()
        );
        await beat(3);
        await ring(page.getByText(/par 10/));
      },
      async () => {
        await open('/inventory/storage-areas');
        await page.getByRole('button', { name: 'Check contents' }).click();
        await box.waitFor();
      }
    );
    await shot(
      'shelf',
      async () => {
        await scan(box, 'SA-000003');
        for (const code of ['INV-000032', 'INV-000033', 'INV-000034']) await scan(box, code);
      },
      () => hub('/inventory/admin/checklists/supply', page.getByRole('heading', { name: 'Expiring on Apparatus' }))
    );
    await shot(
      'trucks',
      () => beat(1),
      () => hub('/inventory/admin/maintenance', page.getByRole('heading', { name: 'Maintenance & Inspections' }))
    );
    await shot(
      'due',
      () => ring(page.getByRole('button', { name: /^Due Items/ })),
      () => hub('/inventory/admin/items', items)
    );
    await shot('labels', async () => {
      const need = page.getByText(/items need a label/);
      await centre(page, need);
      await ring(need);
    });
    await shot(
      'export',
      async () => {
        await beat(2.5);
        await choose(page, page.getByRole('combobox', { name: 'Group by:' }), {
          label: 'Category',
        });
        await settle(page);
        await beat(1.5);
        await top(items);
        await ring(page.getByRole('button', { name: 'Export', exact: true }));
      },
      async () => {
        await item('Turnout Coat 6');
        await page.getByRole('button', { name: 'NFPA Compliance' }).click();
        await centre(page, page.getByRole('heading', { name: 'Lifecycle' }));
      }
    );
    await shot(
      'retiring',
      () => ring(page.getByText('Expected Retirement').locator('xpath=..')),
      () =>
        hub('/inventory/admin/not-seen', page.getByRole('heading', { name: 'Items Not Seen', level: 2, exact: true }))
    );
    await shot(
      'unseen',
      async () => {
        await choose(page, page.getByRole('combobox', { name: 'Not seen in' }), { label: '365 days' });
        await settle(page);
        await top(page.getByRole('heading', { name: 'Items Not Seen', level: 2, exact: true }));
      },
      () => open('/inventory/storage-areas')
    );
    await shot('keys', async () => {
      await beat(3);
      await tap(page, page.getByRole('button', { name: 'Expand Rack A' }));
      await beat(0.8);
      await tap(page, page.getByRole('button', { name: 'Show 7 items in Middle Shelf' }));
    });
    await shot('done', () => beat(1));
  }
);
