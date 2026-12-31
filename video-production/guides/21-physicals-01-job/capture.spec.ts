import { TAB, physicalsGuide } from '../../lib/physicals';
import { desk } from '../../lib/physicals-scenes';
import { holdStill, offCamera, settle, tap } from '../../lib/recorder';
import { menuEntry } from '../../lib/sideMenu';

/**
 * Physicals Coordinator, Episode 1 — "Your Job in Medical Screening".
 *
 * From a desk of clinic letters to the four tabs Morgan Ellis works from, and
 * then the one page a member sees instead.
 */

physicalsGuide(
  '21-physicals-01-job',
  'physicals coordinator: your job in medical screening',
  '/dashboard',
  async ({ page, shot, open, scene, top, ring, beat, signInAs }) => {
    const menu = page.getByRole('navigation', { name: 'Main navigation' });
    await scene(desk({ folder: true }));
    await shot(
      'hook',
      () => beat(1),
      async () => {
        await open('/dashboard');
        await page.getByRole('button', { name: 'Expand navigation' }).click();
        await menuEntry(menu, { name: 'Members' }).last().scrollIntoViewIfNeeded();
        await settle(page);
      }
    );
    await shot('find', async () => {
      await beat(1);
      await tap(page, menuEntry(menu, { name: 'Members' }).last());
      const entry = menuEntry(menu, { name: 'Medical Screening' });
      await entry.scrollIntoViewIfNeeded();
      await beat(0.6);
      await tap(page, entry);
      await page.getByRole('heading', { name: 'Medical Screening', level: 1 }).waitFor();
      await offCamera(() => open(`${TAB}requirements`));
    });

    const tab = (name: string) => page.getByRole('tab', { name, exact: true });
    // The tab is only the top of its box; the box around it holds the description.
    const box = (name: string) => tab(name).locator('..');
    await shot('tabs', async () => {
      await ring(box('Requirements'));
      await beat(3.2);
      for (const [name, seconds] of [
        ['Records', 2.4],
        ['Compliance', 3],
        ['Info Page', 0.5],
      ] as const) {
        await tap(page, tab(name));
        await settle(page);
        await ring(box(name));
        await beat(seconds);
      }
    });
    await shot(
      'amber',
      () => ring(page.getByText(/screenings expiring in the next 30 days/)),
      async () => {
        await signInAs('jpike');
        await open('/medical-screening/info');
      }
    );

    const mine = page.getByRole('heading', { name: 'Your physicals' });
    await shot('members', async () => {
      await beat(3.5);
      await ring(page.getByText('Annual Physical', { exact: true }));
      await beat(2);
      await ring(page.getByText(/^Due by/));
      await beat(1);
      await ring(page.getByRole('heading', { name: 'Oakville Occupational Health' }));
    });
    await shot('doctor', () => ring(page.getByText('You are cleared for duty.')));
    await shot('next', async () => {
      await top(mine);
      await holdStill(mine);
    });
  }
);
