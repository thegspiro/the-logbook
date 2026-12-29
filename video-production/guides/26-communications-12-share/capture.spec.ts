import { centre, decoyQr, settle, tap } from '../../lib/recorder';
import { SECRETARY, communicationsGuide } from '../../lib/communications';

/**
 * The Communications Guide, Episode 12 — "Get Your Form in Front of People".
 *
 * A finished draft published, its link opened to members and then to everybody, the link and QR
 * code to share it with, and the names a member leaves on an answer.
 */

communicationsGuide(
  '26-communications-12-share',
  'get your form in front of people',
  SECRETARY,
  '/forms',
  async ({ page, shot, open, ring, beat }) => {
    const card = (name: string) =>
      page
        .getByRole('heading', { name, exact: true })
        .locator('xpath=ancestor::*[.//button[contains(., "Edit Fields")]][1]');

    const dialog = page.getByRole('dialog');
    const academy = card('Citizens Fire Academy');

    await academy.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(500);
    await shot('hook', async () => {
      await beat(2);
      await ring(academy.getByText('Draft', { exact: true }).first());
    });
    await shot('publish', async () => {
      await tap(page, academy.getByRole('button', { name: 'Publish Form' }));
      await academy.getByText('Accepting submissions').waitFor();
      await ring(academy.getByText('Accepting submissions'));
      await beat(3);
      await ring(academy.getByRole('button', { name: 'Unpublish' }));
    });
    await shot('share', async () => {
      await tap(page, academy.getByRole('button', { name: 'Share' }));
      await dialog.waitFor();
      await beat(0.8);
      await tap(page, dialog.getByRole('button', { name: 'Enable public access' }));
      await decoyQr(dialog.locator('svg[id^="qr-"]').locator('xpath=..'));
      await beat(3);
      await ring(dialog.getByText(/submitting requires signing in/).first());
    });
    await shot('public', async () => {
      const anyone = dialog.getByRole('checkbox', { name: /Allow submissions without signing in/ });
      await beat(2);
      await tap(page, anyone);
      await ring(anyone.locator('xpath=ancestor::label[1]'));
    });
    await shot('link', async () => {
      const copy = dialog.getByRole('button', { name: 'Copy public URL' });
      await centre(page, copy);
      await ring(copy);
      await beat(3);
      const save = dialog.getByRole('button', { name: 'Download QR code as PNG' });
      await ring(null);
      await centre(page, save);
      await ring(save);
    });
    await shot(
      'embed',
      async () => {
        const embed = dialog.getByText('Allow embedding on your website');
        await centre(page, embed);
        await ring(embed.locator('xpath=ancestor::label[1]'));
      },
      async () => {
        await open('/forms');
        await card('T-Shirt Color Vote').getByRole('button', { name: 'Edit Fields' }).click();
        await dialog.waitFor();
        await settle(page);
      }
    );
    await shot(
      'once',
      async () => {
        await beat(1.6);
        const once = page.getByRole('checkbox', { name: /^One submission per person/ });
        await tap(page, once);
        await ring(once.locator('xpath=ancestor::label[1]'));
      },
      async () => {
        await open('/forms');
        await card('Training Night Survey').getByRole('button', { name: 'Submissions' }).click();
        const answers = page.getByRole('button', { name: /^Submission by/ });
        await answers.first().waitFor();
        await settle(page);
        await answers.first().evaluate((el) => el.scrollIntoView({ block: 'center' }));
      }
    );
    await shot('names', async () => {
      await beat(1.5);
      await ring(page.getByRole('button', { name: /^Submission by/ }).first());
    });
  },
  async (call) => {
    for (const [name, description, label, options] of [
      ['T-Shirt Color Vote', 'One vote each.', 'Which color?', ['Navy', 'Red', 'Gray']],
      [
        'Citizens Fire Academy',
        'Eight evenings behind the scenes.',
        'How did you hear about us?',
        ['A friend', 'A flyer'],
      ],
    ] as const) {
      await call('POST', '/forms', {
        name,
        description,
        category: 'Administration',
        fields: [
          ...(name === 'Citizens Fire Academy'
            ? [
                { label: 'Your name', field_type: 'text', required: true, sort_order: 0 },
                { label: 'Email', field_type: 'email', required: true, sort_order: 1 },
              ]
            : []),
          {
            label,
            field_type: 'select',
            required: true,
            sort_order: 2,
            options: options.map((option) => ({ value: option.toLowerCase().replaceAll(' ', '_'), label: option })),
          },
        ],
      });
    }
  }
);
