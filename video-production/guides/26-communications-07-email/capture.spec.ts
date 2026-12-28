import { centre, tap } from '../../lib/recorder';
import { CHIEF, communicationsGuide, emails } from '../../lib/communications';

/**
 * The Communications Guide, Episode 7 — "Make Sure Email Works".
 *
 * The department's email settings, the connection test, a real test email found in an inbox, and
 * the link address with its warning.
 */

communicationsGuide(
  '26-communications-07-email',
  'make sure email works',
  CHIEF,
  '/settings?tab=email',
  async ({ page, shot, open, top, ring, beat, type, inbox }) => {
    const platform = page.getByRole('group', { name: 'Email Platform' });
    const link = page.getByRole('region', { name: 'Email link address' });

    await top(page.getByRole('heading', { name: 'Email Configuration' }), 60);
    await shot('hook', () => beat(2));
    await shot('from', async () => {
      await beat(4);
      await top(platform, 120);
      await beat(3);
      await ring(page.getByRole('button', { name: /^Gmail/ }));
      await beat(1.2);
      await ring(page.getByRole('button', { name: /^Microsoft 365/ }));
      await beat(3);
      await ring(page.getByLabel('From Email Address'));
    });
    await shot(
      'connect',
      async () => {
        const check = page.getByRole('button', { name: 'Test Connection' });
        await centre(page, check);
        await tap(page, check);
        await page
          .getByText(/connection (successful|succeeded|works|verified)|successfully connected/i)
          .first()
          .waitFor();
      },
      () => open('/communications/email-templates?tab=history')
    );
    await shot(
      'send',
      async () => {
        await beat(3.5);
        await tap(page, page.getByRole('button', { name: 'Send Test Email' }));
        const to = page.locator('#test-email-recipient');
        await to.waitFor();
        await type(to, 'chief@oakvillefd.example.org');
        await tap(page, page.getByRole('button', { name: 'Send Test', exact: true }));
        await page.waitForTimeout(1500);
      },
      () => inbox('Dana Ruiz', emails.test)
    );
    await shot(
      'inbox',
      () => beat(1),
      () => open('/settings?tab=email')
    );
    await shot('links', async () => {
      await top(link, 120);
      await beat(3);
      await ring(link.locator('.alert-warning').first());
    });
  }
);
