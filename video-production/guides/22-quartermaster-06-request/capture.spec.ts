import { centre, choose, settle, tap } from '../../lib/recorder';
import { quartermasterGuide } from '../../lib/quartermaster';

/**
 * The Quartermaster's Guide, Episode 6 — "Answer a Gear Request".
 *
 * Ben's worn-out gloves, from the pending list to Issued.
 */
quartermasterGuide(
  '22-quartermaster-06-request',
  'answer a gear request',
  '/inventory/admin/requests',
  async ({ page, shot, ring, beat, type, hub }) => {
    const dialog = page.getByRole('dialog').last();
    const review = page.getByRole('button', {
      name: 'Review Work Gloves for Ben Harlow',
    });

    await hub('/inventory/admin/requests', page.getByRole('heading', { name: 'Gear Requests', level: 2 }));
    await shot('hook', async () => {
      await beat(1.5);
      await ring(page.getByText('Palms wore through.').locator('xpath=ancestor::*[.//button][1]'));
    });
    await shot('list', async () => {
      await ring(page.getByRole('main').getByRole('combobox').first());
      await beat(5);
      await ring(null);
      await tap(page, review);
      await dialog.waitFor();
    });
    await shot('read', async () => {
      await beat(1.5);
      await ring(dialog.getByText('Size requested:').locator('xpath=ancestor::p'));
      await beat(1.8);
      await ring(dialog.getByText('Availability:').locator('xpath=ancestor::p'));
    });
    const answer = (name: string) => dialog.getByRole('button', { name });
    await shot('answers', async () => {
      await centre(page, answer('Decline'));
      await beat(2);
      await ring(answer('Approve & fulfill now'));
      await beat(3);
      await ring(answer('Approve for later fulfillment'));
      await beat(3.5);
      await ring(answer('Decline'));
    });
    await shot('notes', async () => {
      await type(dialog.getByRole('textbox', { name: /Review Notes/ }), 'Come by the gear room tonight.');
      await ring(dialog.getByRole('textbox', { name: /Review Notes/ }));
    });
    await shot('fulfill', async () => {
      await tap(page, answer('Approve & fulfill now'));
      const how = dialog.getByRole('combobox', {
        name: 'Final fulfillment method',
      });
      await how.waitFor();
      await settle(page);
      await ring(how);
      await beat(2);
      await ring(dialog.getByRole('combobox', { name: 'Item to fulfill with' }));
      await beat(1.2);
      await ring(dialog.getByRole('spinbutton', { name: 'Quantity' }));
      await beat(0.8);
      await ring(null);
      await tap(page, dialog.getByRole('button', { name: 'Fulfill Request' }));
      await dialog.waitFor({ state: 'hidden' });
      await settle(page);
    });
    await shot('done', async () => {
      await choose(page, page.getByRole('main').getByRole('combobox').first(), 'fulfilled');
      await page.getByText('Requested by Ben Harlow').waitFor();
      await ring(page.getByText('Requested by Ben Harlow').locator('xpath=..'));
    });
    await shot('halfway', () => beat(1));
  }
);
