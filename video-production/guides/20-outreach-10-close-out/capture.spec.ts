import { outreachGuide } from '../../lib/outreach';
import { centre, choose, settle, tap } from '../../lib/recorder';

/**
 * Community Outreach, Episode 10 — "Close It Out".
 *
 * The preschool's station tour was two days ago. Its headcount, its write-up,
 * the photos nobody agreed to, and the attendance that finishes it: the
 * request it came from then reads Completed.
 */

outreachGuide(
  '20-outreach-10-close-out',
  'community outreach: close it out',
  '/events/admin?tab=overview',
  async ({ page, shot, open, top, ring, beat, type }) => {
    const closing = page.getByRole('region', {
      name: 'Waiting to be closed out',
    });
    const tab = page.getByRole('tab', { name: 'Staffing & outreach' });
    const guests = page.getByRole('region', { name: 'Guest headcount' });
    const story = page.getByRole('region', { name: 'How it went' });

    await top(page.getByRole('heading', { name: 'Needs attention', level: 2 }).last());
    await shot('hook', () => ring(closing));
    await shot('count', async () => {
      await tap(page, closing.getByRole('link', { name: /Little Acorns/ }));
      await tab.waitFor();
      await settle(page);
      await tap(page, tab);
      const record = guests.getByRole('button', { name: 'Record headcount' });
      await centre(page, record);
      await tap(page, record);
      await type(guests.getByRole('textbox', { name: 'Guests counted' }), '22');
    });
    await shot('real', async () => {
      await beat(1);
      await tap(page, guests.getByRole('button', { name: 'Save headcount' }));
      await guests.getByRole('button', { name: 'Clear' }).waitFor();
    });
    await shot('write', async () => {
      await tap(page, story.getByRole('button', { name: 'Write it up' }));
      await top(story);
      await type(
        story.getByRole('textbox', { name: 'Outcome and follow-ups' }),
        'Twenty-two children, all of them brave. They would like us back in the spring.'
      );
    });
    await shot('truck', async () => {
      await tap(page, story.getByRole('checkbox', { name: /Engine 1/ }));
      await tap(page, story.getByRole('button', { name: 'Add an item' }));
      await type(story.getByRole('textbox', { name: 'Material 1' }), 'Coloring books');
      await story.getByRole('spinbutton', { name: 'How many of material 1' }).fill('200');
    });

    const photos = story.getByRole('combobox', { name: 'Photos' });
    await shot('photos', async () => {
      await centre(page, photos);
      await beat(1.5);
      await choose(page, photos, {
        label: 'Photos taken, without consent — do not publish',
      });
    });
    await shot(
      'badge',
      async () => {
        await tap(page, story.getByRole('button', { name: 'Save close-out' }));
        const badge = page.getByText('Do not publish photos', { exact: true }).first();
        await badge.waitFor();
        await centre(page, badge);
        await ring(badge);
      },
      () => open('/communications/photo-use-consent')
    );
    await shot(
      'members',
      () => ring(page.getByText('A member who has not answered has not agreed.')),
      async () => {
        await open('/events/admin?tab=past_events');
        await page.getByText('Station Tour — Little Acorns Preschool').first().click();
        await settle(page);
      }
    );

    await shot('final', async () => {
      await tap(page, page.getByRole('tab', { name: /^Attendance/ }));
      await beat(1.5);
      await tap(page, page.getByRole('button', { name: 'Finalize Attendance' }));
      await page.getByRole('dialog').waitFor();
    });
    await shot(
      'done',
      async () => {
        await tap(page, page.getByRole('dialog').getByRole('button', { name: 'Finalize and close' }));
        await page.getByRole('dialog').waitFor({ state: 'hidden' });
        await settle(page);
      },
      async () => {
        await open('/events/admin?tab=requests');
        await page.getByRole('button', { name: /^Closed/ }).click();
        await page.getByText('Little Acorns Preschool').click();
        await settle(page);
        await top(page.getByRole('article'));
      }
    );
    await shot('hours', () => ring(page.getByRole('article').getByText('Completed', { exact: true }).first()));
    await shot('mitten', async () => undefined);
  }
);
