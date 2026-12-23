import { outreachGuide } from '../../lib/outreach';
import { centre, choose, decoyQr, settle, tap } from '../../lib/recorder';

/**
 * Community Outreach, Episode 7 — "Plan an Open House".
 *
 * Copies the Open House starter template, makes next October's event from it,
 * saves it as a draft and publishes it. Then a short link for the poster: its
 * QR code, and pointing it somewhere else after the posters are printed.
 */

const ADDRESS = 'https://www.oakvillefire.example.org';

outreachGuide(
  '20-outreach-07-open-house',
  'community outreach: plan an open house',
  '/events',
  async ({ page, shot, open, top, ring, beat, type }) => {
    const starters = page.getByRole('region', { name: 'Starter templates' });
    const add = page.getByRole('button', {
      name: 'Add Open House to your templates',
    });

    await shot('hook', async () => {
      await beat(5);
      await ring(page.getByRole('link', { name: 'Event Templates' }));
    });
    await shot('templates', async () => {
      await tap(page, page.getByRole('link', { name: 'Event Templates' }));
      await starters.waitFor();
      await settle(page);
    });
    await shot('starters', async () => {
      await top(starters);
      await beat(4);
      await centre(page, add);
    });
    await shot(
      'add',
      async () => {
        await tap(page, add);
        const copy = page.getByRole('heading', {
          name: 'Open House',
          level: 2,
        });
        await copy.waitFor();
        await centre(page, copy);
      },
      async () => {
        await open('/events/admin?tab=create');
        await top(page.getByRole('heading', { name: 'Start from a Template' }));
      }
    );

    await shot('make', async () => {
      await beat(1);
      await choose(page, page.getByRole('combobox', { name: 'Start from a template' }), {
        label: 'Open House — The station opens to the public: tours, demonstrations and apparatus on display.',
      });
      await beat(1);
      await top(page.getByRole('heading', { name: 'Event Details' }));
    });
    await shot('filled', async () => {
      await top(page.getByRole('combobox', { name: 'Volunteer Setup' }), 250);
      await ring(page.getByRole('combobox', { name: 'Volunteer Setup' }));
      await beat(1.5);
      await top(page.getByRole('heading', { name: 'Volunteer Sign-Up' }));
      await ring(null);
    });
    await shot('details', async () => {
      const start = page.getByRole('textbox', { name: 'Start Date & Time' });
      await centre(page, start);
      await start.fill('2027-10-09');
      await page.getByLabel('Start time hour').selectOption('10');
      await page.getByLabel('Start time minute').selectOption('00');
      await page.getByLabel('Start time AM/PM').selectOption('AM');
      await tap(page, page.getByRole('button', { name: '4 hours', exact: true }));
    });

    await shot('draft', async () => {
      const box = page.getByRole('checkbox', { name: 'Save as Draft' });
      await centre(page, box);
      await tap(page, box);
      await beat(0.5);
      await tap(
        page,
        page.locator('form').getByRole('button', {
          name: /^(Create Event|Save Draft|Save as Draft)$/,
        })
      );
      await page.getByRole('button', { name: 'Publish' }).waitFor();
      await settle(page);
    });
    await shot('publish', async () => {
      await beat(1);
      await tap(page, page.getByRole('button', { name: 'Publish' }));
      const agree = page.getByRole('dialog').getByRole('button', { name: /publish/i });
      if (await agree.isVisible().catch(() => false)) await tap(page, agree);
      await page.getByText('Draft', { exact: true }).waitFor({ state: 'hidden' });
    });
    await shot(
      'public',
      async () => {
        await top(page.getByRole('tab', { name: 'Overview' }), 200);
      },
      () => open('/links')
    );

    const dialog = page.getByRole('dialog');
    await shot('poster', async () => {
      await tap(page, page.getByRole('button', { name: 'New link' }).first());
      await dialog.waitFor();
      await type(dialog.getByLabel('Goes to'), `${ADDRESS}/open-house`);
      await type(dialog.getByLabel(/^Label/), 'Open house poster');
    });
    await shot('name', async () => {
      await type(dialog.getByLabel(/^Short name/), 'open-house');
      await beat(2);
      await tap(page, dialog.getByRole('button', { name: 'Create link' }));
      await dialog.waitFor({ state: 'hidden' });
    });
    await shot(
      'qr',
      async () => {
        await tap(page, page.getByRole('button', { name: 'QR code for Open house poster' }));
        await dialog.waitFor();
        await decoyQr(
          dialog
            .locator('div')
            .filter({ has: page.locator('> canvas') })
            .last()
        );
        await beat(1);
        await ring(dialog.getByRole('button', { name: /Download PNG/ }));
      },
      async () => {
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden' });
      }
    );
    await shot('change', async () => {
      await tap(page, page.getByRole('button', { name: 'Edit Open house poster' }));
      await dialog.waitFor();
      await type(dialog.getByLabel('Goes to'), `${ADDRESS}/october`);
      await beat(1);
      await tap(page, dialog.getByRole('button', { name: /^Save/ }));
      await page.getByText(`Goes to ${ADDRESS}/october`).waitFor();
    });
  }
);
