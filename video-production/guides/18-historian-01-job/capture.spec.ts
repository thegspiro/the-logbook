import { offCamera, tap } from '../../lib/recorder';
import { historianGuide } from '../../lib/historian';
import { menuEntry } from '../../lib/sideMenu';

/**
 * The Historian's Guide, Episode 1 — "Your Job in the Archive".
 *
 * A box of old photographs, then the archive it goes into: the overview's
 * cards, a record at each of the three levels, and the boxes only the
 * historian sees.
 */
historianGuide(
  '18-historian-01-job',
  'your job in the archive',
  '/history',
  async ({ page, shot, ring, beat, open, top, desk, record }) => {
    const card = (name: string) =>
      page.getByRole('navigation', { name: 'History sections' }).getByRole('link', { name });
    const badge = (text: string) => page.getByRole('main').getByText(text, { exact: true }).first();

    await desk('box');
    await shot(
      'hook',
      () => beat(1),
      () => open('/history')
    );
    await shot(
      'job',
      () => beat(1),
      async () => {
        await open('/dashboard');
        await page.getByRole('button', { name: 'Expand navigation' }).click();
        await page.waitForTimeout(600);
      }
    );
    await shot(
      'menu',
      async () => {
        const side = page.getByRole('navigation', { name: 'Main navigation' });
        await tap(page, menuEntry(side, { name: /^History/ }));
        await beat(1);
        await ring(menuEntry(side, { name: 'Overview' }));
        await beat(1.5);
        await ring(null);
        await tap(page, menuEntry(side, { name: 'Overview' }));
        await page.getByRole('heading', { name: 'Department History' }).waitFor();
      },
      () => open('/history')
    );
    await shot('cards', async () => {
      await beat(2.5);
      for (const name of [
        'Member records',
        'Photos and media',
        'Documents',
        'Events',
        'Apparatus',
        'Stations',
        'Articles',
      ]) {
        await ring(card(name));
        await beat(0.55);
      }
    });
    await shot('build', async () => {
      await ring(card('Timeline'));
      await beat(1.2);
      await ring(card('Honor Roll'));
    });
    await shot(
      'yours',
      async () => {
        await beat(1.5);
        await ring(card('Import a roster'));
        await beat(1.8);
        await ring(card('Titles, lists and clearance'));
      },
      () => record('people', 'Edwin Sorrell')
    );
    await shot(
      'draft',
      () => ring(badge('Draft')),
      () => record('people', /Raymond .* Hollis/)
    );
    await shot(
      'members',
      () => ring(badge('Published to members')),
      () => record('people', 'Joseph Kettering')
    );
    await shot(
      'public',
      () => ring(badge('Public')),
      () => record('people', 'Edwin Sorrell')
    );
    await shot(
      'safe',
      async () => {
        await beat(1);
        await ring(page.getByRole('button', { name: 'Publish to members' }));
      },
      async () => {
        await page.getByRole('link', { name: 'Edit name and biography' }).click();
        await page.getByRole('group', { name: 'Historian only' }).waitFor();
        await top(page.getByRole('group', { name: 'Historian only' }));
      }
    );
    const only = page.getByRole('group', { name: 'Historian only' });
    await shot('only', async () => {
      await beat(2.3);
      await ring(only.getByRole('group', { name: 'Born' }));
      await beat(1.2);
      await ring(only.getByRole('textbox', { name: 'Addresses' }));
      await beat(1);
      await ring(only.getByRole('textbox', { name: 'How this was verified' }));
      await beat(1.6);
      await ring(only.getByRole('textbox', { name: 'Research notes' }));
      await beat(1.6);
      await ring(only.getByText('Never shown to members or the public'));
    });
    await shot('next', async () => {
      await ring(only.getByRole('textbox', { name: 'Research notes' }));
      await beat(3);
      await offCamera(() => open('/history'));
      await ring(card('Titles, lists and clearance'));
    });
  }
);
