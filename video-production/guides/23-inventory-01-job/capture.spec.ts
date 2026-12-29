import { centre, tap } from '../../lib/recorder';
import { inventoryGuide, lowStockEmail } from '../../lib/inventory';

/**
 * The Inventory Manager's Guide, Episode 1 — "Your Job in the Storeroom".
 *
 * The hub from the top: the headline figures, the area cards, and the list
 * that says what is waiting. Then the low-stock email in the quartermaster's
 * inbox, since a department's own position is not sent it.
 */

inventoryGuide(
  '23-inventory-01-job',
  'your job in the storeroom',
  '/inventory/admin',
  async ({ page, shot, open, top, ring, beat, inbox, hub }) => {
    const waiting = page.getByRole('heading', { name: 'Waiting for action' });
    const figures = page.getByRole('list', { name: 'Headline metrics' });
    const figure = (label: string) => figures.getByRole('listitem').filter({ hasText: label });
    const area = (name: string) => page.getByRole('tab', { name });

    await waiting.waitFor();
    await shot('hook', async () => {
      await beat(10);
      await ring(figure('Items tracked'));
    });
    await shot('page', async () => {
      for (const label of ['Items tracked', 'Issued to members', 'Out for repair', 'Needs attention']) {
        await ring(figure(label));
        await beat(0.9);
      }
    });
    await shot(
      'areas',
      async () => {
        await beat(3.5);
        await tap(page, area('Catalog'));
        await page.getByRole('heading', { name: 'Inventory Items', exact: true }).waitFor();
        await beat(2);
        await ring(area('Readiness & Compliance'));
        await beat(2.5);
        await ring(area('Setup & Tools'));
      },
      () => hub('/inventory/admin', waiting)
    );
    await shot(
      'action',
      async () => {
        await ring(waiting);
        await beat(3.5);
        await ring(page.getByText('Overdue purchase delivery').first());
        await beat(4);
        await ring(
          page
            .getByRole('button', { name: 'Receive', exact: true })
            .or(page.getByRole('link', { name: 'Receive', exact: true }))
            .first()
        );
      },
      () => open('/inventory/admin/quartermaster')
    );
    await shot(
      'split',
      async () => {
        await beat(4);
        await ring(page.getByRole('heading', { name: 'Quartermaster', level: 1 }));
      },
      () => open('/inventory/admin')
    );
    await shot(
      'agree',
      async () => {
        await beat(1.5);
        await ring(area('Catalog'));
      },
      () => inbox('Luis Ortega, Quartermaster', lowStockEmail)
    );
    await shot(
      'email',
      () => beat(4),
      () => hub('/inventory/admin', waiting)
    );
    await shot('ask', async () => {
      const low = page.getByText('Batteries', { exact: true }).first();
      await centre(page, low);
      await ring(low);
    });
    await shot('next', async () => {
      await top(area('Overview'), 200);
      await ring(area('Setup & Tools'));
    });
  }
);
