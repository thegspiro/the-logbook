import { centre, choose, settle, tap } from '../../lib/recorder';
import { CHIEF, MEMBER, OFFICER, communicationsGuide } from '../../lib/communications';

/**
 * The Communications Guide, Episode 5 — "What Members Can Turn Off".
 *
 * Every email members get and which they may turn off, who has, the switch that makes one
 * required, and the page where a member chooses.
 */

communicationsGuide(
  '26-communications-05-optout',
  'what members can turn off',
  OFFICER,
  '/communications/member-emails',
  async ({ page, shot, as, top, ring, beat }) => {
    const optional = page.getByRole('region', { name: 'Members can turn off' });
    const shifts = optional.getByRole('heading', { name: 'Shift notices' });

    await shot('hook', () => beat(2));
    await shot('always', async () => {
      await beat(6);
      await ring(page.getByRole('heading', { name: 'Account and security' }).locator('xpath=ancestor::li[1]'));
      await beat(2);
      await ring(page.getByRole('heading', { name: 'Election ballots' }).locator('xpath=ancestor::li[1]'));
      await beat(1);
      await ring(
        page.getByRole('heading', { name: 'Department messages', exact: true }).locator('xpath=ancestor::li[1]')
      );
    });
    await shot('optional', async () => {
      await top(optional);
      await beat(1.5);
      await centre(page, shifts);
      await ring(shifts.locator('xpath=ancestor::li[1]'));
    });
    await shot(
      'who',
      async () => {
        await ring(optional.getByRole('link', { name: 'See which members have turned these off' }));
        await beat(4);
        await tap(page, optional.getByRole('link', { name: 'See which members have turned these off' }));
        const show = page.getByRole('combobox', { name: 'Show' });
        await show.waitFor();
        await settle(page);
        await choose(page, show, { label: 'Not emailed: Shift notices (4)' });
      },
      async () => {
        await as(CHIEF, '/communications/member-emails');
        await centre(page, shifts);
      }
    );
    await shot(
      'require',
      async () => {
        const need = page.getByRole('switch', { name: 'Require Shift notices for every member' });
        await beat(3);
        await tap(page, need);
        const sure = page.getByRole('dialog');
        await page.waitForTimeout(500);
        if (await sure.isVisible()) await tap(page, sure.getByRole('button').last());
        await page.getByText('Required by your department').first().waitFor();
        await ring(shifts.locator('xpath=ancestor::li[1]'));
      },
      () => as(MEMBER, '/account?tab=notifications')
    );
    await shot('member', async () => {
      await beat(4);
      const list = page.getByRole('region', { name: 'Emails you can turn off' });
      await top(list);
      await ring(list.getByRole('switch', { name: 'Store announcements' }));
    });
    await shot('texts', async () => {
      const texts = page.getByRole('switch', { name: 'Urgent Text Messages' });
      await centre(page, texts);
      await ring(texts);
    });
  }
);
