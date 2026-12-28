import { choose, settle, tap } from '../../lib/recorder';
import { quartermasterGuide } from '../../lib/quartermaster';

/**
 * The Quartermaster's Guide, Episode 4 — "Sizes First".
 *
 * One member's sizes typed in by the quartermaster, another's filled in by the
 * member, and two places the sizes are put to work.
 */
quartermasterGuide(
  '22-quartermaster-04-sizes',
  'sizes first',
  '/inventory/admin/pool',
  async ({ page, shot, top, ring, beat, type, member, pool, hub, open, signInAs }) => {
    const dialog = page.getByRole('dialog').last();

    await pool('Duty Shirt');
    await shot(
      'hook',
      () => beat(1),
      () => member('Morgan Ellis')
    );
    await shot('where', async () => {
      await tap(page, page.getByRole('button', { name: 'Edit sizes for Morgan Ellis' }));
      await dialog.waitFor();
      await choose(page, dialog.getByRole('combobox', { name: 'Shirt Size' }), 'm');
      await choose(page, dialog.getByRole('combobox', { name: 'Jacket Size' }), 'l');
      await type(dialog.getByRole('textbox', { name: 'Pant Waist' }), '33');
      await type(dialog.getByRole('textbox', { name: 'Pant Inseam' }), '32');
      await choose(page, dialog.getByRole('combobox', { name: 'Boot Size' }), '10');
      await tap(page, dialog.getByRole('button', { name: /Additional sizes/ }));
      await choose(page, dialog.getByRole('combobox', { name: 'Glove Size' }), 'l');
      await type(dialog.getByRole('textbox', { name: 'Hat Size' }), '7 1/4');
    });
    await shot(
      'private',
      async () => {
        await tap(page, dialog.getByRole('button', { name: 'Save Sizes' }));
        await dialog.waitFor({ state: 'hidden' });
        await settle(page);
      },
      async () => {
        await signInAs('dcole');
        await open('/inventory/my-equipment');
      }
    );
    await shot(
      'them',
      async () => {
        await beat(4);
        await tap(page, page.getByRole('button', { name: 'My Sizes' }));
        await dialog.waitFor();
        await beat(1);
        await choose(page, dialog.getByRole('combobox', { name: 'Boot Size' }), '9');
        await beat(1);
        await tap(page, dialog.getByRole('button', { name: 'Save Sizes' }));
        await dialog.waitFor({ state: 'hidden' });
      },
      async () => {
        await signInAs('lortega');
        await hub('/inventory/admin/kits', page.getByRole('heading', { name: 'Gear Kits', level: 2 }));
        await page.getByRole('button', { name: 'Issue New recruit to a member' }).click();
        await dialog.getByRole('button', { name: /Dana Cole/ }).click();
        await dialog.getByText("Member's size: M").first().waitFor();
      }
    );
    await shot(
      'kit',
      async () => {
        await beat(2);
        await ring(dialog.getByText("Member's size: M").first());
      },
      async () => {
        await hub('/inventory/admin/impact-planner', page.getByRole('heading', { name: 'Impact Planner', level: 2 }));
        await page.getByRole('combobox', { name: 'Size needed' }).selectOption({ label: 'Jacket' });
        await page.getByRole('button', { name: 'Analyze Impact' }).click();
        await page.getByText('Members matched').waitFor();
        await settle(page);
        await top(page.getByText('Members matched'), 150);
      }
    );
    await shot(
      'plan',
      async () => {
        await beat(5);
        await ring(page.getByText('Missing size info').first().locator('xpath=..'));
      },
      () => member('Dana Cole')
    );
    await shot('again', () => ring(page.getByRole('button', { name: 'Edit sizes for Dana Cole' })));
  }
);
