import { centre, settle, tap } from '../../lib/recorder';
import { quartermasterGuide } from '../../lib/quartermaster';

/**
 * The Quartermaster's Guide, Episode 2 — "The Three Ways Gear Goes Out".
 *
 * A coat that is assigned, a radio on loan and gloves that are counted, then
 * one member's record holding all three.
 */
quartermasterGuide(
  '22-quartermaster-02-ways',
  'the three ways gear goes out',
  '/inventory/admin/items',
  async ({ page, shot, top, ring, beat, type, item, open, find, pool, poolCard, member }) => {
    const dialog = page.getByRole('dialog');

    await find('Turnout Coat');
    await shot(
      'hook',
      async () => {
        await beat(1);
        await top(page.getByRole('row', { name: /Turnout Coat/ }).first(), 160);
      },
      () => item('Turnout Coat 2')
    );
    await shot(
      'assignment',
      async () => {
        await beat(2);
        const holder = page.getByRole('heading', {
          name: 'Assignment',
          exact: true,
        });
        await top(holder, 300);
        await ring(holder.locator('xpath=..'));
      },
      () => open('/inventory/checkouts')
    );
    await shot(
      'loan',
      async () => {
        await beat(3.5);
        await ring(page.getByRole('row', { name: /Loaner Radio 1/ }));
      },
      () => pool('Work Gloves')
    );
    const large = poolCard('Work Gloves', 'L');
    await shot('issuance', async () => {
      await top(large, 200);
      await beat(2);
      await ring(large);
    });
    await shot(
      'count',
      async () => {
        await tap(page, large.getByRole('button', { name: /^Issue / }));
        await dialog.waitFor();
        await type(dialog.getByRole('textbox', { name: 'Member' }), 'Jordan');
        await tap(page, dialog.getByText('Jordan Blake').first());
        await dialog.getByRole('spinbutton', { name: /Quantity/ }).fill('2');
        await tap(page, dialog.getByRole('button', { name: 'Issue', exact: true }));
        await dialog.waitFor({ state: 'hidden' });
        await settle(page);
        await ring(large);
      },
      () => member('Grace Tanaka')
    );
    await shot('together', async () => {
      await beat(3);
      for (const held of ['On loan', 'Assigned to keep', 'Issued from stock']) {
        const list = page.getByRole('region', { name: held });
        await centre(page, list);
        await ring(list);
        await beat(1.2);
      }
    });
    await shot('choose', async () => {
      await beat(2);
      await ring(page.getByRole('region', { name: 'Issued from stock' }));
      await beat(3);
      await ring(page.getByRole('region', { name: 'Assigned to keep' }));
    });
  }
);
