import { centre, choose, settle, tap } from '../../lib/recorder';
import { historianGuide } from '../../lib/historian';

/**
 * The Historian's Guide, Episode 14 — "Your Weekly, Monthly and Yearly
 * Routine".
 *
 * What is waiting in the archive, where to find it, and the drafts The
 * Logbook starts by itself. Recorded over the "archive" stage.
 */
historianGuide('18-historian-14-routine', 'your weekly, monthly and yearly routine', '/history', async (on) => {
  const { page, shot, ring, beat, open, top, type, desk, record } = on;
  const main = page.getByRole('main');

  await shot(
    'hook',
    () => beat(1),
    async () => {
      await record('people', /^Otis Finch/);
      await main.getByRole('link', { name: 'Edit name and biography' }).click();
      await main.getByRole('group', { name: 'Biography' }).waitFor();
      await settle(page);
      await top(main.getByRole('group', { name: 'Biography' }), 200);
    }
  );
  await shot(
    'week',
    async () => {
      await beat(1.5);
      await type(
        main.getByRole('group', { name: 'Biography' }).getByRole('textbox'),
        'Otis drove Engine 3 for eleven years and taught half the company to swim in the mill pond.'
      );
    },
    () => open('/history')
  );
  await shot(
    'drafts',
    async () => {
      await beat(1.5);
      await ring(main.getByRole('region', { name: 'Drafts' }));
    },
    () => open('/history/media')
  );
  await shot(
    'filter',
    async () => {
      await beat(1.5);
      const publication = main.getByRole('combobox', { name: 'Publication' });
      await choose(page, publication, { label: 'Draft' });
      await settle(page);
      await ring(publication);
    },
    () => record('articles', 'The Bakery on Mill Street')
  );
  await shot(
    'returned',
    async () => {
      await beat(1);
      await ring(main.getByText(/^Returned by Gloria Banks/));
    },
    () => desk('box')
  );
  await shot(
    'coffee',
    () => beat(1),
    () => open('/history/people')
  );
  const left = main.getByText('Added when they left').last();
  await shot(
    'left',
    async () => {
      await beat(2);
      await centre(page, left);
      await ring(left);
    },
    () => record('people', /^Paul Whitaker/)
  );
  await shot(
    'open',
    async () => {
      await beat(5.5);
      await tap(page, main.getByRole('link', { name: 'Edit name and biography' }));
      const story = main.getByRole('group', { name: 'Biography' });
      await story.waitFor();
      await settle(page);
      await type(
        story.getByRole('textbox'),
        'Paul ran the junior program for nineteen years. Ask any captain under forty who taught them to tie a knot.'
      );
    },
    () => open('/history/apparatus/new')
  );
  await shot(
    'days',
    async () => {
      await beat(2.5);
      await choose(page, main.getByRole('combobox', { name: 'Truck' }), {
        label: 'E-1 (Engine 1) · 2004 Example Motors Guardian',
      });
    },
    () => record('people', /^Raymond "Skip" Hollis/)
  );
  await shot(
    'hand',
    async () => {
      await beat(6);
      await ring(main.getByRole('region', { name: 'Historian only' }));
    },
    () => open('/history')
  );
  await shot('thanks', () => beat(1));
});
