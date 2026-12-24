import { centre, choose, settle, tap } from '../../lib/recorder';
import { quartermasterGuide } from '../../lib/quartermaster';

/**
 * The Quartermaster's Guide, Episode 11 — "Damaged, Lost and Who Pays".
 *
 * A crushed flashlight received, a bleached shirt charged for, and a lost
 * flashlight and a lost loaner radio taken off two people's records.
 */
quartermasterGuide(
  '22-quartermaster-11-damaged',
  'damaged, lost and who pays',
  '/inventory/admin/returns',
  async ({ page, shot, top, ring, beat, type, scan, hub, item, find, open }) => {
    const dialog = page.getByRole('dialog').last();
    const seen = dialog.getByRole('combobox', { name: /Observed condition/ });
    const next = dialog.getByRole('combobox', { name: 'Safety follow-up' });
    const receive = async (name: RegExp) => {
      await tap(page, page.getByRole('button', { name }));
      await dialog.waitFor();
      await choose(page, seen, 'damaged');
      await next.waitFor();
    };
    const send = async () => {
      await tap(page, dialog.getByRole('button', { name: 'Receive item' }));
      await dialog.waitFor({ state: 'hidden' });
      await settle(page);
    };
    const markLost = async (name: string) => {
      await tap(page, page.getByRole('checkbox', { name: `Select ${name}` }));
      await tap(page, page.getByRole('button', { name: 'Change Status', exact: true }).first());
      await dialog.waitFor();
      await choose(page, dialog.getByRole('combobox', { name: 'New status' }), 'lost');
      await beat(0.8);
      await tap(page, dialog.getByRole('button', { name: 'Apply' }));
      await dialog.waitFor({ state: 'hidden' });
      await settle(page);
    };

    await hub('/inventory/admin/returns', page.getByRole('heading', { name: 'Return Requests', level: 2 }));
    await shot('hook', async () => {
      await ring(
        page.getByRole('heading', { name: 'Flashlight 4', level: 4 }).locator('xpath=ancestor::*[.//button][1]')
      );
    });
    await shot('damaged', async () => {
      await receive(/^Receive Flashlight 4/);
      await ring(next);
      await beat(6);
      await ring(null);
      await scan(dialog.getByRole('textbox', { name: /Scanned barcode/ }), 'OFD-1404');
      if (await dialog.isVisible()) await send();
    });
    await shot(
      'charge',
      async () => {
        await beat(1);
        await receive(/^Receive Duty Shirt/);
        await type(dialog.getByRole('spinbutton', { name: /Quantity/ }), '1');
        await choose(page, next, 'charge_review');
        await ring(next);
        await beat(1.5);
        await ring(null);
        await send();
      },
      () => hub('/inventory/admin/charges', page.getByRole('heading', { name: 'Charge Management', level: 2 }))
    );
    const row = page.getByRole('row', { name: /Ben Harlow/ });
    await shot('decide', async () => {
      await ring(row);
      await beat(1);
      await ring(null);
      await tap(page, row.getByRole('button', { name: 'Charge' }));
      const amount = dialog.getByRole('spinbutton', { name: /Charge Amount/ });
      await amount.waitFor();
      await ring(amount);
      await beat(3);
      await ring(dialog.getByText(/waive the charge instead/));
    });
    await shot('fix', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Apply Charge' }));
      await dialog.waitFor({ state: 'hidden' });
      await settle(page);
      await ring(row.getByRole('button', { name: 'Reverse charge' }));
    });
    await shot(
      'bill',
      async () => {
        await ring(row);
        await beat(1);
      },
      () => item('Flashlight 5')
    );
    await shot(
      'lost',
      async () => {
        await beat(3);
        const holder = page.getByRole('heading', {
          name: 'Assignment',
          exact: true,
        });
        await top(holder, 300);
        await tap(page, page.getByRole('button', { name: 'Unassign', exact: true }));
        await dialog.waitFor();
        await tap(page, dialog.getByRole('radio', { name: 'Good' }));
        await type(dialog.getByRole('textbox', { name: /Return notes/ }), 'Lost at the picnic. Not returned.');
        await tap(page, dialog.getByRole('button', { name: 'Unassign and record return' }));
        await dialog.waitFor({ state: 'hidden' });
        await settle(page);
      },
      () => find('Flashlight 5')
    );
    await shot(
      'status',
      () => markLost('Flashlight 5'),
      () => open('/inventory/checkouts')
    );
    await shot(
      'loan',
      async () => {
        await beat(2);
        await tap(page, page.getByRole('row', { name: /Loaner Radio 4/ }).getByRole('button', { name: /Check In/ }));
        await dialog.waitFor();
        const notes = dialog.getByRole('textbox', { name: /Damage Notes/ });
        await type(notes, 'Lost, not returned.');
        await ring(notes);
        await beat(1.5);
        await ring(null);
        await tap(page, dialog.getByRole('button', { name: 'Check In' }));
        await dialog.waitFor({ state: 'hidden' });
        await settle(page);
      },
      () => find('Loaner Radio 4')
    );
    await shot(
      'loanlost',
      () => markLost('Loaner Radio 4'),
      async () => {
        await find('');
        await page.getByRole('combobox', { name: 'Filter by status' }).selectOption({ label: 'Lost' });
        await settle(page);
        await centre(page, page.getByRole('row', { name: /Flashlight 5/ }));
      }
    );
    await shot('off', async () => {
      await beat(1);
      await ring(page.getByRole('row', { name: /Flashlight 5/ }));
    });
    await shot('today', () => ring(page.getByRole('row', { name: /Loaner Radio 4/ })));
  }
);
