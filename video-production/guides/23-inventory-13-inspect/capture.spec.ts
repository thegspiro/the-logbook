import { centre, choose, settle, tap } from '../../lib/recorder';
import { inventoryGuide } from '../../lib/inventory';

/**
 * The Inventory Manager's Guide, Episode 13 — "Inspections and Repairs".
 *
 * A new gas meter's first inspection, a chainsaw back from the shop, and the
 * dates on a turnout coat that is close to retirement.
 */

inventoryGuide(
  '23-inventory-13-inspect',
  'inspections and repairs',
  '/inventory/admin/maintenance',
  async ({ page, shot, top, ring, beat, type, hub, item }) => {
    const dialog = page.getByRole('dialog');
    const heading = page.getByRole('heading', {
      name: 'Maintenance & Inspections',
    });
    const never = page.getByRole('button', { name: /^Never Inspected/ });

    await top(heading);
    await shot('hook', async () => {
      await beat(2);
      await ring(page.getByRole('row', { name: /Gas Meter 2/ }));
    });
    await shot('never', async () => {
      await beat(1.5);
      await tap(page, never);
      await top(never);
      await beat(2);
      await ring(page.getByText(/have no inspection on record/));
    });
    await shot('pass', async () => {
      await tap(page, page.getByRole('row', { name: /Gas Meter 3/ }).getByRole('button', { name: 'Log Maintenance' }));
      await tap(page, dialog.getByRole('button', { name: 'Record inspection' }));
      await type(dialog.getByRole('textbox', { name: /Task Description/ }), 'Bump test and calibration');
      await tap(page, dialog.getByRole('radio', { name: 'pass' }));
    });
    await shot(
      'fail',
      async () => {
        await tap(page, dialog.getByRole('radio', { name: 'fail' }));
        await ring(dialog.getByRole('status'));
        await beat(2.5);
        await ring(null);
        await tap(page, dialog.getByRole('radio', { name: 'pass' }));
        await tap(page, dialog.getByRole('button', { name: 'Save Record' }));
        await dialog.waitFor({ state: 'hidden' });
        await settle(page);
        await top(never);
      },
      async () => {
        await hub('/inventory/admin/maintenance', heading);
        await never.click();
        await settle(page);
        await top(never);
      }
    );
    await shot('repair', async () => {
      await tap(page, page.getByRole('row', { name: /Chainsaw 2/ }).getByRole('button', { name: 'Log Maintenance' }));
      await ring(dialog.getByRole('button', { name: 'Open repair' }));
      await beat(1.5);
      await ring(null);
      await tap(page, dialog.getByRole('button', { name: 'Complete work' }));
      await type(dialog.getByRole('textbox', { name: /Performed Work/ }), 'New pull cord and spring');
      await type(dialog.getByRole('textbox', { name: /Technician/ }), 'Oakville Small Engine');
      await choose(page, dialog.getByRole('combobox', { name: /Condition After Work/ }), { label: 'Good' });
      await type(dialog.getByRole('spinbutton', { name: 'Cost ($)' }), '65');
    });
    await shot('return', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Save Record' }));
      const back = page.getByRole('button', { name: 'Return to service' });
      await back.waitFor();
      await ring(back);
    });
    await shot(
      'august',
      async () => {
        await tap(page, page.getByRole('button', { name: 'Return to service' }));
        await dialog.waitFor({ state: 'hidden' });
        await tap(page, page.getByRole('button', { name: /^Due Items/ }));
        await ring(page.getByRole('row', { name: /Turnout Coat 6/ }));
      },
      () => item('Turnout Coat 6')
    );
    const life = page.getByRole('heading', { name: 'Lifecycle' });
    await shot('turnout', async () => {
      await beat(1);
      await tap(page, page.getByRole('button', { name: 'NFPA Compliance' }));
      await life.waitFor();
      await centre(page, life);
      await ring(page.getByText('Manufacture Date').locator('xpath=..'));
      await beat(2);
      await ring(page.getByText('Expected Retirement').locator('xpath=..'));
    });
    await shot(
      'exposure',
      async () => {
        await tap(page, page.getByRole('button', { name: 'Exposures' }));
        await tap(page, page.getByRole('button', { name: /Add Exposure/ }));
      },
      async () => {
        await item('Turnout Coat 6');
        await page.getByRole('button', { name: 'NFPA Compliance' }).click();
        await centre(page, life);
      }
    );
    await shot('money', () => ring(page.getByText('Expected Retirement').locator('xpath=..')));
  }
);
