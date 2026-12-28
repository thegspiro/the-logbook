import { centre, choose, settle, tap } from '../../lib/recorder';
import { quartermasterGuide } from '../../lib/quartermaster';

/**
 * The Quartermaster's Guide, Episode 10 — "Taking Gear Back".
 *
 * A coat and two pairs of gloves with a notice, a helmet without one, and
 * where a good coat and a cracked helmet end up.
 */
quartermasterGuide(
  '22-quartermaster-10-back',
  'taking gear back',
  '/inventory/admin/returns',
  async ({ page, shot, ring, beat, type, scan, hub, member, item }) => {
    const dialog = page.getByRole('dialog').last();
    const receive = async (name: RegExp) => {
      await tap(page, page.getByRole('button', { name }));
      await dialog.waitFor();
    };
    const seen = dialog.getByRole('combobox', { name: /Observed condition/ });
    const done = async () => {
      await tap(page, dialog.getByRole('button', { name: 'Receive item' }));
      await dialog.waitFor({ state: 'hidden' });
      await settle(page);
    };

    await hub('/inventory/admin/returns', page.getByRole('heading', { name: 'Return Requests', level: 2 }));
    await shot('hook', () => beat(1));
    await shot('notice', async () => {
      const coat = page
        .getByRole('heading', { name: 'Turnout Coat 3', level: 4 })
        .locator('xpath=ancestor::*[.//button][1]');
      await centre(page, coat);
      await ring(coat);
    });
    await shot('see', async () => {
      await receive(/^Receive Turnout Coat 3/);
      await choose(page, seen, 'good');
      await ring(seen);
      await beat(3);
      await ring(null);
      await scan(dialog.getByRole('textbox', { name: /Scanned barcode/ }), 'OFD-1017');
      // The scan's Enter may already have sent it.
      if (await dialog.isVisible()) await done();
    });
    await shot(
      'counted',
      async () => {
        await receive(/^Receive Work Gloves/);
        await choose(page, seen, 'good');
        await type(dialog.getByRole('spinbutton', { name: /Quantity/ }), '2');
        await done();
      },
      () => member('Ben Harlow')
    );
    const helmet = dialog.getByRole('checkbox', {
      name: /^Return Structural Helmet 2/,
    });
    await shot('nonotice', async () => {
      await beat(1.5);
      await tap(page, page.getByRole('button', { name: 'Take back gear from Ben Harlow' }));
      await dialog.waitFor();
      await beat(4);
      await tap(page, helmet);
    });
    await shot(
      'slow',
      async () => {
        const condition = dialog.getByRole('combobox', {
          name: 'Return condition for Structural Helmet 2',
        });
        await beat(1);
        await ring(condition);
        await beat(3.5);
        await choose(page, condition, 'fair');
        await beat(1);
        await ring(null);
        await tap(page, dialog.getByRole('button', { name: 'Return 1 Item' }));
        await settle(page);
      },
      () => item('Turnout Coat 3')
    );
    await shot(
      'shelf',
      () => ring(page.getByRole('main').getByText('Available', { exact: true }).first()),
      () => item('Structural Helmet 4')
    );
    await shot('held', () => ring(page.getByRole('main').getByText('In Maintenance', { exact: true }).first()));
    await shot('trust', () => beat(1));
  }
);
