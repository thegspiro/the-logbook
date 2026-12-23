import { centre, choose, settle, tap } from '../../lib/recorder';
import { quartermasterGuide } from '../../lib/quartermaster';

/**
 * The Quartermaster's Guide, Episode 7 — "When It's Not on the Shelf".
 *
 * Alice wants large structural gloves and there are none: approved for later,
 * on order, and in the end answered with another maker's pair.
 */
interface Page_ {
  items: { id: string; name: string }[];
}

quartermasterGuide(
  '22-quartermaster-07-shelf',
  "when it's not on the shelf",
  '/inventory/admin/pool',
  async ({ page, shot, top, ring, beat, type, hub, pool, poolCard }) => {
    const dialog = page.getByRole('dialog').last();
    const requests = page.getByRole('heading', {
      name: 'Gear Requests',
      level: 2,
    });

    await pool('Structural Gloves');
    await centre(page, poolCard('Structural Gloves', 'L'));
    await shot(
      'hook',
      async () => {
        await ring(poolCard('Structural Gloves', 'L'));
        await beat(1.5);
        await ring(poolCard('Structural Gloves', 'M'));
      },
      () => hub('/inventory/admin/requests', requests)
    );
    await shot(
      'yes',
      async () => {
        await tap(
          page,
          page.getByRole('button', {
            name: 'Review Structural Gloves for Alice Novak',
          })
        );
        const notes = dialog.getByRole('textbox', { name: /Review Notes/ });
        await notes.waitFor();
        await settle(page);
        await type(notes, 'Ordering this week.');
        await ring(dialog.getByRole('button', { name: 'Approve for later fulfillment' }));
        await beat(1.5);
        await ring(null);
        await tap(page, dialog.getByRole('button', { name: 'Approve for later fulfillment' }));
        await dialog.waitFor({ state: 'hidden' });
        await settle(page);
      },
      async () => {
        await hub('/inventory/admin/reorder', page.getByRole('heading', { name: 'Reorder Requests', level: 2 }));
        await top(page.getByRole('row', { name: /Structural Gloves/ }), 60);
      }
    );
    await shot(
      'order',
      () => ring(page.getByRole('row', { name: /Structural Gloves/ })),
      () => hub('/inventory/admin/requests', requests)
    );
    const alices = page.getByText('Requested by Alice Novak').locator('xpath=ancestor::*[.//button][1]');
    await shot('comesin', async () => {
      await beat(4);
      await choose(page, page.getByRole('main').getByRole('combobox').first(), 'approved');
      await alices.waitFor();
      await settle(page);
      await beat(2);
      await ring(alices.getByRole('button', { name: /^Fulfill/ }));
    });
    const reason = dialog.getByRole('textbox', {
      name: /justification|reason/i,
    });
    await shot('sub', async () => {
      await tap(page, alices.getByRole('button', { name: /^Fulfill/ }));
      await dialog.waitFor();
      await settle(page);
      await tap(page, dialog.getByRole('checkbox', { name: /compatibility/ }));
      await settle(page);
      const other = dialog.getByRole('combobox', {
        name: 'Item to fulfill with',
      });
      const pair = other.locator('option', { hasText: 'Ranchhide' });
      await pair.waitFor({ state: 'attached' });
      await choose(page, other, (await pair.getAttribute('value')) ?? '');
      await centre(page, reason);
      await type(reason, 'Same rating and size, different maker.');
    });
    await shot('matters', async () => {
      await ring(reason);
      await beat(6);
      await ring(null);
      await tap(page, dialog.getByRole('button', { name: 'Fulfill Request' }));
      await dialog.waitFor({ state: 'hidden' });
    });
  },
  async (call) => {
    const { items } = await call<Page_>('GET', '/inventory/items?limit=500');
    const gloves = items.find((i) => i.name === 'Structural Gloves — L');
    if (!gloves) throw new Error('the storeroom has no large structural gloves');
    await call('POST', '/inventory/reorder-requests', {
      item_id: gloves.id,
      item_name: 'Structural Gloves, Large',
      quantity_requested: 12,
      estimated_unit_cost: 96,
      urgency: 'high',
    });
  }
);
