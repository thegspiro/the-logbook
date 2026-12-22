import { centre, choose, settle, tap } from '../../lib/recorder';
import { inventoryGuide } from '../../lib/inventory';

/**
 * The Inventory Manager's Guide, Episode 12 — "Expiry Dates, Trucks and Recalls".
 *
 * What is running out of date on the trucks, the medical supplies page that
 * shows shelf and trucks together, and a recalled lot of saline found on the
 * shelf and on both rigs.
 */

inventoryGuide(
  '23-inventory-12-expiry',
  'expiry dates, trucks and recalls',
  '/inventory/admin/checklists/supply',
  async ({ page, shot, open, top, ring, beat, type }) => {
    const heading = page.getByRole('heading', {
      name: 'Expiring on Apparatus',
    });
    const card = (name: string) =>
      page.getByText(name, { exact: true }).locator('xpath=ancestor::*[contains(@class,"card") or self::li][1]');

    await top(heading);
    await shot('hook', async () => {
      await beat(2);
      await tap(page, page.getByRole('button', { name: '90d' }));
      await settle(page);
      await top(heading);
    });
    await shot('trucks', async () => {
      await beat(4);
      await ring(card('Non-rebreather masks'));
    });
    await shot(
      'unlinked',
      async () => {
        await beat(1);
        await ring(page.getByText('Not linked to inventory'));
      },
      () => open('/medical-supplies')
    );
    await shot('shelf', async () => {
      await beat(1);
      await ring(page.getByRole('tab', { name: 'Expiring stock' }));
      await beat(3);
      await choose(page, page.getByRole('combobox', { name: 'Look ahead' }), {
        label: '90 days',
      });
      await settle(page);
    });
    await shot('officer', () => beat(1));
    await shot('lot', async () => {
      await beat(4);
      await type(page.getByRole('searchbox', { name: 'Find a lot' }), 'NS-4471');
      await tap(page, page.getByRole('button', { name: 'Find', exact: true }));
      const found = page.getByText(/16 units in 3 places/);
      await found.waitFor();
      await ring(found);
    });
    const dialog = page.getByRole('dialog');
    await shot('recall', async () => {
      await tap(
        page,
        page.getByRole('button', {
          name: 'Recall lot NS-4471 of Normal Saline, 1000 mL',
        })
      );
      await dialog.waitFor();
      await type(dialog.getByRole('textbox').first(), 'Manufacturer recall letter, Dec 18');
      await tap(page, dialog.getByRole('button', { name: /^Recall/ }));
      await dialog.waitFor({ state: 'hidden' });
      await settle(page);
    });
    await shot('pull', async () => {
      const panel = page.getByRole('region', { name: 'Recalled lots' });
      await centre(page, panel);
      await beat(1);
      await ring(panel.getByRole('cell', { name: /on trucks/ }));
    });
  }
);
