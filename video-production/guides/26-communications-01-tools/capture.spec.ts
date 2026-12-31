import { tap } from '../../lib/recorder';
import { CHIEF, MEMBER, OFFICER, communicationsGuide } from '../../lib/communications';
import { menuEntry } from '../../lib/sideMenu';

/**
 * The Communications Guide, Episode 1 — "Which Tool for Which Job".
 *
 * The Forms & Comms menu and what each row is for, the notices that go out by themselves, and how
 * the menu differs between the Communications Officer and the Chief.
 */

communicationsGuide(
  '26-communications-01-tools',
  'which tool for which job',
  CHIEF,
  '/communications/messages',
  async ({ page, shot, as, menu, ring, beat }) => {
    let side = page.getByRole('navigation', { name: 'Side navigation' });
    const row = (name: string) => menuEntry(side, { name, exact: true });

    await shot(
      'hook',
      async () => {
        await beat(6);
        await tap(page, page.getByRole('button', { name: 'View acknowledgments for New SCBA fill procedure' }));
        await page.getByText('Read:').waitFor();
        await ring(page.getByText('Not acknowledged').first());
      },
      async () => {
        side = await menu();
      }
    );
    await shot('menu', async () => {
      await beat(1);
      await tap(page, row('Forms & Comms'));
      await row('Forms').waitFor();
      await row('Forms & Comms').evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'smooth' }));
    });
    await shot(
      'jobs',
      async () => {
        await ring(row('Department Messages'));
        await beat(3.6);
        await ring(row('Forms'));
        await beat(3);
        await ring(row('Email Templates'));
        await beat(5);
        await ring(row('Suggestion Boxes'));
      },
      () => as(MEMBER, '/notifications')
    );
    await shot(
      'auto',
      async () => {
        await beat(3);
        await ring(page.getByRole('button', { name: /^Reminder: Winter Drill Night/ }));
        await beat(1.6);
        await ring(page.getByRole('button', { name: /shift assignments/ }).first());
        await beat(2.6);
        await ring(page.getByRole('button', { name: /^Certification Expiring/ }));
      },
      async () => {
        await as(OFFICER, '/dashboard');
        side = await menu();
        await row('Forms & Comms').click();
        await row('Photo Use Consent').waitFor();
        await row('Forms & Comms').evaluate((el) => el.scrollIntoView({ block: 'start' }));
        await page.mouse.move(700, 400);
      }
    );
    await shot(
      'mine',
      async () => {
        await beat(5);
        await ring(row('Department Messages'));
        await beat(1);
        await ring(row('Suggestion Boxes'));
        await beat(1);
        await ring(row('Photo Use Consent'));
      },
      async () => {
        await as(CHIEF, '/dashboard');
        side = await menu();
        await row('Forms & Comms').click();
        await row('Forms').waitFor();
        await row('Forms & Comms').evaluate((el) => el.scrollIntoView({ block: 'start' }));
        await page.mouse.move(700, 400);
      }
    );
    await shot('chief', async () => {
      await beat(1);
      await ring(row('Forms'));
      await beat(1);
      await ring(row('Email Templates'));
    });
    await shot('next', async () => {
      await tap(page, row('Department Messages'));
      await page.getByRole('heading', { name: 'Department Messages' }).waitFor();
    });
  }
);
