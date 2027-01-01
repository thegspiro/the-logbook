import { centre, settle, tap } from '../../lib/recorder';
import { CHIEF, HISTORIAN, MEMBER, PRESIDENT, find, historianGuide } from '../../lib/historian';

/**
 * The Historian's Guide, Episode 12 — "Publish It".
 *
 * Raymond Hollis's record goes to members, through the Chief and the
 * President, to the public, and back to a draft. Recorded over the "archive"
 * stage with his record made a draft again.
 */
const RAYMOND = 'Raymond "Skip" Hollis';

historianGuide(
  '18-historian-12-publish',
  'publish it',
  '/history/people',
  async (on) => {
    const { page, shot, ring, beat, open, top, record, signInAs } = on;
    const main = page.getByRole('main');
    const press = (name: string) => main.getByRole('button', { name, exact: true });
    const raymond = () => record('people', RAYMOND);
    const level = (words: string) => main.getByText(words, { exact: true }).first().waitFor();
    const queue = main.getByRole('region', { name: 'Awaiting my clearance' });

    await raymond();
    await shot(
      'hook',
      async () => {
        await beat(4);
        await ring(main.getByRole('region', { name: 'Publication' }));
        await beat(1.5);
        await tap(page, press('Publish to members'));
        await level('Published to members');
        await settle(page);
      },
      async () => {
        await signInAs(MEMBER);
        await raymond();
      }
    );
    await shot(
      'all',
      () => beat(1),
      async () => {
        await signInAs(HISTORIAN);
        await raymond();
      }
    );
    await shot(
      'submit',
      async () => {
        await beat(3.5);
        await tap(page, press('Submit for public clearance'));
        await main
          .getByText(/^Chief's review/)
          .first()
          .waitFor();
        await settle(page);
      },
      async () => {
        await signInAs(CHIEF);
        await open('/history');
        await top(main.getByRole('heading', { level: 1 }));
      }
    );
    await shot(
      'chief',
      async () => {
        await beat(1.5);
        await centre(page, queue);
        await ring(queue);
        await beat(2);
        await tap(page, queue.getByRole('link', { name: RAYMOND }));
        await press('Clear this step').waitFor();
        await settle(page);
      },
      () => top(main.getByRole('heading', { level: 1 }))
    );
    await shot(
      'review',
      async () => {
        await beat(3);
        await ring(press('Clear this step'));
        await beat(1.8);
        await ring(press('Return for changes'));
        await beat(3);
        await ring(null);
        await tap(page, press('Clear this step'));
        await settle(page);
      },
      async () => {
        await signInAs(PRESIDENT);
        await open('/history');
        await queue.getByRole('link', { name: RAYMOND }).click();
        await press('Clear this step').click();
        await press('Clear this step').waitFor({ state: 'hidden' });
        await settle(page);
        await signInAs(HISTORIAN);
        await raymond();
      }
    );
    await shot(
      'last',
      async () => {
        await beat(4);
        await tap(page, press('Publish to the public'));
        await level('Public');
        await settle(page);
      },
      async () => {
        await main.getByRole('link', { name: 'Edit name and biography' }).click();
        await main.getByRole('group', { name: 'What kind of change is this?' }).waitFor();
        await settle(page);
        await centre(page, main.getByRole('group', { name: 'What kind of change is this?' }));
      }
    );
    const kind = main.getByRole('group', { name: 'What kind of change is this?' });
    await shot('minor', async () => {
      await beat(3);
      await ring(kind.getByText('Minor (spelling, formatting)'));
    });
    await shot('substantial', async () => {
      await tap(page, kind.getByRole('radio', { name: /^Substantial/ }));
      await ring(kind.getByText('Substantial (new facts, rewrites)'));
    });
    await shot(
      'honest',
      () => ring(kind),
      async () => {
        await press('Cancel').click();
        await main.getByRole('heading', { level: 1, name: RAYMOND }).waitFor();
        await settle(page);
        await top(main.getByRole('heading', { level: 1 }));
      }
    );
    await shot('down', async () => {
      await beat(3.5);
      await tap(page, press('Return to draft'));
      await level('Draft');
      await settle(page);
    });
    await shot('changes', async () => {
      const history = main.getByRole('region', { name: 'Change history' });
      await top(history, 120);
      await ring(history);
    });
  },
  async (call) => {
    const raymond = await find(call, 'people', RAYMOND);
    await call('POST', `/history/people/${raymond}/unpublish`, { level: 'draft' });
  }
);
