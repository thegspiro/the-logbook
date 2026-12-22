import { centre, tap } from '../../lib/recorder';
import { inventoryGuide, lowStockEmail } from '../../lib/inventory';

/**
 * The Inventory Manager's Guide, Episode 9 — "Know Before You Run Out".
 *
 * A reorder point on one item, the email it feeds, and the list behind the
 * email's link. Then the category's own threshold, which is a different
 * number, and an item whose every lot has expired.
 */

inventoryGuide(
  '23-inventory-09-low',
  'know before you run out',
  '/inventory/admin/items',
  async ({ page, shot, open, top, ring, beat, type, find, hub, inbox }) => {
    const dialog = page.getByRole('dialog');
    const point = dialog.getByRole('spinbutton', { name: 'Reorder Point' });

    await find('Exam Gloves');
    await shot('hook', async () => {
      const gloves = page.getByRole('row', { name: /Exam Gloves, Large/ });
      await centre(page, gloves);
      await beat(3);
      await ring(gloves.getByRole('cell', { name: /^Qty/ }));
    });
    await shot(
      'point',
      async () => {
        await tap(page, page.getByRole('row', { name: /Exam Gloves, Large/ }).getByRole('button', { name: 'Edit' }));
        await dialog.waitFor();
        await centre(page, point);
        await ring(point);
        await beat(10);
        await type(point, '12');
        await beat(0.7);
        await tap(page, dialog.getByRole('button', { name: 'Update' }));
        await dialog.waitFor({ state: 'hidden' });
      },
      () => inbox('Luis Ortega, Quartermaster', lowStockEmail)
    );
    await shot(
      'email',
      () => beat(2),
      async () => {
        await open('/inventory/admin/items?low_stock=true');
        await top(page.getByRole('heading', { name: 'Inventory Items', exact: true }));
      }
    );
    await shot(
      'link',
      async () => {
        await ring(page.getByText(/at or below their reorder point/).first());
        await beat(3);
        await top(page.getByRole('heading', { name: 'Available', level: 2 }));
      },
      () => hub('/inventory/admin/categories', page.getByRole('heading', { name: 'Categories', exact: true }))
    );
    await shot(
      'category',
      async () => {
        await beat(2);
        await tap(page, page.getByRole('button', { name: /Edit.*Batteries/ }));
        await dialog.waitFor();
        const threshold = dialog.getByRole('spinbutton', {
          name: 'Low Stock Threshold',
        });
        await centre(page, threshold);
        await ring(threshold);
      },
      async () => {
        await hub('/inventory/admin', page.getByRole('heading', { name: 'Waiting for action' }));
        await page.getByText(/par 10/).scrollIntoViewIfNeeded();
      }
    );
    await shot(
      'both',
      async () => {
        await ring(page.getByText(/par 10/));
        await beat(2);
      },
      async () => {
        await open('/medical-supplies');
        await page.getByRole('tab', { name: 'All supplies' }).click();
      }
    );
    await shot('expired', async () => {
      const row = page.getByRole('row', { name: /Trauma Dressing/ });
      await centre(page, row);
      await ring(row.getByRole('cell', { name: /^On hand/ }));
    });
  }
);
