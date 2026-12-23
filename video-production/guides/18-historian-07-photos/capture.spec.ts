import { centre, choose, settle, tap } from '../../lib/recorder';
import { historianGuide } from '../../lib/historian';

/**
 * The Historian's Guide, Episode 7 — "A Shoebox of Photos".
 *
 * Eight photographs of the 1962 parade uploaded as one pile, one of them
 * tagged with a life member who said no to photo use, and the pile made into
 * an album. Recorded over the "archive" stage.
 */
const PILE = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `parade-0${n}.jpg`);
const TITLES: Record<string, string> = {
  'parade-01': 'Engine 3 on Church Street',
  'parade-02': 'The ladder truck leads the way',
  'parade-04': 'The old pumper comes out again',
  'parade-06': 'The color guard',
};

/** Two seconds of silence, which is all a recording in the queue has to be. */
function recording(): Buffer {
  const samples = 16_000;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + samples * 2, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16_000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(samples * 2, 40);
  return wav;
}

historianGuide('18-historian-07-photos', 'a shoebox of photos', '/history/media', async (on) => {
  const { page, shot, ring, beat, open, top, type, year, pick, desk, attach, record, behind } = on;
  const main = page.getByRole('main');
  const files = main.getByRole('button', { name: 'Choose files' });
  const send = main.getByRole('button', { name: /^Upload \d+ files?$/ });

  await desk('piles');
  await shot(
    'hook',
    () => beat(1),
    () => open('/history/media')
  );
  await shot('upload', async () => {
    await beat(1);
    await tap(page, main.getByRole('link', { name: 'Upload' }));
    await files.waitFor();
    await beat(1.5);
    await attach(files, PILE);
  });
  await shot(
    'batch',
    async () => {
      await top(main.getByRole('region', { name: 'Catalogue for every file' }));
      await beat(1.5);
      await year(main, 'Date', '1962');
      await type(main.getByRole('textbox', { name: 'Place' }), 'Church Street');
      await choose(page, main.getByRole('combobox', { name: /^Source or donor/ }), { label: 'Hollis family' });
      await beat(1);
      await centre(page, send);
      await tap(page, send);
      await main.getByRole('link', { name: 'Go to the gallery' }).waitFor();
      await settle(page);
    },
    () => open('/history/media/upload')
  );
  await shot(
    'sound',
    async () => {
      await beat(3);
      await attach(files, [{ name: 'talk-with-chief-marchetti.wav', mimeType: 'audio/wav', buffer: recording() }]);
      await ring(main.getByRole('list', { name: 'Upload queue' }));
    },
    () => record('media', /^parade-05/)
  );
  await shot(
    'who',
    async () => {
      await beat(0.6);
      await tap(page, main.getByRole('link', { name: 'Edit', exact: true }));
      const title = main.getByRole('textbox', { name: 'Title' });
      await title.waitFor();
      await settle(page);
      await type(title, 'Watching the parade go by');
      await beat(0.5);
      await pick(main.getByRole('searchbox', { name: 'Add a person' }), 'Novak', /^Stan Novak/);
      const save = main.getByRole('button', { name: 'Save', exact: true });
      await centre(page, save);
      await tap(page, save);
      await main.getByRole('heading', { level: 1, name: 'Watching the parade go by' }).waitFor();
      await settle(page);
    },
    () => top(main.getByRole('heading', { level: 1 }))
  );
  await shot('consent', async () => {
    const consent = main.getByRole('listitem').filter({ hasText: 'Stan Novak:' });
    await ring(consent);
  });
  await shot('ask', async () => {
    await beat(1.5);
    await tap(page, main.getByRole('button', { name: 'Publish to members' }));
    const asked = page.getByRole('dialog');
    await asked.waitFor();
    await beat(4);
    await tap(page, asked.getByRole('button', { name: 'Not yet' }));
    await asked.waitFor({ state: 'hidden' });
  });
  await shot(
    'original',
    async () => {
      await beat(0.5);
      await ring(main.getByRole('button', { name: 'Original' }));
    },
    async () => {
      // Four of the pile given their titles and published, which nobody needs to watch.
      await behind(async (call) => {
        const { items } = await call<{ items: { id: string; title: string }[] }>('GET', '/history/media?limit=100');
        for (const item of items) {
          const title = TITLES[item.title];
          if (!title) continue;
          await call('PATCH', `/history/media/${item.id}`, { title, edit_kind: 'minor' });
          await call('POST', `/history/media/${item.id}/publish`, { level: 'members' });
        }
      });
      await open('/history/media');
    }
  );
  await shot('album', async () => {
    await beat(0.8);
    await tap(page, main.getByRole('link', { name: 'Albums' }));
    const name = main.getByRole('textbox', { name: 'New album' });
    await name.waitFor();
    await type(name, '1962 Parade');
    await tap(page, main.getByRole('button', { name: 'Create' }));
    await main.getByRole('heading', { level: 1, name: '1962 Parade' }).waitFor();
    const find = main.getByRole('searchbox');
    for (const [words, title] of [
      ['Engine 3', 'Engine 3 on Church Street'],
      ['color', 'The color guard'],
      ['pumper', 'The old pumper comes out again'],
    ] as const) {
      await pick(find, words, `Add photo “${title}”`);
    }
    await tap(page, main.getByRole('button', { name: 'Move The color guard earlier' }));
    await settle(page);
    await tap(page, main.getByRole('button', { name: 'Use The color guard as the cover' }));
    await settle(page);
  });
  await shot('show', async () => {
    await tap(page, main.getByRole('button', { name: 'Show to members' }));
    await main.getByRole('button', { name: 'Return to draft' }).waitFor();
  });
});
