import { TAB, physicalsGuide, requirement } from '../../lib/physicals';
import { centre, settle, tap } from '../../lib/recorder';

/**
 * Physicals Coordinator, Episode 4 — "Decide Who's Cleared for Duty".
 *
 * Morgan marks the Annual Physical, Luis Ortega marks the seats, and Carla
 * Mendes, whose physical has lapsed, is no longer offered one of them. The
 * email is the one the department's application sent that morning.
 */

physicalsGuide(
  '21-physicals-04-cleared',
  "physicals coordinator: decide who's cleared for duty",
  `${TAB}requirements`,
  async ({ page, shot, open, inbox, top, ring, beat, signInAs }) => {
    const hearing = page.getByRole('heading', { name: 'Hearing (audiometry)' });
    const dialog = page.getByRole('dialog');

    await shot('hook', () => ring(hearing));
    await shot('mark', async () => {
      await tap(page, page.getByRole('button', { name: 'Edit Annual Physical' }));
      await dialog.waitFor();
      const required = dialog.getByRole('checkbox', {
        name: 'Required for duty',
      });
      await centre(page, required);
      await tap(page, required);
      await beat(0.5);
      await tap(page, dialog.getByRole('button', { name: 'Save Changes' }));
      await dialog.waitFor({ state: 'hidden' });
      await page.getByText('Required for duty', { exact: true }).waitFor();
    });
    await shot('rule', () => ring(page.getByText('Required for duty', { exact: true })));
    await shot(
      'unmarked',
      () => ring(hearing),
      async () => {
        await signInAs('lortega');
        await open('/scheduling/admin/settings/general');
        await top(page.getByRole('heading', { name: 'Medical clearance' }), 60);
      }
    );

    const seats = page.getByRole('group', {
      name: 'Seats that need clearance',
    });
    const seat = (name: string) => seats.getByRole('checkbox', { name, exact: true });
    await shot(
      'seats',
      async () => {
        await beat(5.5);
        await tap(page, seat('Driver/Operator'));
        await tap(page, seat('Firefighter'));
        await beat(1);
        await tap(page, page.getByRole('radio', { name: /^Block/ }));
        await settle(page);
      },
      async () => {
        await page.getByRole('button', { name: 'Save Settings' }).click();
        await page
          .getByText(/settings saved/i)
          .first()
          .waitFor();
        await signInAs('cmendes');
        await open('/scheduling?tab=open-shifts');
      }
    );
    await shot(
      'refused',
      async () => {
        await beat(3);
        await ring(page.getByRole('heading', { name: 'No open shifts available' }));
      },
      () => inbox('Morgan Ellis', 'digest')
    );
    await shot('digest', () => beat(0.1));
    await shot('call', () => beat(0.1));
  },
  async (call) => {
    const { id } = await requirement(call, 'Annual Physical');
    await call('PUT', `/medical-screening/requirements/${id}`, {
      required_for_duty: false,
    });
  }
);
