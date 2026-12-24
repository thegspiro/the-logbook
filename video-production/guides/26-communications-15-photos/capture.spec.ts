import { centre, settle, tap } from '../../lib/recorder';
import { CHIEF, OFFICER, communicationsGuide } from '../../lib/communications';

/**
 * The Communications Guide, Episode 15 — "Before You Post That Photo".
 *
 * Four members in one photo, looked up one by one in Photo Use Consent, asked for an answer, and
 * named in the warning before the photo goes on the public website.
 */

communicationsGuide(
  '26-communications-15-photos',
  'before you post that photo',
  CHIEF,
  '/history/media',
  async ({ page, shot, open, as, signInAs, top, ring, beat, type }) => {
    const search = page.getByRole('searchbox', { name: 'Search members' });
    const tile = (name: string) => page.getByRole('button', { name: new RegExp(`^${name} \\d`) });
    const photo = async () => {
      await open('/history/media');
      await page
        .getByRole('link', { name: /Open house at Station 1/ })
        .first()
        .click();
      await page.getByRole('heading', { name: 'Open house at Station 1', level: 1 }).waitFor();
      await settle(page);
    };
    const look = async (name: string) => {
      await type(search, name);
      await page.waitForTimeout(500);
      await ring(page.getByRole('row', { name: new RegExp(name) }).first());
    };

    await photo();
    await shot(
      'hook',
      async () => {
        await beat(1.5);
        await ring(page.getByRole('heading', { name: 'People', exact: true }).locator('xpath=..'));
      },
      () => as(OFFICER, '/communications/photo-use-consent')
    );
    await shot('search', async () => {
      await beat(5);
      await centre(page, search);
      await look('Ben Harlow');
    });
    await shot('declined', async () => {
      await look('Frank Dubois');
      await beat(1);
      await look('Aaron Fielding');
    });
    await shot(
      'ask',
      async () => {
        await search.fill('');
        await tap(page, tile('Not answered'));
        await beat(1);
        await top(tile('Not answered'), 80);
      },
      async () => {
        await as('afielding', '/account?tab=privacy');
        await top(page.getByRole('heading', { name: 'Privacy Choices' }));
      }
    );
    await shot(
      'member',
      async () => {
        const use = page.getByRole('group', { name: /^Photo use/ });
        await ring(use);
        await beat(6.5);
        await ring(null);
        await tap(page, use.getByRole('radio', { name: 'Yes' }));
      },
      async () => {
        await signInAs(CHIEF);
        await photo();
      }
    );
    await shot('history', async () => {
      await beat(5);
      await ring(page.getByRole('heading', { name: 'Photo-use consent' }).locator('xpath=..'));
    });
    await shot(
      'warn',
      async () => {
        await tap(page, page.getByRole('button', { name: 'Publish to the public' }));
        const sure = page.getByRole('dialog');
        await sure.waitFor();
        await beat(5.5);
        await ring(sure.getByRole('button', { name: 'Not yet' }));
      },
      async () => {
        await page.getByRole('dialog').getByRole('button', { name: 'Not yet' }).click();
        await as(OFFICER, '/communications/photo-use-consent');
      }
    );
    await shot('others', () => beat(1));
  }
);
