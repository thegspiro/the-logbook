import { quartermasterGuide } from '../../lib/quartermaster';

/**
 * The Quartermaster's Guide, Episode 1 — "Your Job and Your Front Page".
 *
 * Who has radio fourteen, then the administration page: the two areas a
 * quartermaster works in, the button at the top and the waiting list.
 */
quartermasterGuide(
  '22-quartermaster-01-job',
  'your job',
  '/dashboard',
  async ({ page, shot, top, ring, beat, item, open }) => {
    // The tab is the card's heading; its description is a sibling.
    const area = (name: string) => page.getByRole('tab', { name, exact: true }).locator('xpath=..');
    const waiting = page.getByRole('heading', { name: /Waiting for action/ });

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
      () => open('/inventory/admin')
    );
    await shot('home', () =>
      ring(
        page.getByRole('heading', {
          name: 'Inventory Administration',
          level: 1,
        })
      )
    );
    await shot('areas', async () => {
      await beat(3);
      await ring(area('Issuance & Members'));
      await beat(4);
      await ring(area('Requests & Approvals'));
    });
    await shot('assign', () => ring(page.getByRole('button', { name: 'Assign to Member' })));
    await shot('waiting', async () => {
      await top(waiting);
      await beat(5);
      await ring(page.getByRole('listitem').filter({ hasText: 'Overdue temporary loan' }).first());
    });
    await shot('noemail', async () => {
      const asked = page.getByRole('listitem').filter({ hasText: 'Pending gear request' }).first();
      await top(asked, 300);
      await ring(asked);
    });
    await shot('stops', async () => {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await beat(1.2);
      await ring(area('Catalog'));
      await beat(7);
      await ring(area('Issuance & Members'));
    });
  }
);
