import { centre, choose, settle, tap } from '../../lib/recorder';
import { historianGuide } from '../../lib/historian';

/**
 * The Historian's Guide, Episode 8 — "Save the Papers".
 *
 * Three years of minutes uploaded together, then a letter of 1931 described,
 * given its shelf and typed out so a search finds the name in it. Recorded
 * over the "archive" stage.
 */
historianGuide('18-historian-08-papers', 'save the papers', '/history/documents', async (on) => {
  const { page, shot, ring, beat, open, top, type, desk, attach, record } = on;
  const main = page.getByRole('main');
  const files = main.getByRole('button', { name: 'Choose files' });
  const send = async () => {
    const button = main.getByRole('button', { name: /^Upload \d+ files?$/ });
    await centre(page, button);
    await tap(page, button);
    await main.getByRole('link', { name: 'Uploaded' }).first().waitFor();
    await main.getByRole('button', { name: 'Upload 0 files' }).waitFor();
    await settle(page);
  };
  const box = (name: string) => main.getByRole('textbox', { name, exact: true });
  const save = async (title: string) => {
    const button = main.getByRole('button', { name: 'Save', exact: true });
    await centre(page, button);
    await tap(page, button);
    await main.getByRole('heading', { level: 1, name: title, exact: true }).waitFor();
    await settle(page);
  };
  const LETTER = 'A letter from Edith Wendell';

  await desk('minutes');
  await shot(
    'hook',
    () => beat(1),
    () => open('/history/documents')
  );
  await shot('upload', async () => {
    await beat(1);
    await tap(page, main.getByRole('link', { name: 'Upload' }));
    await files.waitFor();
    await beat(2);
    await attach(files, ['minutes-1948.pdf', 'minutes-1949.pdf', 'minutes-1950.pdf']);
  });
  await shot(
    'batch',
    async () => {
      await top(main.getByRole('region', { name: 'Catalogue for every file' }));
      await choose(page, main.getByRole('combobox', { name: /^Type/ }), { label: 'Minutes' });
      await choose(page, main.getByRole('combobox', { name: /^Source or donor/ }), {
        label: "Company secretary's files",
      });
      await send();
    },
    async () => {
      await open('/history/documents/upload');
      await attach(files, ['letter-1931.jpg']);
      await send();
      await record('documents', /^letter-1931/);
    }
  );
  await shot('describe', async () => {
    await beat(1);
    await tap(page, main.getByRole('link', { name: 'Edit', exact: true }));
    const title = main.getByRole('textbox', { name: /^Title/ });
    await title.waitFor();
    await settle(page);
    await type(title, LETTER);
    await choose(page, main.getByRole('combobox', { name: /^Type/ }), { label: 'Letter' });
    await choose(page, main.getByRole('combobox', { name: 'Date: how much is known' }), { label: 'Exact day' });
    await box('Date').fill('1931-02-03');
    await type(box('Author or sender'), 'Edith Wendell');
    await type(box('Recipient'), 'Joseph Kettering');
  });
  await shot(
    'shelf',
    async () => {
      const shelf = box('Where the physical original is kept');
      await centre(page, shelf);
      await type(shelf, 'History closet, shelf 2, box 4');
      await ring(shelf);
    },
    async () => {
      await save(LETTER);
      await open('/history/documents');
    }
  );
  await shot(
    'search',
    async () => {
      await beat(0.5);
      await ring(main.getByRole('searchbox', { name: 'Search' }));
    },
    async () => {
      await record('documents', /^A letter from Edith Wendell/);
      await main.getByRole('link', { name: 'Edit', exact: true }).click();
      await box('Transcription').waitFor();
      await settle(page);
      await top(box('Transcription'), 200);
    }
  );
  await shot(
    'type',
    async () => {
      await beat(1);
      await type(
        box('Transcription'),
        'My sister Clara Wendell still talks of the big red engine coming up the lane in the snow.'
      );
    },
    async () => {
      await save(LETTER);
      await open('/history/documents');
    }
  );
  await shot(
    'found',
    async () => {
      await type(main.getByRole('searchbox', { name: 'Search' }), 'Clara Wendell');
      await main.getByText('minutes-1948').first().waitFor({ state: 'hidden' });
      await settle(page);
    },
    () => record('documents', /^minutes-1948/)
  );
  await shot('read', () => beat(1));
  await shot('blunt', async () => {
    await beat(4);
    await ring(main.getByText('Draft', { exact: true }).first());
  });
});
