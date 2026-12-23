import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { centre, settle, tap } from '../../lib/recorder';
import { historianGuide } from '../../lib/historian';

/**
 * The Historian's Guide, Episode 4 — "Import the Old Roster".
 *
 * A hundred and twenty names typed up years ago, taken through the import
 * from the template to the drafts. Recorded over the "archive" stage, which
 * already holds some of the people in the file.
 */
const FILE = 'old-roster.csv';

historianGuide('18-historian-04-import', 'import the old roster', '/history/people', async (on) => {
  const { page, shot, ring, beat, open, top, desk, attach } = on;
  const line = (number: number) =>
    page
      .getByRole('main')
      .getByRole('listitem')
      .filter({ hasText: new RegExp(`^Line ${number}[^0-9]`) })
      .first();
  const yes = (name: string) => page.getByRole('dialog').getByRole('button', { name, exact: true });

  await desk('spreadsheet');
  await shot(
    'hook',
    () => beat(1),
    () => open('/history/people')
  );
  await shot(
    'template',
    async () => {
      await beat(1.2);
      await tap(page, page.getByRole('main').getByRole('link', { name: 'Import' }));
      const template = page.getByRole('button', { name: 'Download template' });
      await template.waitFor();
      await beat(0.6);
      await ring(template);
    },
    () => desk('spreadsheet-columns')
  );
  await shot(
    'columns',
    () => beat(1),
    () => desk('spreadsheet-dates')
  );
  await shot(
    'dates',
    () => beat(1),
    () => desk('spreadsheet-present')
  );
  await shot(
    'present',
    () => beat(1),
    () => open('/history/import')
  );
  await shot(
    'upload',
    async () => {
      await attach(page.getByText('Choose CSV file'), [
        { name: FILE, mimeType: 'text/csv', buffer: readFileSync(join(__dirname, FILE)) },
      ]);
      await page.getByRole('heading', { name: `Review ${FILE}` }).waitFor();
    },
    () => top(line(2), 120)
  );
  await shot('addto', async () => {
    await beat(5);
    await ring(line(2).getByRole('button', { name: /^Add to/ }));
  });
  await shot(
    'linkto',
    async () => {
      await ring(line(3).getByRole('button', { name: /^Link to/ }));
      await beat(4);
      await ring(line(3).getByRole('button', { name: 'New record' }));
      await beat(1.5);
      await ring(line(3).getByRole('button', { name: 'Skip' }));
    },
    () => top(page.getByRole('heading', { level: 1 }))
  );
  await shot('clear', async () => {
    const accept = page.getByRole('button', { name: 'Accept clear suggestions' });
    await ring(accept);
    await beat(9);
    await ring(null);
    await top(line(2), 120);
    await beat(1.5);
    await top(line(6), 120);
    await beat(1);
    await top(page.getByRole('heading', { level: 1 }));
    await tap(page, accept);
    await settle(page);
  });
  const titles = page.getByRole('region', { name: 'Titles in this file' });
  await shot(
    'titles',
    async () => {
      await centre(page, titles);
      const spelled = titles.getByRole('combobox', { name: /Asst\. Chief/ });
      await ring(spelled);
      await beat(1.5);
      await ring(null);
      await spelled.selectOption({ label: 'Assistant Chief' });
      await tap(page, titles.getByRole('button', { name: 'Save title answers' }));
      await settle(page);
    },
    () => top(page.getByRole('heading', { level: 1 }))
  );
  await shot('import', async () => {
    await tap(page, page.getByRole('main').getByRole('button', { name: 'Import', exact: true }));
    await beat(3);
    await tap(page, yes('Import'));
    await page
      .getByText(/^Imported/)
      .first()
      .waitFor();
    await settle(page);
  });
  await shot(
    'undo',
    () => ring(page.getByRole('button', { name: "Remove this import's records" })),
    () => open('/history/people')
  );
  await shot('read', async () => {
    await beat(1);
    const people = page.getByRole('main').getByRole('listitem');
    await top(people.nth(9), 120);
    await beat(2);
    await top(people.nth(20), 120);
  });
});
