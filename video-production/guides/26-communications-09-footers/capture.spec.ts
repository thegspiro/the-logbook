import { centre, settle, tap } from '../../lib/recorder';
import { CHIEF, communicationsGuide, emails } from '../../lib/communications';

/**
 * The Communications Guide, Episode 9 — "Footers, Signatures and Dark Mode".
 *
 * The department phone number mended once for every footer, the three footers, who signs for each
 * office, and an email checked in the dark.
 */

communicationsGuide(
  '26-communications-09-footers',
  'footers, signatures and dark mode',
  CHIEF,
  '/communications/email-templates?tab=footers',
  async ({ page, shot, open, top, ring, beat, type, inbox }) => {
    const contact = page.getByRole('region', { name: 'Department contact details' });
    const names = page.getByRole('textbox', { name: 'Footer name' });

    await inbox('Ben Harlow', emails.reminder);
    await page.mouse.move(760, 500);
    await page.mouse.wheel(0, 3000);
    await shot(
      'hook',
      () => beat(1),
      async () => {
        await open('/communications/email-templates?tab=footers');
        await top(contact);
      }
    );
    await shot('phone', async () => {
      await beat(4);
      const phone = contact.getByLabel('Phone');
      await type(phone, '(703) 555-0188');
      await tap(page, contact.getByRole('button', { name: 'Save contact details' }));
      await page.waitForTimeout(800);
      await ring(phone);
    });
    await shot(
      'three',
      async () => {
        await beat(1.5);
        for (const [n, wait] of [
          [0, 1.4],
          [1, 3.6],
          [2, 0],
        ] as const) {
          await top(names.nth(n), 120);
          await ring(names.nth(n));
          await beat(wait);
        }
      },
      async () => {
        await open('/communications/email-templates?tab=templates');
        await page.getByRole('textbox', { name: 'Filter templates' }).fill('event');
        await page.getByRole('button', { name: /^Event Reminder (Default|Edited)/ }).click();
        await page.getByLabel('Closes with').waitFor();
        await settle(page);
        await top(page.getByLabel('Closes with'), 260);
      }
    );
    await shot(
      'closes',
      () => ring(page.getByLabel('Closes with')),
      () => open('/communications/email-templates?tab=officers')
    );
    await shot('officers', async () => {
      await beat(6);
      const auto = page.getByText('Auto-detected').first();
      await centre(page, auto);
      await ring(auto);
    });
    await shot(
      'vacant',
      async () => {
        const vacant = page.getByText('Vacant', { exact: true }).first();
        await centre(page, vacant);
        await ring(vacant);
      },
      async () => {
        await open('/communications/email-templates?tab=templates');
        await page.getByRole('textbox', { name: 'Filter templates' }).fill('event');
        await page.getByRole('button', { name: /^Event Reminder (Default|Edited)/ }).click();
        await page.getByRole('button', { name: 'Preview', exact: true }).click();
        await settle(page);
        await top(page.getByRole('heading', { name: 'Live preview' }), 60);
      }
    );
    await shot(
      'dark',
      async () => {
        await beat(4);
        await tap(page, page.getByRole('button', { name: 'Dark', exact: true }));
      },
      async () => {
        await open('/communications/email-templates?tab=footers');
        await top(page.getByText('Light and dark mode').first(), 90);
      }
    );
    await shot('light', async () => {
      await beat(2);
      const always = page.getByRole('radio', { name: /^Always light/ });
      await tap(page, always);
      await ring(always.locator('xpath=ancestor::label[1]'));
    });
  }
);
