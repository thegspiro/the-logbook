import {
  IT_MANAGER,
  TAB,
  onlyRecordsOf,
  pencil,
  physicalsGuide,
  requirement,
  type Subjects,
} from '../../lib/physicals';
import { centre, choose, settle, tap } from '../../lib/recorder';

/**
 * Physicals Coordinator, Episode 11 — "What Physicals Cost".
 *
 * Morgan prices the Annual Physical, corrects one visit to the clinic's
 * invoice, and Alex Moreno, the treasurer, reads what that adds up to.
 */

physicalsGuide(
  '21-physicals-11-cost',
  'physicals coordinator: what physicals cost',
  `${TAB}requirements`,
  async ({ page, shot, open, top, ring, beat, type, signInAs, meanwhile }) => {
    // A third of the members hold the Firefighter position, so its price shows
    // up in what the treasurer reads.
    await meanwhile(IT_MANAGER, async (call) => {
      const { members } = await call<Subjects>('GET', '/medical-screening/subjects');
      const roles = await call<{ id: string; slug: string }[]>('GET', '/roles');
      const firefighter = roles.find((r) => r.slug === 'firefighter');
      if (!firefighter) throw new Error('the demo department has no Firefighter position');
      // Giving out a position asks for the password again.
      await call('POST', '/auth/step-up', {
        password: process.env.SCREENSHOT_ADMIN_PASSWORD,
      });
      for (const { id } of members.filter((_, i) => i % 3 === 1)) {
        await call('POST', `/users/${id}/roles/${firefighter.id}`);
      }
    });
    const dialog = page.getByRole('dialog');
    await shot('hook', async () => {
      await beat(3.5);
      await tap(page, page.getByRole('button', { name: 'Edit Annual Physical' }));
      await dialog.waitFor();
      const price = dialog.getByRole('textbox', { name: 'Cost per visit' });
      await centre(page, price);
      await beat(1);
      await type(price, '150.00');
    });
    await shot('position', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Add a position price' }));
      await choose(page, dialog.getByRole('combobox', { name: 'Position 1', exact: true }), { label: 'Firefighter' });
      await type(dialog.getByRole('textbox', { name: 'Price for position 1' }), '425.50');
    });
    await shot(
      'billing',
      async () => {
        await choose(page, dialog.getByRole('combobox', { name: 'Billing' }), {
          label: 'Quarterly',
        });
        await beat(1.5);
        await tap(page, dialog.getByRole('button', { name: 'Save Changes' }));
        await dialog.waitFor({ state: 'hidden' });
        await settle(page);
      },
      async () => {
        await open(`${TAB}records`);
        await onlyRecordsOf(page, 'Nora Lindgren');
      }
    );

    const cost = dialog.getByRole('textbox', { name: /^This visit's cost/ });
    await shot('visit', async () => {
      await tap(page, pencil(page, 'Nora Lindgren'));
      await dialog.waitFor();
      await centre(page, cost);
      await beat(1);
      await type(cost, '175.00');
    });
    const payer = dialog.getByRole('combobox', { name: 'Who paid the clinic' });
    const saveCost = dialog.getByRole('button', { name: 'Save cost' });
    await shot('paid', async () => {
      await beat(0.8);
      await choose(page, payer, 'member');
      await beat(1);
      await tap(page, saveCost);
      await settle(page);
      await beat(0.5);
      await ring(saveCost);
    });
    await shot(
      'back',
      () => ring(payer),
      async () => {
        await signInAs('amoreno');
        await open('/finance/reports');
        await page.getByRole('tab', { name: 'Screening costs' }).click();
        await settle(page);
        await top(page.getByRole('heading', { name: 'Screening costs' }), 90);
      }
    );
    await shot('treasurer', () => beat(0.1));
    await shot('totals', () => beat(0.1));
  },
  async (call) => {
    const { id } = await requirement(call, 'Hearing (audiometry)');
    await call('PUT', `/medical-screening/requirements/${id}`, {
      standard_cost: '45.00',
    });
  }
);
