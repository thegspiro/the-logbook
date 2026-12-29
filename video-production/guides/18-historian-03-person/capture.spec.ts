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
    const service = page.getByRole('region', { name: 'Edit service' });
    const held = (label: string) => service.getByRole('group', { name: label });
    await shot('service', async () => {
      await beat(1);
      await tap(page, service.getByRole('button', { name: 'Edit periods of service and titles' }));
      await beat(1);
      await tap(page, service.getByRole('button', { name: 'Add a period of service' }));
      await centre(page, held('Joined'));
    });
    await shot('circa', async () => {
      await ring(service.getByRole('combobox', { name: 'Joined: how much is known' }));
      await beat(2.2);
      await ring(null);
      await year(service, 'Joined', '1952');
      await tap(page, held('Joined').getByRole('checkbox', { name: 'Approximate' }));
    });
    await shot('left', () => year(service, 'Left', '1971'));
    await shot(
      'held',
      async () => {
        await type(service.getByRole('searchbox', { name: 'Titles held: find a title' }), 'Chief');
        await tap(page, service.getByRole('button', { name: 'Chief', exact: true }));
        await centre(page, held('Chief: held from'));
        await year(service, 'Chief: held from', '1964');
        await year(service, 'Chief: held to', '1969');
        await beat(1);
        await tap(page, service.getByRole('button', { name: 'Save service' }));
        await service.getByRole('button', { name: 'Save service' }).waitFor({ state: 'hidden' });
      },
      async () => {
        await page.getByRole('link', { name: 'Edit', exact: true }).click();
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
