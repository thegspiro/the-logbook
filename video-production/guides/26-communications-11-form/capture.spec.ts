import { centre, choose, settle, tap } from '../../lib/recorder';
import { SECRETARY, communicationsGuide } from '../../lib/communications';

/**
 * The Communications Guide, Episode 11 — "Build a Form".
 *
 * A form started from a starter template, a list question added, one question shown only to the
 * people it fits, and one kept private.
 */

communicationsGuide(
  '26-communications-11-form',
  'build a form',
  SECRETARY,
  '/forms',
  async ({ page, shot, ring, beat, type }) => {
    const dialog = page.getByRole('dialog').last();
    const label = dialog.getByLabel('Field Label');
    const edit = page.getByRole('dialog').first();

    await shot('hook', () => beat(1));
    await shot(
      'starter',
      async () => {
        await beat(1.2);
        await tap(page, page.getByRole('tab', { name: 'Starter Templates' }));
        const starter = page.getByRole('heading', { name: 'Membership Interest Form', exact: true });
        await starter.waitFor();
        await ring(starter);
        await beat(1.6);
        await ring(page.getByRole('heading', { name: 'Member Feedback Survey', exact: true }));
        await beat(1.4);
        await ring(page.getByRole('heading', { name: 'Equipment Inspection', exact: true }));
        await beat(1.4);
        await tap(page, page.getByRole('button', { name: 'Use Template' }).nth(1));
        await page.getByText('Draft', { exact: true }).first().waitFor();
        await ring(page.getByRole('button', { name: 'Create Form' }));
      },
      async () => {
        await page.getByRole('button', { name: 'Edit Fields' }).first().click();
        await edit.waitFor();
        await settle(page);
      }
    );
    await shot('field', async () => {
      await tap(page, edit.getByRole('button', { name: 'Add Field' }).first());
      await label.waitFor();
      await beat(2.5);
      await tap(page, dialog.getByRole('radio', { name: /Dropdown/ }));
      await type(label, 'Which station is closest to you?');
      const first = dialog.getByPlaceholder('Option label').first();
      await centre(page, first);
      await type(first, 'Station 1');
      await tap(page, dialog.getByRole('button', { name: 'Add Option' }));
      await type(dialog.getByPlaceholder('Option label').nth(1), 'Station 2');
    });
    await shot(
      'required',
      async () => {
        const need = dialog.getByRole('checkbox', { name: 'Required' }).locator('xpath=..');
        await centre(page, need);
        await ring(need);
      },
      async () => {
        await dialog.getByRole('button', { name: 'Add Field' }).click();
        await label.waitFor({ state: 'hidden' });
        await settle(page);
        await page
          .getByRole('button', { name: 'Edit Experience Details' })
          .evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await page.waitForTimeout(400);
      }
    );
    await shot(
      'only',
      async () => {
        await beat(1);
        await tap(page, page.getByRole('button', { name: 'Edit Experience Details' }));
        const when = dialog.getByLabel('Show when this field...');
        await when.waitFor();
        await centre(page, when);
        await beat(5);
        await choose(page, when, { label: 'Previous Fire/EMS Experience' });
        await choose(page, dialog.getByLabel('...meets this condition'), 'equals');
        const value = dialog.getByLabel('Value', { exact: true });
        await value.waitFor();
        await centre(page, value);
        await choose(page, value, { label: 'Yes' });
        await ring(value);
      },
      async () => {
        await dialog.getByRole('button', { name: /^(Save|Update)/ }).click();
        await label.waitFor({ state: 'hidden' });
        await page.getByRole('tab', { name: 'Preview & Submit' }).click();
        await settle(page);
        await page
          .getByText('Previous Fire/EMS Experience')
          .first()
          .evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await page.getByRole('radio', { name: 'Yes', exact: true }).check({ force: true });
        await page.waitForTimeout(400);
      }
    );
    await shot(
      'hidden',
      async () => {
        await tap(page, page.getByRole('radio', { name: 'No', exact: true }));
      },
      async () => {
        await page.getByRole('tab', { name: 'Form Builder' }).click();
        await edit.getByRole('button', { name: 'Add Field' }).first().click();
        await label.waitFor();
      }
    );
    await shot(
      'private',
      async () => {
        await type(label, 'Any driving violations in the last three years?');
        const secret = dialog.getByRole('checkbox', { name: 'Sensitive' });
        await centre(page, secret);
        await beat(1);
        await tap(page, secret);
        await ring(secret.locator('xpath=..'));
      },
      async () => {
        await dialog.getByRole('button', { name: 'Add Field' }).click();
        await label.waitFor({ state: 'hidden' });
        await settle(page);
        await page
          .getByRole('tab', { name: 'Preview & Submit' })
          .evaluate((el) => el.scrollIntoView({ block: 'center' }));
      }
    );
    await shot('try', async () => {
      await tap(page, page.getByRole('tab', { name: 'Preview & Submit' }));
      await settle(page);
      await type(page.getByLabel('First Name').first(), 'Casey');
    });
  }
);
