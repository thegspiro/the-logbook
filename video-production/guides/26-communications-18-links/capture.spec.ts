import { decoyQr, settle, tap } from '../../lib/recorder';
import { OFFICER, communicationsGuide } from '../../lib/communications';

/**
 * The Communications Guide, Episode 18 — "A Link People Can Type".
 *
 * A long address given a short name, its QR code, the same link pointed somewhere new, and the
 * clicks it got.
 */

communicationsGuide(
  '26-communications-18-links',
  'a link people can type',
  OFFICER,
  '/links',
  async ({ page, shot, top, ring, beat, type }) => {
    const dialog = page.getByRole('dialog');

    await shot('hook', () => beat(1));
    await shot('new', async () => {
      await beat(1.5);
      await tap(page, page.getByRole('button', { name: 'New link' }));
      await dialog.waitFor();
      await type(dialog.getByLabel('Goes to'), 'https://example.org/oakville/2027/community/open-house?from=flyer');
      const name = dialog.getByLabel('Short name (optional)');
      await type(name, 'open-house');
      await ring(name);
    });
    await shot(
      'qr',
      async () => {
        await tap(page, dialog.getByRole('button', { name: 'Create link' }));
        await dialog.waitFor({ state: 'hidden' });
        const code = page.getByRole('button', { name: /^QR code for/ }).first();
        await code.waitFor();
        await tap(page, code);
        await dialog.waitFor();
        await decoyQr(dialog.locator('canvas').locator('xpath=..'));
      },
      async () => {
        await dialog.getByRole('button', { name: 'Close', exact: true }).click();
        await dialog.waitFor({ state: 'hidden' });
      }
    );
    await shot(
      'move',
      async () => {
        await tap(page, page.getByRole('button', { name: /^Edit/ }).first());
        await dialog.waitFor();
        await type(dialog.getByLabel('Goes to'), 'https://example.org/oakville/visit-us');
      },
      async () => {
        await dialog.getByRole('button', { name: /^Save/ }).click();
        await dialog.waitFor({ state: 'hidden' });
        await settle(page);
      }
    );
    await shot('clicks', async () => {
      await tap(page, page.getByRole('link', { name: 'Clicks for Boot drive flyer' }));
      const chart = page.getByRole('heading', { name: 'Clicks per day' });
      await chart.waitFor();
      await settle(page);
      await top(chart, 330);
    });
    await shot('where', async () => {
      const from = page.getByRole('region', { name: 'Where clicks came from' });
      await top(from);
      await ring(from);
    });
  }
);
