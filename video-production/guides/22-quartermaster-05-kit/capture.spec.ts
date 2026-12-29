import { centre, choose, settle, tap } from '../../lib/recorder';
import { quartermasterGuide } from '../../lib/quartermaster';

/**
 * The Quartermaster's Guide, Episode 5 — "The New-Recruit Kit".
 *
 * A kit built line by line, then handed to a recruit who has no boot size on
 * file. The department's own kit is put away before filming, so this one is new.
 */
interface Kit {
  id: string;
}

quartermasterGuide(
  '22-quartermaster-05-kit',
  'the new-recruit kit',
  '/inventory/admin/kits',
  async ({ page, shot, ring, beat, type, hub, member }) => {
    const dialog = page.getByRole('dialog').last();
    const kits = page.getByRole('heading', { name: 'Gear Kits', level: 2 });
    const line = (n: number, field: string) => dialog.locator(`#kit-line-${n}-${field}`);
    const add = async (n: number, product: string, many: string, size?: string) => {
      await dialog.getByRole('button', { name: 'Add Item' }).click();
      await line(n, 'item').selectOption({ label: product });
      if (size) await line(n, 'size').selectOption({ label: size });
      await line(n, 'qty').fill(many);
    };

    await hub('/inventory/admin/kits', kits);
    await shot('hook', () => beat(1));
    await shot('add', async () => {
      await beat(1);
      await tap(page, page.getByRole('button', { name: 'Add Kit' }).first());
      await dialog.waitFor();
      await type(dialog.getByRole('textbox', { name: 'Name', exact: true }), 'New recruit');
      await beat(0.8);
      await choose(page, line(0, 'item'), { label: 'Duty Shirt' });
      await line(0, 'qty').fill('3');
    });
    await shot(
      'size',
      async () => {
        await choose(page, line(0, 'size'), { label: "Member's size" });
        await ring(line(0, 'size'));
      },
      async () => {
        await add(1, 'Station Sweatshirt', '2', "Member's size");
        await add(2, 'Station Boots', '1', "Member's size");
        await add(3, 'Work Gloves', '2', "Member's size");
        await add(4, 'Duty Belt', '1');
        await dialog.getByRole('button', { name: 'Add Item' }).click();
        await dialog.getByRole('textbox', { name: 'Custom item name, line 6' }).fill('Flashlight');
        await add(6, 'Winter Hat', '1');
        await centre(page, line(5, 'item'));
      }
    );
    await shot('item', async () => {
      await ring(line(4, 'item'));
      await beat(3.5);
      await ring(dialog.getByRole('textbox', { name: 'Custom item name, line 6' }));
    });
    await shot(
      'optional',
      async () => {
        const optional = dialog.getByRole('checkbox', { name: 'Optional' }).last();
        await tap(page, optional);
        await beat(2.5);
        await tap(page, dialog.getByRole('button', { name: 'Create Kit' }));
        await dialog.waitFor({ state: 'hidden' });
        await settle(page);
      },
      () => hub('/inventory/admin/kits', kits)
    );
    await shot('issue', async () => {
      await tap(page, page.getByRole('button', { name: 'Issue New recruit to a member' }));
      await tap(page, dialog.getByRole('button', { name: /Riley Santos/ }));
      await dialog.getByText("Member's size: L").first().waitFor();
      await beat(1);
      await ring(dialog.getByText("Member's size: L").first());
      await beat(2.5);
      await ring(null);
      const boots = dialog.getByRole('combobox', {
        name: 'Size for Station Boots',
      });
      const ten = boots.locator('option', { hasText: /^10 / });
      await choose(page, boots, (await ten.getAttribute('value')) ?? '');
      await ring(boots);
    });
    await shot('pick', async () => {
      const light = dialog.getByRole('combobox', { name: 'Item for Flashlight' });
      await centre(page, light);
      await ring(light);
      await beat(3);
      const seven = light.locator('option', { hasText: /^Flashlight 7 / });
      await choose(page, light, (await seven.getAttribute('value')) ?? '');
      await ring(light);
    });
    await shot(
      'go',
      async () => {
        await tap(page, dialog.getByRole('button', { name: 'Issue to Riley Santos' }));
        await dialog.waitFor({ state: 'hidden' });
        await settle(page);
      },
      () => member('Riley Santos')
    );
    await shot('bag', async () => {
      await beat(1);
      await ring(page.getByRole('region', { name: 'Assigned to keep' }));
      await beat(2);
      const counted = page.getByRole('region', { name: 'Issued from stock' });
      await centre(page, counted);
      await ring(counted);
    });
  },
  async (call) => {
    const kits = await call<Kit[]>('GET', '/inventory/kits');
    for (const kit of kits) await call('PATCH', `/inventory/kits/${kit.id}`, { active: false });
  }
);
