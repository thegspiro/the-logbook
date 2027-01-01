import { settle, tap } from '../../lib/recorder';
import { historianGuide } from '../../lib/historian';

/**
 * The Historian's Guide, Episode 5 — "Families and Duplicates".
 *
 * Raymond Hollis linked to his son Daniel, then a second record for Raymond,
 * typed from another list as "Ray", merged into the first. Recorded over the
 * "archive" stage.
 */
const RAYMOND = /^Raymond "Skip" Hollis/;
const DANIEL = /^Daniel Hollis/;
const RAY = /^Ray Hollis/;

historianGuide('18-historian-05-families', 'families and duplicates', '/history/people', async (on) => {
  const { page, shot, ring, beat, open, top, type, record, behind } = on;
  const main = page.getByRole('main');
  const tab = (name: string) => main.getByRole('tab', { name, exact: true });
  const search = async () => {
    await type(main.getByRole('searchbox').first(), 'Hollis');
    await main.getByText('Lester Pruett').waitFor({ state: 'hidden' });
    await settle(page);
  };

  await shot(
    'hook',
    async () => {
      await beat(1);
      await search();
    },
    async () => {
      await record('people', RAYMOND);
      await tab('Family').click();
      await top(page.getByRole('region', { name: 'Family links' }), 260);
    }
  );
  const family = page.getByRole('region', { name: 'Family links' });
  await shot(
    'link',
    async () => {
      await beat(1.5);
      await ring(family.getByRole('combobox'));
      await beat(1.5);
      await ring(null);
      await type(family.getByRole('searchbox', { name: 'Other person' }), 'Daniel');
      await tap(page, family.getByRole('button', { name: DANIEL }));
      await beat(0.5);
      await tap(page, family.getByRole('button', { name: 'Add family link' }));
      await family.getByRole('link', { name: DANIEL }).waitFor();
      await top(family, 260);
    },
    async () => {
      await record('people', DANIEL);
      await tab('Family').click();
      await top(family, 300);
    }
  );
  await shot(
    'both',
    () => ring(family),
    () => top(page.getByRole('heading', { level: 1 }))
  );
  await shot(
    'see',
    async () => {
      await beat(1);
      await ring(main.getByText('Published to members', { exact: true }).first());
    },
    async () => {
      await behind(async (call) => {
        const ray = await call<{ id: string; revision_number: number }>('POST', '/history/people', {
          first_name: 'Ray',
          last_name: 'Hollis',
          badge_number: '14',
          research_notes: 'From the banquet list his wife kept.',
        });
        await call('PUT', `/history/people/${ray.id}/periods`, {
          expected_revision_number: ray.revision_number,
          edit_kind: 'minor',
          periods: [
            {
              start_date: '1952-01-01',
              start_precision: 'year',
              end_date: '1971-01-01',
              end_precision: 'year',
              titles: [],
            },
          ],
        });
      });
      await open('/history/people');
      await search();
    }
  );
  const card = (name: RegExp) => main.getByRole('link', { name }).first();
  await shot(
    'twice',
    async () => {
      await beat(3);
      await ring(card(RAY));
      await beat(1.3);
      await ring(card(RAYMOND));
    },
    () => record('people', RAYMOND)
  );
  await shot('find', async () => {
    await beat(1.5);
    await tap(page, main.getByRole('link', { name: 'Merge with…' }));
    const box = main.getByRole('searchbox', { name: 'Find it by name or badge number' });
    await box.waitFor();
    await beat(0.5);
    await type(box, 'Ray');
    await tap(page, main.getByRole('button', { name: RAY }));
    await main.getByText('Merged in and removed').waitFor();
  });
  const swap = main.getByRole('link', { name: 'Keep Ray Hollis instead' });
  await shot(
    'sides',
    async () => {
      await beat(2.5);
      await ring(swap);
    },
    () => top(swap)
  );
  await shot('choose', async () => {
    await beat(1);
    for (const field of await main.getByRole('radiogroup').all()) {
      await tap(page, field.getByRole('radio').first());
      await beat(0.4);
    }
  });
  const merge = main.getByRole('button', { name: 'Merge records' });
  await shot(
    'sure',
    () => ring(merge),
    () => ring(null)
  );
  await shot('done', async () => {
    await tap(page, merge);
    await beat(1.5);
    await tap(page, page.getByRole('dialog').getByRole('button', { name: 'Merge', exact: true }));
    await page.getByRole('heading', { level: 1, name: RAYMOND }).waitFor();
    await settle(page);
  });
});
