import { centre, offCamera, tap } from '../../lib/recorder';
import { historianGuide } from '../../lib/historian';

/**
 * The Historian's Guide, Episode 3 — "Add a Past Member".
 *
 * A record started from a former member's account, then Raymond Hollis typed
 * in from the old roster: his name, his service, his titles and his story.
 * Recorded over the "lists" stage, where badge 14 is somebody else's.
 */
historianGuide(
  '18-historian-03-person',
  'add a past member',
  '/history/people',
  async ({ page, shot, ring, beat, open, top, type, year, desk }) => {
    const name = page.getByRole('group', { name: 'Name', exact: true });

    await desk('roster');
    await shot(
      'hook',
      () => beat(1),
      () => open('/history/people')
    );
    await shot('account', async () => {
      await beat(1);
      await tap(page, page.getByRole('link', { name: 'Add person' }));
      const members = page.getByRole('combobox', { name: 'Current or former member' });
      await members.waitFor();
      await beat(2);
      await ring(members);
      await members.selectOption({ label: 'Keane, Martin (former member)' });
    });
    await shot(
      'copied',
      async () => {
        await tap(page, page.getByRole('button', { name: 'Start record' }));
        await page.getByRole('heading', { name: 'Martin Keane' }).waitFor();
      },
      () => open('/history/people/new')
    );
    await shot('form', async () => {
      await beat(1);
      await type(name.getByRole('textbox', { name: 'Last name (required)' }), 'Hollis');
      await type(name.getByRole('textbox', { name: 'First name' }), 'Raymond');
      await type(name.getByRole('textbox', { name: 'Badge number' }), '14');
      await name.getByRole('textbox', { name: 'Badge number' }).blur();
      const note = page.getByText('Worth a second look');
      await note.waitFor();
      await centre(page, note);
    });
    await shot('note', async () => {
      await beat(4.5);
      await tap(page, page.getByRole('button', { name: 'Add to the archive' }));
      await page.getByRole('heading', { name: 'Raymond Hollis', level: 1 }).waitFor();
    });
    const service = page.getByRole('form', { name: 'Dates of service' });
    const held = (label: string) => service.getByRole('group', { name: label });
    await shot('service', async () => {
      await beat(1);
      await tap(page, page.getByRole('button', { name: 'Edit dates' }));
      await held('Joined').waitFor();
      await centre(page, held('Joined'));
    });
    await shot('circa', async () => {
      await ring(service.getByRole('combobox', { name: 'Joined: how much is known' }));
      await beat(2.2);
      await ring(null);
      await year(service, 'Joined', '1952');
      await tap(page, held('Joined').getByRole('checkbox', { name: 'Approximate' }));
    });
    await shot('left', async () => {
      await year(service, 'Left', '1971');
      await ring(service.getByRole('button', { name: 'They left and came back' }));
      await beat(2.5);
      await ring(null);
      await tap(page, service.getByRole('button', { name: 'Save dates' }));
      await service.waitFor({ state: 'hidden' });
    });
    const position = page.getByRole('form', { name: 'Add a position' });
    await shot(
      'held',
      async () => {
        await tap(page, page.getByRole('tab', { name: 'Positions', exact: true }));
        await tap(page, page.getByRole('button', { name: 'Add a position' }));
        await type(position.getByRole('searchbox', { name: /find/ }), 'Chief');
        await tap(page, position.getByRole('button', { name: 'Chief', exact: true }));
        await centre(page, position.getByRole('group', { name: 'Held from' }));
        await year(position, 'Held from', '1964');
        await year(position, 'Held to', '1969');
        await beat(1);
        await tap(page, position.getByRole('button', { name: 'Save position' }));
        await position.waitFor({ state: 'hidden' });
      },
      async () => {
        await page.getByRole('link', { name: 'Edit name and biography' }).click();
        await page.getByRole('group', { name: 'Biography' }).waitFor();
        await top(page.getByRole('group', { name: 'Biography' }));
      }
    );
    const story = page.getByRole('group', { name: 'Biography' });
    await shot('story', async () => {
      await type(
        story.getByRole('textbox'),
        'Everyone called him Skip. He ran the hardware store on Church Street, and he never missed a drill.'
      );
      await tap(page, story.getByRole('button', { name: 'Preview' }));
    });
    await shot('verified', async () => {
      const verified = page.getByRole('textbox', { name: 'How this was verified' });
      await centre(page, verified);
      await type(verified, 'Company roster, 1952. Talk with his son Daniel.');
      await tap(page, page.getByRole('button', { name: 'Save changes' }));
      await page.getByRole('heading', { name: 'Raymond Hollis', level: 1 }).waitFor();
      await offCamera(() => top(page.getByRole('heading', { name: 'Raymond Hollis', level: 1 })));
    });
  }
);
