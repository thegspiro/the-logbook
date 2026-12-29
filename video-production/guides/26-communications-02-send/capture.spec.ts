import { choose, tap } from '../../lib/recorder';
import { MEMBER, OFFICER, communicationsGuide, emails } from '../../lib/communications';

/**
 * The Communications Guide, Episode 2 — "Send a Message Everybody Gets".
 *
 * One message written, aimed and posted, then seen by the member it was for: on the dashboard,
 * under Messages and in the inbox.
 */

communicationsGuide(
  '26-communications-02-send',
  'send a message everybody gets',
  OFFICER,
  '/communications/messages',
  async ({ page, shot, as, top, ring, beat, type, inbox }) => {
    const title = page.getByLabel('Title');
    const priority = page.getByLabel('Priority', { exact: true });
    const audience = page.getByLabel('Audience');

    await shot('hook', () => beat(1));
    await shot('title', async () => {
      await beat(2);
      await tap(page, page.getByRole('button', { name: 'New message' }));
      await title.waitFor();
      await beat(4);
      await type(title, 'Drill moved to Thursday, 7 PM');
    });
    await shot('body', () =>
      type(
        page.getByRole('textbox', { name: /^Message/ }),
        'Same place, Station 1. Bring your gloves.\nThe plan is at https://example.org/oakville/drill'
      )
    );
    await shot('people', async () => {
      await ring(audience);
      await beat(3);
      await choose(page, audience, 'roles');
      const roles = page.getByRole('group', { name: 'Roles' });
      await roles.waitFor();
      await beat(3.2);
      await choose(page, audience, 'members');
      await beat(5);
      await choose(page, audience, 'all');
      await roles.waitFor({ state: 'hidden' });
    });
    await shot('loud', async () => {
      await ring(priority);
      await beat(6);
      await choose(page, priority, 'important');
      await beat(3);
      await choose(page, priority, 'urgent');
    });
    await shot('text', async () => {
      await ring(priority);
      await beat(9);
      await choose(page, priority, 'normal');
    });
    await shot(
      'post',
      async () => {
        await tap(page, page.getByRole('button', { name: 'Post message' }));
        await page.getByRole('button', { name: 'View acknowledgments for Drill moved to Thursday, 7 PM' }).waitFor();
      },
      async () => {
        await as(MEMBER, '/dashboard');
        await top(page.getByRole('heading', { name: 'My Updates' }));
      }
    );
    await shot(
      'dash',
      () => ring(page.getByText('Drill moved to Thursday, 7 PM').first()),
      () => inbox('Ben Harlow', emails.drill, emails.reminder)
    );
    await shot('mail', () => beat(1));
  }
);
