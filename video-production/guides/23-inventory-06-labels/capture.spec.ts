import { centre, settle, tap } from '../../lib/recorder';
import { inventoryGuide } from '../../lib/inventory';

/**
 * The Inventory Manager's Guide, Episode 6 — "Label Everything".
 *
 * The labels still to print, the label size and barcode style, and the
 * question afterwards: did they come out right?
 */

inventoryGuide(
  '23-inventory-06-labels',
  'label everything',
  '/inventory/admin/items',
  async ({ page, shot, ring, beat, top, find }) => {
    // The browser's own print window cannot be filmed, and none is wanted.
    await page.addInitScript(() => {
      window.print = () => window.dispatchEvent(new Event('afterprint'));
    });
    await find('Portable Radio');
    await shot(
      'hook',
      async () => {
        const radio = page.getByRole('row', { name: /Portable Radio 3/ });
        await centre(page, radio);
        await beat(6);
        await ring(radio.getByRole('cell', { name: /Barcode/ }));
      },
      async () => {
        await page.getByPlaceholder('Search items...').fill('');
        await page.waitForTimeout(1200);
        await settle(page);
        await top(page.getByRole('heading', { name: 'Inventory Items', exact: true }));
      }
    );
    await shot('menu', async () => {
      await beat(0.8);
      await tap(page, page.getByRole('button', { name: 'Print Labels' }));
      await beat(4.5);
      const need = page.getByRole('link', { name: /Items that need a label/ });
      await ring(need);
      await beat(4);
      await tap(page, need);
      await page.getByRole('heading', { name: 'Print Barcode Labels' }).waitFor();
      await settle(page);
    });
    await shot('settings', async () => {
      await tap(page, page.getByRole('button', { name: 'Settings', exact: true }));
      await top(page.getByRole('heading', { name: 'Label Settings' }));
      await beat(0.8);
      await tap(page, page.getByRole('button', { name: /Rollo \/ Thermal 2/ }));
    });
    await shot('style', async () => {
      const style = page.getByRole('group', { name: 'Barcode style' });
      await centre(page, style);
      await ring(style.getByRole('button', { name: /Code 128/ }));
      await beat(3);
      await ring(style.getByRole('button', { name: /QR code/ }));
    });
    const dialog = page.getByRole('dialog');
    await shot('scale', async () => {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await beat(1);
      await tap(page, page.getByRole('button', { name: 'Print Labels', exact: true }));
      await dialog.waitFor();
      await beat(1);
      await ring(dialog.getByRole('listitem').filter({ hasText: 'Scale' }));
    });
    const question = page.getByText(/Did the labels print correctly/);
    await shot('truth', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Open print dialog' }));
      await question.waitFor();
      await centre(page, question);
      await beat(2);
      await ring(page.getByRole('button', { name: 'Not yet' }));
    });
    await shot('mark', async () => {
      await beat(0.5);
      await tap(page, page.getByRole('button', { name: /^Mark \d+ items as labelled/ }));
      await settle(page);
    });
  }
);
