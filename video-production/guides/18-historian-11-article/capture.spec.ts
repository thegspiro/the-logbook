import { centre, settle, tap } from '../../lib/recorder';
import { historianGuide } from '../../lib/historian';

/**
 * The Historian's Guide, Episode 11 — "Write the Story".
 *
 * The Mill Street fire told as an article by Raymond Hollis's son, with one
 * photo members can see and one still a draft. Recorded over the "archive"
 * stage.
 */
const TITLE = 'The Night Mill Street Burned';

historianGuide('18-historian-11-article', 'write the story', '/history/events', async (on) => {
  const { page, shot, ring, beat, open, top, type, pick, record } = on;
  const main = page.getByRole('main');
  const box = (name: string) => main.getByRole('textbox', { name, exact: true });

  await record('events', /^Mill Street lumber yard fire/);
  await shot(
    'hook',
    () => beat(1),
    () => open('/history')
  );
  await shot('write', async () => {
    await beat(0.6);
    await tap(page, main.getByRole('link', { name: 'Articles' }));
    const write = main.getByRole('link', { name: 'Write an article' });
    await write.waitFor();
    await settle(page);
    await tap(page, write);
    await box('Title').waitFor();
    await settle(page);
    await type(box('Title'), TITLE);
  });
  await shot(
    'byline',
    async () => {
      await type(box('Byline'), 'Daniel Hollis');
      await ring(box('Byline'));
    },
    async () => {
      await type(
        box('Text, block 1 of 1'),
        'My father was at supper when the siren went. He did not come home until Tuesday. The lumber yard was gone, but every house on Church Street was still standing.'
      );
      await top(main.getByRole('region', { name: 'The article' }));
    }
  );
  await shot(
    'photo',
    async () => {
      await beat(0.6);
      await tap(page, main.getByRole('button', { name: 'Add photo below' }).last());
      const find = main.getByRole('searchbox', { name: /photo/i }).first();
      await find.waitFor();
      await type(find, 'lumber');
      await tap(page, main.getByRole('button', { name: 'Choose Mill Street lumber yard fire' }));
      await box('Caption').waitFor();
      await centre(page, box('Caption'));
      await type(box('Caption'), 'Engine 3 pumped for nine hours without a stop.');
    },
    async () => {
      // A second photo, still a draft, for the checks at the end.
      await main.getByRole('button', { name: 'Add photo at the end' }).click();
      // The picker offers the latest photos until somebody types. Film can be
      // slower than the recording was, so let both ask for them.
      await page.waitForTimeout(1500);
      // Chosen from those rather than searched for: a click that beats the
      // search leaves its answer out of the recording.
      await main.getByRole('button', { name: 'Choose Chief Raymond Hollis' }).click();
      await box('Caption').nth(1).fill('Raymond Hollis, two years later.');
      await top(main.getByRole('region', { name: 'In this article' }));
    }
  );
  await shot(
    'links',
    async () => {
      await pick(main.getByRole('searchbox', { name: 'Add a person' }), 'Hollis', /^Raymond "Skip" Hollis/);
      await pick(main.getByRole('searchbox', { name: 'Add an event' }), 'lumber', /^Mill Street lumber yard fire/);
      await pick(main.getByRole('searchbox', { name: 'Add an apparatus' }), '1951', '1951 pumper');
    },
    async () => {
      await main.getByRole('searchbox', { name: 'Add a document' }).fill('lumber');
      await main.getByRole('button', { name: /^Fire Levels/ }).click();
      await top(main.getByRole('region', { name: 'Sources' }), 200);
    }
  );
  await shot(
    'sources',
    async () => {
      await beat(5);
      await tap(page, main.getByRole('button', { name: 'Add a reference' }));
      await type(box('Reference 1'), 'Talk with Helen Hollis at her kitchen table, October 2026');
      await beat(1);
      const save = main.getByRole('button', { name: 'Save as a draft' });
      await centre(page, save);
      await tap(page, save);
      await main.getByRole('heading', { level: 1, name: TITLE }).waitFor();
      await settle(page);
    },
    () => top(main.getByRole('figure').last(), 160)
  );
  await shot(
    'skip',
    async () => {
      await beat(2);
      await ring(main.getByRole('figure').last());
    },
    () => top(main.getByRole('heading', { level: 1 }))
  );
  await shot('box', async () => {
    await beat(1);
    await ring(main.getByRole('region', { name: 'Photos not cleared for the public' }));
  });
  await shot('take', async () => {
    await beat(1.5);
    await ring(main.getByRole('button', { name: 'PDF' }));
    await beat(0.8);
    await ring(main.getByRole('button', { name: 'Word' }));
  });
  await shot('print', async () => {
    await beat(0.5);
    await top(main.getByRole('figure').first(), 200);
  });
});
