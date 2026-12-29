import { TAB, onlyRecordsOf, physicalsGuide, recordLine } from '../../lib/physicals';
import { centre, choose, settle, tap } from '../../lib/recorder';

/**
 * Physicals Coordinator, Episode 9 — "Find Out Who's Behind".
 *
 * Forty-one of forty-five are current. Carla Mendes has lapsed, Ben Harlow has
 * a record nobody linked, and Grace Tanaka is late but still in her grace
 * period.
 */

physicalsGuide(
  '21-physicals-09-behind',
  "physicals coordinator: find out who's behind",
  `${TAB}compliance`,
  async ({ page, shot, open, top, ring, beat }) => {
    const counts = page.getByRole('heading', { name: 'Department compliance' });
    const count = (name: string) => page.getByText(name, { exact: true }).first().locator('xpath=..');
    const view = async (member: string) => {
      await tap(page, page.getByRole('button', { name: `View ${member} compliance` }));
      await settle(page);
      const panel = page.getByRole('region', { name: member });
      await centre(page, panel);
      return panel;
    };

    await shot('hook', async () => {
      await beat(5.5);
      await ring(count('Compliant'));
      await beat(1.2);
      await ring(count('Expiring soon'));
      await beat(1.5);
      await ring(count('Not compliant'));
    });
    await shot('list', async () => {
      await choose(page, page.getByRole('combobox', { name: 'Show' }), 'not_compliant');
      await settle(page);
      await beat(2);
      const panel = await view('Carla Mendes');
      await ring(panel.getByText('Expired', { exact: true }));
    });
    await shot('missing', async () => {
      const panel = await view('Ben Harlow');
      await ring(panel.getByText(/No qualifying record/i).first());
    });

    const sixty = page.getByRole('heading', {
      name: 'Screenings Expiring Within 60 Days',
    });
    await shot(
      'next',
      async () => {
        await top(sixty, 60);
        await beat(3);
        await ring(page.getByText('5 days', { exact: true }));
        await beat(4);
        await ring(page.getByText('12 days', { exact: true }), page.getByText(/^Expires /).last());
      },
      async () => {
        await open(`${TAB}records`);
        await onlyRecordsOf(page, 'Carla Mendes');
      }
    );
    await shot(
      'passed',
      async () => {
        await beat(1);
        await ring(recordLine(page, 'Carla Mendes'));
      },
      async () => {
        await open(`${TAB}compliance`);
        await top(sixty, 60);
      }
    );
    await shot(
      'grace',
      () => ring(page.getByText(/^Grace period until/)),
      async () => {
        await open(`${TAB}compliance`);
        await top(counts, 150);
      }
    );
    await shot('report', async () => {
      await beat(2);
      await ring(count('Compliant'), count('Expiring soon'));
    });
  }
);
