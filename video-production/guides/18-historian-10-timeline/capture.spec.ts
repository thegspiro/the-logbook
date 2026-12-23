import { centre, settle, tap } from '../../lib/recorder';
import { HISTORIAN, MEMBER, historianGuide } from '../../lib/historian';

/**
 * The Historian's Guide, Episode 10 — "The Timeline and Today in History".
 *
 * The timeline the records already make, the chiefs put on it, and a member's
 * dashboard on the day of the Mill Street fire. Recorded over the "archive"
 * stage with the chiefs taken off the timeline again.
 */
interface Title {
  id: string;
  name: string;
}

historianGuide(
  '18-historian-10-timeline',
  'the timeline and today in history',
  '/history/timeline',
  async (on) => {
    const { page, shot, ring, beat, open, top, record, signInAs } = on;
    const main = page.getByRole('main');
    const decade = (years: string) => main.getByRole('button', { name: new RegExp(`^${years} `) });
    const unfold = async (years: string) => {
      if ((await decade(years).getAttribute('aria-expanded')) !== 'true') await tap(page, decade(years));
      await settle(page);
    };
    const entry = (name: string | RegExp) =>
      main
        .getByRole('listitem')
        .filter({ has: page.getByRole('link', { name }) })
        .last();

    await shot('hook', async () => {
      await beat(2);
      await top(decade('1910s'), 60);
    });
    await shot(
      'what',
      async () => {
        await unfold('1950s');
        await top(decade('1950s'), 60);
        await beat(1);
        await ring(
          entry('Mill Street')
            .or(entry(/pumper/))
            .first()
        );
      },
      async () => {
        await open('/history/settings');
        await top(page.getByRole('heading', { name: 'Historical titles' }), 80);
      }
    );
    const chief = main
      .getByRole('listitem')
      .filter({ has: page.getByRole('textbox', { name: 'Rename Chief', exact: true }) });
    await shot(
      'chiefs',
      async () => {
        await beat(4);
        await tap(page, chief.getByRole('checkbox', { name: 'On the timeline' }));
        await settle(page);
        await ring(chief);
      },
      async () => {
        await record('people', /^Raymond "Skip" Hollis/);
        const service = page.getByRole('region', { name: 'Edit service' });
        await service.getByRole('button', { name: 'Edit periods of service and titles' }).click();
        await top(service.getByRole('group', { name: 'Chief: held from', exact: true }), 330);
      }
    );
    await shot(
      'date',
      async () => {
        await beat(1);
        await ring(
          page
            .getByRole('region', { name: 'Edit service' })
            .getByRole('group', { name: 'Chief: held from', exact: true })
        );
      },
      async () => {
        await open('/history/timeline');
        await decade('1960s').click();
        await settle(page);
        await top(decade('1960s'), 90);
      }
    );
    await shot(
      'there',
      () => ring(entry(/Hollis became Chief/)),
      async () => {
        await signInAs(MEMBER);
        await open('/dashboard');
        const intro = page.getByRole('button', { name: 'Dismiss orientation prompt' });
        if (await intro.isVisible()) await intro.click();
        await settle(page);
      }
    );
    await shot(
      'today',
      async () => {
        await beat(3);
        await ring(main.getByRole('region', { name: 'Today in history' }));
      },
      async () => {
        await signInAs(HISTORIAN);
        await open('/history/timeline');
        await decade('1950s').click();
        await settle(page);
        await top(decade('1950s'), 90);
      }
    );
    await shot(
      'exact',
      async () => {
        await beat(2);
        await ring(entry(/1951 pumper/));
      },
      async () => {
        await record('documents', /^Fire Levels/);
      }
    );
    await shot(
      'gold',
      () => beat(1),
      async () => {
        await record('events', /^Mill Street lumber yard fire/);
        await main.getByRole('link', { name: 'Edit', exact: true }).click();
        await main.getByRole('group', { name: 'Began' }).waitFor();
        await settle(page);
      }
    );
    await shot('guess', async () => {
      const known = main.getByRole('combobox', { name: 'Began: how much is known' });
      await centre(page, known);
      await beat(1);
      await ring(known);
      await beat(4);
      await known.selectOption({ label: 'Year only' });
    });
  },
  async (call) => {
    const titles = await call<Title[]>('GET', '/history/titles');
    const chief = titles.find((title) => title.name === 'Chief');
    if (!chief) throw new Error('the archive has no title called Chief');
    await call('PATCH', `/history/titles/${chief.id}`, { show_on_timeline: false });
  }
);
