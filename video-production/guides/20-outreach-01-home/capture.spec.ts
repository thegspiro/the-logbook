import { outreachGuide } from '../../lib/outreach';
import { centre, settle, tap } from '../../lib/recorder';

/**
 * Community Outreach, Episode 1 — "Your Home Base".
 *
 * The Overview as Renee finds it: two requests waiting, a story hour and two
 * market nights short of people, and one station tour to close out. The
 * calendar shows a story hour still short (amber), a full coat drive (green)
 * and a draft. Nothing is written.
 */

outreachGuide(
  '20-outreach-01-home',
  'community outreach: your home base',
  '/events/admin?tab=overview',
  async ({ page, shot, open, top, ring, beat }) => {
    const card = (name: string) => page.getByRole('region', { name, exact: true });
    const overview = page.getByRole('heading', { name: 'Overview', level: 2 });

    await top(overview);
    await shot(
      'hook',
      async () => {
        await beat(9);
        await top(card('Planning calendar'));
      },
      () => open('/events/admin')
    );

    await shot('where', async () => {
      const area = page.getByRole('tab', { name: 'Community Outreach' });
      await centre(page, area);
      await tap(page, area);
      await settle(page);
    });
    await shot('strip', async () => {
      await ring(page.getByRole('tablist', { name: 'Community Outreach pages' }));
    });

    await shot('attention', async () => {
      await top(overview);
      await ring(card('Waiting for a reply'));
    });
    await shot('short', () => ring(card('Short of people')));
    await shot('closeout', () => ring(card('Waiting to be closed out')));
    await shot('clear', async () => undefined);

    await shot('calendar', async () => {
      await top(card('Planning calendar'));
      await beat(1.5);
      await tap(page, page.getByRole('gridcell', { name: /Saturday, December 26/ }));
      await beat(1.5);
      await tap(page, page.getByRole('gridcell', { name: /Wednesday, December 23/ }));
    });
    await shot('drafts', () => tap(page, page.getByRole('gridcell', { name: /Wednesday, December 30/ })));

    await shot('buttons', async () => {
      await top(overview);
      const names = ['New outreach event', 'Log a request', 'Log a CRR activity', 'Apparatus nights'];
      await beat(1.5);
      for (const name of names) {
        await ring(page.getByRole('link', { name, exact: true }));
        await beat(1.4);
      }
    });
    await shot('next', async () => {
      await tap(page, page.getByRole('tab', { name: /Outreach Requests/ }));
      await settle(page);
    });
  }
);
