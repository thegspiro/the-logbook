import { choose, settle, tap } from '../../lib/recorder';
import { quartermasterGuide } from '../../lib/quartermaster';

/**
 * The Quartermaster's Guide, Episode 8 — "Set Fair Limits".
 *
 * Three shirts a year for everybody, five for a captain, and one more for Sam,
 * who is already at three. The department's own limit is removed before filming.
 */
quartermasterGuide(
  '22-quartermaster-08-limits',
  'set fair limits',
  '/inventory/admin/allowances',
  async ({ page, shot, ring, beat, type, hub, pool, poolCard }) => {
    const dialog = page.getByRole('dialog').last();
    const make = async (who: string, most: string) => {
      await tap(page, page.getByRole('button', { name: 'New Allowance' }).first());
      await dialog.waitFor();
      await choose(page, dialog.getByRole('combobox', { name: 'Category' }), {
        label: 'Uniform Shirts',
      });
      await choose(page, dialog.getByRole('combobox', { name: 'Applies To' }), {
        label: who,
      });
      await type(dialog.getByRole('spinbutton', { name: 'Max Quantity' }), most);
      await choose(page, dialog.getByRole('combobox', { name: 'Period' }), {
        label: 'Per Year',
      });
    };
    const create = async () => {
      await tap(page, dialog.getByRole('button', { name: 'Create' }));
      await dialog.waitFor({ state: 'hidden' });
      await settle(page);
    };

    await hub('/inventory/admin/allowances', page.getByRole('heading', { name: 'Issuance Allowances', level: 2 }));
    await shot('hook', () => beat(1));
    await shot('rule', () => make('All members', '3'));
    await shot('says', async () => {
      await create();
      await ring(page.getByText(/^All members/).locator('xpath=..'));
    });
    await shot('position', async () => {
      await make('Captain', '5');
      await create();
      await ring(page.getByText(/^Captain/).locator('xpath=..'));
    });
    await shot(
      'none',
      () => beat(1),
      () => pool('Duty Shirt')
    );
    await shot('anyway', async () => {
      await beat(5);
      await tap(page, poolCard('Duty Shirt', 'L').getByRole('button', { name: /^Issue / }));
      await type(dialog.getByRole('textbox', { name: 'Member' }), 'Sam');
      await tap(page, dialog.getByText('Sam Reyes').first());
      const door = dialog.getByRole('checkbox', { name: 'Override allowance' });
      await door.waitFor();
      await beat(1);
      await tap(page, door);
      await type(dialog.getByRole('textbox', { name: /Reason/ }), 'Torn at the Mill Street fire.');
    });
    await shot('fair', async () => {
      await ring(dialog.getByRole('textbox', { name: /Reason/ }));
      await beat(3);
      await ring(null);
      await tap(page, dialog.getByRole('button', { name: 'Issue', exact: true }));
      await dialog.waitFor({ state: 'hidden' });
      await settle(page);
    });
  },
  async (call) => {
    const rules = await call<{ id: string }[]>('GET', '/inventory/allowances');
    for (const rule of rules) await call('DELETE', `/inventory/allowances/${rule.id}`);
  }
);
