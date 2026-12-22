import { centre, choose, settle, tap } from '../../lib/recorder';
import { inventoryGuide } from '../../lib/inventory';

/**
 * The Inventory Manager's Guide, Episode 5 — "Bring In the Old Spreadsheet".
 *
 * Twelve rows checked before any is saved: one with no name, one serial
 * number used twice and one category that is not on file. Then a short list is
 * pasted straight onto the items list.
 */

const HEADER = 'Name,Category,Serial Number,Quantity';
const ROWS = [
  'Pager 1,Radios & Pagers,PG-2201,1',
  'Pager 2,Radios & Pagers,PG-2202,1',
  'Pager 3,Radios & Pagers,PG-2203,1',
  'Pager 4,Radios & Pagers,PG-2204,1',
  'Pager 5,Radios & Pagers,PG-2204,1',
  'Pager Charger,Radios & Pagers,PC-0117,1',
  'Radio Charger,Radios & Pagers,RC-0310,1',
  'Traffic Cones,Station Supplies,,24',
  'Road Flares,Station Supplies,,72',
  'Salvage Covers,Station Supplies,,8',
  ',Station Supplies,,5',
  'Wildland Helmet,Helmet,WH-0901,1',
];

const OLD_SPREADSHEET = {
  name: 'Inventory FINAL v3.csv',
  mimeType: 'text/csv',
  buffer: Buffer.from(`${[HEADER, ...ROWS].join('\n')}\n`),
};

const SHORT_LIST = [
  'Trash Bags | 20 | boxes',
  'Paper Towels | 20 | boxes',
  'Dish Soap | 6 | bottles',
  'Salvage Covers | 8',
  'Traffic Cones | 24',
  'Road Flares | 72',
  'Rope Bags | 5',
  'Caution Tape',
];

inventoryGuide(
  '23-inventory-05-import',
  'bring in the old spreadsheet',
  '/inventory/import',
  async ({ page, shot, open, top, ring, beat, type }) => {
    const file = page.locator('input[type="file"]');
    const result = page.getByText(/rows? will import/i).first();

    await shot('hook', () => beat(4));
    await shot('template', async () => {
      await beat(1.5);
      await ring(page.getByRole('button', { name: 'Download CSV Template' }));
      await beat(3);
      await ring(page.getByText(/Fill in your inventory items/));
    });
    await shot('check', async () => {
      await tap(page, page.getByText('Choose a CSV file'));
      await file.setInputFiles(OLD_SPREADSHEET);
      await result.waitFor();
      await settle(page);
      await top(result, 160);
      await ring(result);
    });
    await shot('why', async () => {
      await ring(page.getByText(/^Row 12: /));
      await beat(1.5);
      await ring(page.getByText(/PG-2204/).last());
    });
    await shot(
      'warning',
      async () => {
        const warning = page.getByText(/Category 'Helmet' not found/);
        await centre(page, warning);
        await ring(warning);
      },
      async () => {
        await open('/inventory/admin/items');
        await top(page.getByRole('heading', { name: 'Inventory Items', exact: true }));
      }
    );
    const dialog = page.getByRole('dialog');
    await shot('several', async () => {
      await beat(1.5);
      await tap(page, page.getByRole('button', { name: 'Add Several' }));
      await dialog.waitFor();
      await type(dialog.getByRole('textbox', { name: 'One item per line' }), SHORT_LIST.join('\n'));
    });
    await shot('double', async () => {
      await choose(page, dialog.getByRole('combobox', { name: 'Category' }), {
        label: 'Station Supplies',
      });
      const skipped = dialog.getByText(/already/i).last();
      await centre(page, skipped);
      await ring(skipped);
    });
  }
);
