import { expect, type Locator } from '@playwright/test';

import { centre, choose, tap } from '../../lib/recorder';
import { inventoryGuide } from '../../lib/inventory';

/**
 * The Inventory Manager's Guide, Episode 4 — "One Shirt, Sixteen Sizes".
 *
 * One polo turned into sixteen counted items, the size and color grid of a
 * shirt the department already stocks, and a 3XL added later.
 */

inventoryGuide(
  '23-inventory-04-sizes',
  'one shirt, sixteen sizes',
  '/inventory/admin/items',
  async ({ page, shot, ring, beat, type, hub, open, top }) => {
    const dialog = page.getByRole('dialog');
    const items = page.getByRole('heading', {
      name: 'Inventory Items',
      exact: true,
    });
    const generate = dialog.getByRole('switch', {
      name: 'Generate Sizes & Styles',
    });
    const pick = (name: string): Locator => dialog.getByRole('button', { name, exact: true });
    const create = dialog.getByRole('button', { name: /^Create \d+ Items?$/ });
    const preview = dialog.getByText(/items? will be created/);
    const start = async () => {
      await tap(page, page.getByRole('button', { name: 'Add Item' }));
      await dialog.waitFor();
      await type(dialog.getByRole('textbox', { name: 'Name' }), 'Uniform Polo Shirt');
      await choose(page, dialog.getByRole('combobox', { name: 'Category' }), {
        label: 'Station Uniforms',
      });
    };

    await top(items);
    await shot('hook', () => beat(6));
    await shot('name', async () => {
      await start();
      await beat(1);
      await tap(page, generate);
    });
    await shot('pick', async () => {
      for (const size of ['S', 'M', 'L', 'XL']) await tap(page, pick(size));
      await tap(page, pick('Short Sleeve'));
      await tap(page, pick('Long Sleeve'));
      await type(dialog.getByRole('textbox', { name: 'Colors' }), 'Navy, White');
    });
    await shot(
      'count',
      async () => {
        await expect(create).toHaveText('Create 16 Items');
        await centre(page, preview);
        await ring(preview);
        await beat(8);
        await tap(page, create);
        await dialog.waitFor({ state: 'hidden' });
      },
      () => hub('/inventory/admin/variant-groups', page.getByRole('heading', { name: 'Variant Groups' }))
    );
    await shot(
      'grid',
      async () => {
        await beat(1.5);
        await tap(page, page.getByRole('button', { name: /View.*Station T-Shirt/ }));
        await dialog.getByRole('table').waitFor();
        await beat(6);
        await ring(dialog.getByRole('row', { name: /^xl /i }).getByRole('cell').last());
      },
      async () => {
        await open('/inventory/admin/items');
        await top(items);
      }
    );
    await shot(
      'later',
      async () => {
        await start();
        await tap(page, generate);
        await tap(page, pick('3XL'));
        await tap(page, pick('Short Sleeve'));
        await type(dialog.getByRole('textbox', { name: 'Colors' }), 'Navy');
        await expect(create).toHaveText('Create 1 Item');
        await tap(page, create);
        await dialog.waitFor({ state: 'hidden' });
      },
      () => hub('/inventory/admin/variant-groups', page.getByRole('heading', { name: 'Variant Groups' }))
    );
    await shot('rename', async () => {
      await beat(0.5);
      await tap(page, page.getByRole('button', { name: /Edit.*Uniform Polo Shirt/ }));
      await dialog.waitFor();
      await ring(dialog.getByRole('textbox', { name: /Name/ }).first());
    });
  }
);
