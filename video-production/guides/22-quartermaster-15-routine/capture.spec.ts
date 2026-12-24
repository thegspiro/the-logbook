import { choose, settle, tap } from '../../lib/recorder';
import { quartermasterGuide } from '../../lib/quartermaster';

/**
 * The Quartermaster's Guide, Episode 15 — "Your Weekly, Monthly and Yearly
 * Routine".
 *
 * The screens from the other episodes in the order the calendar needs them,
 * ending on the radio the series opened with.
 */
quartermasterGuide(
  '22-quartermaster-15-routine',
  'your routine',
  '/inventory/admin',
  async ({ page, shot, top, ring, beat, hub, open, item }) => {
    const waiting = page.getByRole('heading', { name: /Waiting for action/ });
    const members = page.getByRole('heading', {
      name: 'Member Equipment',
      level: 2,
    });

    await shot('hook', () => beat(1));
    await shot(
      'weekly',
      async () => {
        await top(waiting);
        await beat(5);
        await ring(page.getByRole('listitem').filter({ hasText: 'Pending gear request' }).first());
      },
      () => hub('/inventory/admin/requests', page.getByRole('heading', { name: 'Gear Requests', level: 2 }))
    );
    await shot(
      'owe',
      async () => {
        await beat(1.5);
        await choose(page, page.getByRole('main').getByRole('combobox').first(), 'approved');
        await settle(page);
      },
      () => open('/inventory/checkouts')
    );
    await shot(
      'overdue',
      () => tap(page, page.getByRole('tab', { name: /Overdue/ })),
      () => hub('/inventory/admin/members', members)
    );
    await shot(
      'monthly',
      async () => {
        await beat(1);
        const sort = page.getByRole('combobox', { name: 'Sort members' });
        await choose(
          page,
          sort,
          (await sort
            .locator('option', { hasText: /overdue/i })
            .first()
            .getAttribute('value')) ?? ''
        );
        await settle(page);
        await ring(page.getByText('1 overdue').first());
      },
      () => hub('/inventory/admin/charges', page.getByRole('heading', { name: 'Charge Management', level: 2 }))
    );
    await shot(
      'charges',
      () => ring(page.getByRole('row', { name: /pending/i })),
      () => hub('/inventory/admin/members', members)
    );
    await shot(
      'spot',
      async () => {
        await beat(1);
        await tap(
          page,
          page.getByRole('button', {
            name: 'Show items assigned to Alice Novak',
          })
        );
        await page.getByText(/Permanent Assignments/).waitFor();
      },
      () => hub('/inventory/admin/allowances', page.getByRole('heading', { name: 'Issuance Allowances', level: 2 }))
    );
    await shot(
      'limits',
      async () => {
        await beat(4);
        await ring(page.getByText(/^All members/).locator('xpath=..'));
      },
      () => hub('/inventory/admin/kits', page.getByRole('heading', { name: 'Gear Kits', level: 2 }))
    );
    await shot(
      'kits',
      async () => {
        await tap(page, page.getByRole('button', { name: 'View New recruit' }));
        await settle(page);
      },
      () => hub('/inventory/admin/members', members)
    );
    await shot(
      'someday',
      () => beat(1),
      () => item('Portable Radio 14')
    );
    await shot('radio', async () => {
      const holder = page.getByRole('heading', {
        name: 'Assignment',
        exact: true,
      });
      await top(holder, 260);
      await beat(1);
      await ring(holder.locator('xpath=..'));
    });
    await shot('good', () => beat(1));
  }
);
