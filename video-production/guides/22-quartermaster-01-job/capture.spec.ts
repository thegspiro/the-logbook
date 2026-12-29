import { quartermasterGuide } from '../../lib/quartermaster';

/**
 * The Quartermaster's Guide, Episode 1 — "Your Job and Your Front Page".
 *
 * Who has radio fourteen, then the Quartermaster page: its tabs, the counter
 * search on the Desk and the gear that is waiting on somebody.
 */
quartermasterGuide(
  '22-quartermaster-01-job',
  'your job',
  '/dashboard',
  async ({ page, shot, top, ring, beat, item, open }) => {
    const area = (name: string) => page.getByRole('tab', { name, exact: true });
    const panel = (name: string) => page.getByRole('region', { name });

    await item('Portable Radio 14');
    await shot(
      'hook',
      async () => {
        const holder = page.getByRole('heading', {
          name: 'Assignment',
          exact: true,
        });
        await beat(7);
        await top(holder, 260);
        await ring(holder.locator('xpath=..'));
      },
      () => open('/inventory/admin/quartermaster')
    );
    await shot('home', () => ring(page.getByRole('heading', { name: 'Quartermaster', level: 1 })));
    await shot('areas', async () => {
      await beat(3);
      await ring(area('Member Gear'));
      await beat(2.2);
      await ring(area('Requests & Returns'));
      await beat(3.6);
      await ring(area('Loans'));
    });
    await shot('assign', async () => {
      const box = page.getByRole('searchbox', { name: 'Find a member by name or number' });
      await ring(page.getByRole('region', { name: 'Who is at the counter?' }));
      await beat(6);
      await ring(box);
      await beat(1.5);
      await ring(page.getByRole('button', { name: 'Scan ID card' }));
    });
    await shot('waiting', async () => {
      await top(panel('Asking for gear'), 160);
      await beat(1.5);
      await ring(panel('Asking for gear'));
      await beat(3);
      await ring(panel('Coming back'));
      await beat(4);
      await ring(
        panel('Coming back')
          .getByRole('link', { name: /^Check in/ })
          .first()
      );
    });
    await shot(
      'nudge',
      async () => {
        await beat(6);
        await ring(panel('Asking for gear').getByRole('listitem').first());
      },
      () => open('/inventory/admin')
    );
    await shot(
      'stops',
      async () => {
        await ring(area('Catalog'));
        await beat(4);
        await ring(null);
      },
      // The viewer is left on the page the rest of the series works from.
      () => open('/inventory/admin/quartermaster')
    );
  }
);
