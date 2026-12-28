import { settle, tap } from '../../lib/recorder';
import { danaHoldsUpCard, quartermasterGuide } from '../../lib/quartermaster';

/**
 * The Quartermaster's Guide, Episode 3 — "Hand Gear to One Member".
 *
 * Dana's card scanned, four things added, and one of them a radio another
 * member already holds, so the result has something to read.
 */
quartermasterGuide(
  '22-quartermaster-03-hand',
  'hand gear to one member',
  '/inventory/admin/quartermaster',
  async ({ page, shot, ring, beat, scan, type }) => {
    const dialog = page.getByRole('dialog').last();
    const find = page.getByRole('textbox', { name: /Item to add/ });

    const counter = page.getByRole('searchbox', { name: 'Find a member by name or number' });
    const handOut = page.getByRole('button', { name: /^Hand out gear to Dana Cole/ });

    await counter.waitFor();
    await danaHoldsUpCard(page);
    await shot('hook', () => beat(1));
    await shot('scan', async () => {
      await beat(1.5);
      await type(counter, 'Dana');
      await ring(handOut);
      await beat(2.5);
      await ring(null);
      await counter.fill('');
      await tap(page, page.getByRole('button', { name: 'Scan ID card' }));
      await handOut.waitFor({ timeout: 30_000 });
      await settle(page);
      await tap(page, handOut);
      await page.getByRole('heading', { name: 'Distribute Items' }).waitFor();
    });
    await shot('check', async () => {
      await beat(1.5);
      await ring(dialog.getByText('Dana Cole').first());
    });
    await shot('howlong', async () => {
      await ring(dialog.getByRole('group', { name: 'Intended duration' }));
      await beat(9);
      await ring(null);
      await tap(page, dialog.getByRole('radio', { name: /Ongoing/ }));
    });
    await shot('add', async () => {
      await scan(find, 'OFD-1027');
      await dialog.getByText('Structural Helmet 1').waitFor();
      await beat(0.8);
      await scan(find, 'OFD-1402');
      await dialog.getByText('Flashlight 2').waitFor();
      await beat(0.8);
      await scan(find, 'OFD-1413');
      await dialog.getByText('Portable Radio 14').waitFor();
      await type(find, 'Work Gloves');
      await tap(page, dialog.getByRole('button', { name: /^Work Gloves — L/ }));
      const many = dialog.getByRole('spinbutton', {
        name: /Quantity of Work Gloves/,
      });
      await many.waitFor();
      await many.fill('2');
      await ring(many);
    });
    await shot('confirm', async () => {
      await tap(page, dialog.getByRole('button', { name: /^Review 4/ }));
      await beat(2.5);
      await tap(page, dialog.getByRole('button', { name: /^Confirm/ }));
      await dialog.getByRole('button', { name: 'Transfer item' }).waitFor();
      await settle(page);
    });
    await shot('results', () => beat(1));
    await shot('transfer', async () => {
      const transfer = dialog.getByRole('button', { name: 'Transfer item' });
      await ring(transfer);
      await beat(4);
      await tap(page, transfer);
      await page.getByRole('dialog', { name: 'Confirm custody transfer' }).waitFor();
    });
  }
);
