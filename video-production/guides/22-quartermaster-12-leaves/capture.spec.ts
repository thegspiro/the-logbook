import { centre, settle, tap } from '../../lib/recorder';
import { propertyReturnEmail, quartermasterGuide } from '../../lib/quartermaster';

/**
 * The Quartermaster's Guide, Episode 12 — "When a Member Leaves".
 *
 * Walt's clearance worked line by line and closed, and Pat's, which could be
 * closed incomplete and is left open.
 */
quartermasterGuide(
  '22-quartermaster-12-leaves',
  'when a member leaves',
  '/inventory/admin',
  async ({ page, shot, top, ring, beat, type, open, inbox, find }) => {
    const dialog = page.getByRole('dialog').last();
    const waiting = page.getByRole('heading', { name: /Waiting for action/ });
    const leaver = (name: string) =>
      page.getByRole('listitem').filter({ hasText: 'Unresolved departure clearance' }).filter({ hasText: name });
    const clearance = async (name: string) => {
      await open('/inventory/admin');
      await leaver(name)
        .getByRole('link', { name: 'Review' })
        .or(leaver(name).getByRole('button', { name: 'Review' }))
        .click();
      await page.getByRole('heading', { name: new RegExp(name), level: 1 }).waitFor();
      await settle(page);
    };
    const resolve = async (what: RegExp, how: RegExp, note?: string) => {
      await tap(page, page.getByRole('button', { name: what }));
      await dialog.waitFor();
      await tap(page, dialog.getByRole('radio', { name: how }));
      if (note) await type(dialog.getByRole('textbox', { name: 'Notes' }), note);
    };
    const save = async () => {
      await tap(page, dialog.locator('button[type="submit"]'));
      await dialog.waitFor({ state: 'hidden' });
      await settle(page);
    };

    await waiting.waitFor();
    await top(waiting);
    await shot(
      'hook',
      () => beat(1),
      () => inbox('Luis Ortega', propertyReturnEmail)
    );
    await shot(
      'email',
      () => beat(1),
      async () => {
        await open('/inventory/admin');
        await waiting.waitFor();
        await centre(page, leaver('Walt'));
      }
    );
    await shot('waiting', () => ring(leaver('Walt')));
    await shot(
      'retire',
      () => beat(1),
      () => clearance('Walt')
    );
    await shot('list', async () => {
      await beat(5);
      await resolve(/^Resolve Structural Helmet 3/, /^Returned$/);
      await beat(1);
      await ring(dialog.getByRole('radio', { name: 'Waived' }).locator('xpath=ancestor::fieldset'));
    });
    await shot('returned', async () => {
      await ring(null);
      await save();
      await ring(page.getByRole('row', { name: /Structural Helmet 3/ }));
    });
    await shot(
      'differ',
      async () => {
        await resolve(/^Resolve Turnout Coat 5/, /Returned damaged/, 'Liner is torn.');
        await beat(0.5);
        await save();
        await tap(page, page.getByRole('button', { name: /^Resolve Duty Shirt/ }));
        await dialog.waitFor();
        await ring(dialog.getByRole('radio', { name: 'Written off' }).locator('xpath=ancestor::label'));
        await beat(2);
        await ring(dialog.getByRole('radio', { name: 'Waived' }).locator('xpath=ancestor::label'));
      },
      async () => {
        await find('Structural Helmet 5');
        await page.getByRole('checkbox', { name: 'Select Structural Helmet 5' }).check();
        await page.getByRole('button', { name: 'Change Status', exact: true }).first().click();
        await dialog.getByRole('combobox', { name: 'New status' }).selectOption('lost');
      }
    );
    await shot(
      'never',
      () => ring(dialog.getByRole('combobox', { name: 'New status' })),
      () => clearance('Walt')
    );
    await shot('counted', async () => {
      await resolve(/^Resolve Duty Shirt/, /^Waived$/, 'Chief said to let these go.');
      await beat(1);
      await save();
    });
    await shot(
      'complete',
      async () => {
        const close = page.getByRole('button', { name: 'Complete clearance' });
        await centre(page, close);
        await tap(page, close);
        await tap(page, dialog.getByRole('button', { name: 'Complete clearance' }));
        await dialog.waitFor({ state: 'hidden' });
        await settle(page);
      },
      () => clearance('Pat')
    );
    await shot('incomplete', async () => {
      await tap(page, page.getByRole('button', { name: 'Close incomplete' }));
      await dialog.waitFor();
      await ring(dialog.getByRole('button', { name: 'Keep it open' }));
    });
    await shot('call', async () => {
      await ring(null);
      await tap(page, dialog.getByRole('button', { name: 'Keep it open' }));
      await dialog.waitFor({ state: 'hidden' });
    });
  }
);
