import { expect } from '@playwright/test';

import { centre, choose, settle, tap } from '../../lib/recorder';
import { inventoryGuide } from '../../lib/inventory';

/**
 * The Inventory Manager's Guide, Episode 2 — "Set Up in the Right Order".
 *
 * A department with no inventory at all: the item form's three empty lists,
 * then the Setup Guide from its first room to its first item. Record this one
 * over the `people` stage of the demo data, before the storeroom exists.
 */

inventoryGuide(
  '23-inventory-02-setup',
  'set up in the right order',
  '/inventory/admin/items',
  async ({ page, shot, top, ring, beat, type, hub }) => {
    const dialog = page.getByRole('dialog');
    const next = page.getByRole('button', { name: 'Continue', exact: true });
    const setup = page.getByRole('heading', { name: 'Inventory Setup' });

    await top(page.getByRole('heading', { name: 'Inventory Items', exact: true }));
    await shot(
      'hook',
      async () => {
        await beat(1);
        await tap(page, page.getByRole('button', { name: 'Add Item' }).first());
        await dialog.waitFor();
        await beat(1);
        await ring(dialog.getByRole('combobox', { name: 'Category' }));
        await beat(1.5);
        const room = dialog.getByRole('combobox', { name: 'Facility / Room' });
        await centre(page, room);
        await ring(room);
        await beat(0.8);
        await ring(dialog.getByRole('combobox', { name: 'Storage Area' }));
      },
      () => hub('/inventory/admin/setup', setup)
    );
    await shot('rooms', async () => {
      await beat(3);
      const name = page.getByLabel(/^Room name/);
      for (const room of ['Gear Room', 'Apparatus Bay']) {
        await type(name, room);
        await tap(page, page.getByRole('button', { name: 'Add room' }));
        await expect(name).toHaveValue('');
      }
    });
    await shot('shelves', async () => {
      await tap(page, next);
      const room = page.getByRole('combobox', { name: 'Room' });
      await room.waitFor();
      await choose(page, room, { label: 'Gear Room' });
      const name = page.getByRole('textbox', { name: /Storage area name/ });
      for (const [area, kind] of [
        ['Rack A', 'Rack / Closet'],
        ['Supply Cabinet', 'Cabinet / Locker'],
      ] as const) {
        await type(name, area);
        await choose(page, page.getByRole('combobox', { name: 'Type' }), {
          label: kind,
        });
        await tap(page, page.getByRole('button', { name: 'Add storage area' }));
        await expect(name).toHaveValue('');
      }
    });
    await shot(
      'categories',
      async () => {
        await tap(page, next);
        await beat(4);
        for (const category of ['Turnout Gear', 'SCBA', 'Helmets', 'Radios & Pagers', 'Station Uniforms']) {
          await tap(page, page.getByRole('checkbox', { name: category }));
        }
        await beat(0.5);
        await tap(page, next);
        await page.getByRole('heading', { name: 'First items' }).waitFor();
        await settle(page);
        await top(setup);
      },
      () => hub('/inventory/admin/categories', page.getByRole('heading', { name: 'Categories', exact: true }))
    );
    await shot(
      'rules',
      async () => {
        await beat(1);
        await tap(page, page.getByRole('button', { name: /Edit.*Turnout Gear/ }));
        await dialog.waitFor();
        for (const rule of ['Requires Serial Number', 'Requires Maintenance', 'NFPA Tracking Enabled']) {
          await ring(dialog.getByText(rule, { exact: true }));
          await beat(1);
        }
      },
      async () => {
        await hub('/inventory/admin/setup', setup);
        for (let step = 0; step < 3; step += 1) {
          await next.click();
          await settle(page);
        }
      }
    );
    await shot('first', async () => {
      await choose(page, page.getByRole('combobox', { name: 'Room' }), {
        label: 'Gear Room',
      });
      await choose(page, page.getByRole('combobox', { name: 'Storage area' }), {
        label: 'Rack A',
      });
      await choose(page, page.getByRole('combobox', { name: 'Category' }), {
        label: 'Radios & Pagers',
      });
      await tap(page, page.getByRole('button', { name: 'Add an item' }));
      await dialog.waitFor();
      await beat(0.5);
      await ring(dialog.getByRole('combobox', { name: 'Category' }));
    });
    await shot('stop', async () => {
      await type(dialog.getByRole('textbox', { name: 'Name' }), 'Portable Radio 1');
      const serial = dialog.getByRole('textbox', { name: 'Serial #' });
      await centre(page, serial);
      await type(serial, 'RI37037');
      await tap(page, dialog.getByRole('button', { name: 'Create', exact: true }));
      await dialog.waitFor({ state: 'hidden' });
      await settle(page);
    });
  }
);
