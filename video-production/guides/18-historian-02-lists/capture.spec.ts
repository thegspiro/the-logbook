import { centre, choose, tap } from '../../lib/recorder';
import { historianGuide } from '../../lib/historian';

/**
 * The Historian's Guide, Episode 2 — "Set Up Your Lists".
 *
 * An archive with nothing in it yet: the titles, the sources and types, and
 * the clearance list. Recorded over the "people" stage.
 */
historianGuide(
  '18-historian-02-lists',
  'set up your lists',
  '/history',
  async ({ page, shot, ring, beat, top, type }) => {
    const section = (name: string) => page.getByRole('region', { name, exact: true });
    const titles = section('Historical titles');
    const add = async (box: string, button: string, text: string, within = titles) => {
      await type(within.getByRole('textbox', { name: box }), text);
      await tap(page, within.getByRole('button', { name: button, exact: true }).first());
      await page.waitForTimeout(700);
    };

    await shot(
      'hook',
      async () => {
        await beat(4);
        await tap(page, page.getByRole('link', { name: 'Titles, lists and clearance' }));
        await page.getByRole('heading', { name: 'Titles and Clearance' }).waitFor();
      },
      () => top(titles)
    );
    await shot(
      'titles',
      async () => {
        await beat(3);
        await add('New title', 'Add title', 'Foreman');
        await add('New title', 'Add title', 'Fire Warden');
        await centre(page, titles.getByRole('textbox', { name: 'Rename Fire Warden' }));
        await ring(titles.getByRole('textbox', { name: 'Rename Foreman' }));
      },
      async () => {
        await centre(page, titles.getByRole('textbox', { name: 'Rename Asst Chief' }));
      }
    );
    await shot('rename', async () => {
      const box = titles.getByRole('textbox', { name: 'Rename Asst Chief' });
      await type(box, 'Assistant Chief');
      await box.blur();
      await titles.getByRole('textbox', { name: 'Rename Assistant Chief' }).waitFor();
    });
    await shot(
      'merge',
      async () => {
        const merge = titles.getByRole('combobox', { name: 'Merge' });
        await centre(page, merge);
        await ring(merge);
        await beat(2);
        const retire = titles
          .getByRole('listitem')
          .filter({ has: page.getByRole('textbox', { name: 'Rename Fire Warden' }) });
        await centre(page, retire);
        await ring(retire.getByRole('button', { name: 'Retire' }));
      },
      () => top(titles)
    );
    await shot(
      'timeline',
      async () => {
        const chief = titles
          .getByRole('listitem')
          .filter({ has: page.getByRole('textbox', { name: 'Rename Chief', exact: true }) });
        const tick = chief.getByRole('checkbox', { name: 'On the timeline' });
        await centre(page, chief);
        await ring(chief);
        await beat(1.5);
        await tap(page, tick);
      },
      () => top(section('Sources and donors'))
    );
    const sources = section('Sources and donors');
    await shot(
      'sources',
      async () => {
        await beat(1.5);
        await add('Add a source', 'Add', 'Hollis family', sources);
        await add('Add a source', 'Add', 'Oakville Public Library', sources);
        await add('Add a source', 'Add', "Company secretary's files", sources);
      },
      () => top(section('Document types'))
    );
    await shot(
      'types',
      async () => {
        await beat(1.5);
        await top(section('Apparatus types'));
        await beat(1.2);
        await top(section('Event types'));
      },
      () => top(section('Clearance list'))
    );
    const list = section('Clearance list');
    await shot('clearance', async () => {
      await beat(3.5);
      for (const [n, name, position] of [
        [1, "Chief's review", 'Chief'],
        [2, "President's review", 'President'],
      ] as const) {
        await tap(page, list.getByRole('button', { name: 'Add a step' }));
        await type(list.getByRole('textbox', { name: `Step ${n}` }), name);
        await choose(page, list.getByRole('combobox', { name: 'Cleared by' }).nth(n - 1), { label: position });
      }
    });
    await shot('empty', async () => {
      await beat(0.5);
      await ring(list.getByText(/Records pass every step, in order/));
    });
    await shot('eyes', async () => {
      await beat(1.5);
      await tap(page, list.getByRole('button', { name: 'Save clearance list' }));
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      await beat(1.8);
      await tap(page, dialog.getByRole('button', { name: 'Save list' }));
      await dialog.waitFor({ state: 'hidden' });
    });
  },
  async (call) => {
    // The department typed this one in years ago, as its rank list never has.
    const titles = await call<{ id: string; name: string }[]>('GET', '/history/titles');
    const chief = titles.find((t) => t.name === 'Assistant Chief');
    if (chief) await call('PATCH', `/history/titles/${chief.id}`, { name: 'Asst Chief' });
  }
);
