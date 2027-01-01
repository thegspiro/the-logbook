import { centre, choose, settle, tap } from '../../lib/recorder';
import { HISTORIAN, MEMBER, historianGuide } from '../../lib/historian';

/**
 * The Historian's Guide, Episode 6 — "The Honor Roll".
 *
 * Edwin Sorrell's record is marked, with the date shared and the rest kept
 * with the historian, then published and read by a member. Recorded over the
 * "archive" stage.
 */
const EDWIN = /^Edwin Sorrell/;

historianGuide('18-historian-06-honor-roll', 'the honor roll', '/history/honor-roll', async (on) => {
  const { page, shot, ring, beat, open, top, type, record, signInAs } = on;
  const main = page.getByRole('main');

  await shot(
    'hook',
    () => beat(1),
    () => record('people', EDWIN)
  );
  await shot('family', () => beat(1));
  const memorial = main.getByRole('group', { name: 'Memorial' });
  const duty = memorial.getByRole('checkbox', { name: /^Died in the line of duty/ });
  const only = memorial.getByRole('checkbox', { name: 'Has a memorial' });
  await shot(
    'mark',
    async () => {
      await beat(0.8);
      await tap(page, main.getByRole('link', { name: 'Edit name and biography' }));
      await memorial.waitFor();
      await settle(page);
      await top(memorial, 160);
      await beat(1);
      await tap(page, duty);
    },
    async () => {
      await duty.uncheck();
      await only.uncheck();
    }
  );
  await shot(
    'later',
    async () => {
      await beat(2.5);
      await tap(page, only);
      await ring(only);
    },
    () => duty.check()
  );
  const shown = (what: string) => memorial.getByRole('combobox', { name: `${what} shown to` });
  await shot('three', async () => {
    await beat(1.5);
    await ring(shown('Date of death'));
    await beat(1);
    await ring(shown('Circumstances'));
    await beat(1);
    await ring(shown('Resting place'));
  });
  await shot('some', async () => {
    const died = memorial.getByRole('textbox', { name: 'Died' });
    await choose(page, memorial.getByRole('combobox', { name: 'Died: how much is known' }), { label: 'Exact day' });
    await died.fill('1974-03-09');
    await type(
      memorial.getByRole('textbox', { name: 'Circumstances' }),
      'Ladder fall at a night drill. Family asked us to keep this private.'
    );
    await beat(0.5);
    await choose(page, shown('Date of death'), { label: 'Members' });
    await ring(shown('Date of death'));
  });
  await shot(
    'back',
    async () => {
      await beat(1);
      const save = main.getByRole('button', { name: 'Save changes' });
      await centre(page, save);
      await tap(page, save);
      await page.getByRole('heading', { level: 1, name: EDWIN }).waitFor();
      await settle(page);
    },
    () => top(page.getByRole('heading', { level: 1 }))
  );
  await shot(
    'publish',
    async () => {
      await beat(1);
      await tap(page, main.getByRole('button', { name: 'Publish to members' }));
      await main.getByText('Published to members', { exact: true }).first().waitFor();
      await beat(1.5);
    },
    () => open('/history/honor-roll')
  );
  await shot(
    'member',
    () => beat(1),
    async () => {
      await signInAs(MEMBER);
      await open('/history/honor-roll');
    }
  );
  await shot(
    'year',
    async () => {
      await beat(1);
      await ring(main.getByRole('listitem').filter({ hasText: 'Edwin Sorrell' }));
    },
    () => signInAs(HISTORIAN)
  );
});
