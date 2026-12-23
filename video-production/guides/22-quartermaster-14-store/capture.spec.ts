import { choose, settle, tap } from '../../lib/recorder';
import { quartermasterGuide } from '../../lib/quartermaster';

/**
 * The Quartermaster's Guide, Episode 14 — "The Department Store, Where It Fits".
 *
 * Issued gear beside a hoodie order, then one order window closed, tallied and
 * handed out. A signpost to the store's own guide, not a second one.
 */
quartermasterGuide(
  '22-quartermaster-14-store',
  'the department store',
  '/inventory/admin/store',
  async ({ page, shot, top, ring, beat, open, member }) => {
    const main = page.getByRole('main');
    const dialog = page.getByRole('dialog').last();
    const order = (who: string) => main.getByRole('listitem').filter({ hasText: who });

    await shot(
      'hook',
      () => beat(1),
      async () => {
        await member('Grace');
        await page.getByRole('button', { name: 'Show items assigned to Grace Tanaka' }).click();
        await page.getByText(/Issued Items/).waitFor();
      }
    );
    await shot(
      'apart',
      () => beat(1),
      () => open('/inventory/admin/store?tab=orders')
    );
    await shot(
      'theirs',
      async () => {
        await top(order('Grace Tanaka').first(), 400);
        await ring(order('Grace Tanaka').first());
      },
      () => open('/inventory/admin/store?tab=windows')
    );
    await shot('window', async () => {
      await beat(4);
      await tap(page, main.getByRole('button', { name: 'Close ordering' }));
      await dialog.waitFor();
      await tap(page, dialog.getByRole('button', { name: 'Close ordering' }));
      await main.getByText('Closed', { exact: true }).waitFor();
    });
    await shot(
      'tally',
      async () => {
        await tap(page, main.getByRole('button', { name: 'Tally' }));
        await dialog.waitFor();
        await settle(page);
      },
      () => open('/inventory/admin/store?tab=orders')
    );
    await shot('ready', async () => {
      for (const who of ['Sam Reyes', 'Grace Tanaka']) {
        await tap(page, order(who).getByRole('checkbox').first());
      }
      await choose(page, main.getByRole('combobox', { name: /status/i }).last(), { label: 'Ready for pickup' });
      await tap(page, main.getByRole('button', { name: 'Set status' }));
      await settle(page);
    });
    await shot(
      'paid',
      async () => {
        await beat(4);
        await tap(page, order('Devon Park').getByRole('button', { name: /^Mark .* paid$/ }));
        await settle(page);
        await ring(order('Luis Ortega').first());
      },
      () => open('/inventory/admin/store')
    );
    await shot('more', () => beat(1));
  }
);
