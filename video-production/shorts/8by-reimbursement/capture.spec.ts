import { expect, test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, choose, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { MEMBER_PERMISSIONS, OUTLINE, fillEmtRequest } from '../../guides/6-member-11-reimbursement/flow';
import { PREFERRED, mockReimbursements, state } from '../../guides/6-member-11-reimbursement/reimbursement';

/**
 * Short 8BY — "Ask Before You Pay for That Class", on a phone, as an ordinary
 * member (the seeded Member position, which carries `finance.request`).
 *
 * My Reimbursement Requests › New Reimbursement Request: an EMT school
 * request is filled in and saved (create body asserted), the course outline
 * attached (multipart label and file name asserted) and the draft submitted
 * (asserted). Then a conference draft over its type's yearly limit, a
 * blocking gate: Submit for Approval is disabled and the reason is listed.
 * The mock is the guide's (6-member-11-reimbursement/reimbursement.ts).
 */

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8by-reimbursement', async ({ page }) => {
  test.setTimeout(600_000);
  await prepare(page);
  await signIn(page, { permissions: MEMBER_PERMISSIONS });
  await mockReimbursements(page);
  await page.goto('/finance/reimbursement-requests');

  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: 'My Reimbursement Requests' })).toBeVisible({ timeout: 15_000 });
  await expect(main.getByText('State fire conference, spring')).toBeVisible();
  await settle(page);

  await recordShots(page, '8by-reimbursement', async (shot) => {
    await shot('list', async () => {
      await page.waitForTimeout(1500);
    });

    await shot('form', async () => {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(600);
      await tap(page, main.getByRole('link', { name: 'New Reimbursement Request' }));
      await page.waitForURL('**/finance/reimbursement-requests/new');
      await settle(page);
      await fillEmtRequest(page, { head: true });
      const save = main.getByRole('button', { name: 'Save draft' });
      await centre(page, save);
      await tap(page, save);
      await page.waitForURL('**/finance/reimbursement-requests/5d2e8f4a-1c3b-4e7a-9f60-2b8d7c1e4a90');
      expect(state.created).toEqual([
        expect.objectContaining({
          requestTypeId: 'rt-emt',
          fiscalYearId: 'fy-2027',
          vendor: PREFERRED,
          costLines: [
            { label: 'Tuition', amount: '1150.00' },
            { label: 'Books', amount: '135.00' },
          ],
        }),
      ]);
      await expect(main.getByText('Attach Course outline.')).toBeVisible();
      await settle(page);
    });

    await shot(
      'submit',
      async () => {
        await expect(main.getByRole('button', { name: 'Submit for Approval' })).toBeDisabled();
        await choose(page, main.getByLabel('What it is'), 'Course outline');
        await page.waitForTimeout(300);
        const chooser = page.waitForEvent('filechooser');
        await tap(page, main.getByText('Attach a file', { exact: true }));
        await (await chooser).setFiles(OUTLINE);
        await expect(main.getByText('riverside-emt-course-outline.pdf', { exact: false })).toBeVisible();
        expect(state.uploads).toEqual([
          expect.objectContaining({ label: 'Course outline', fileName: 'riverside-emt-course-outline.pdf' }),
        ]);
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
        await page.waitForTimeout(700);
        const submit = main.getByRole('button', { name: 'Submit for Approval' });
        await expect(submit).toBeEnabled();
        await tap(page, submit);
        await expect.poll(() => state.submitted).toEqual(['5d2e8f4a-1c3b-4e7a-9f60-2b8d7c1e4a90']);
        await expect(main.getByText('Pending approval').first()).toBeVisible();
        const waiting = main.getByText('Waiting on Training Officer position', { exact: true });
        await expect(waiting).toBeVisible();
        await page.waitForTimeout(600);
        await centre(page, waiting);
      },
      async () => {
        await page.goto('/finance/reimbursement-requests/7b9c1d2e-3f4a-4b5c-8d6e-9f0a1b2c3d4e');
        await expect(main.getByRole('heading', { name: 'Fire-rescue leadership summit' })).toBeVisible();
        await settle(page);
      }
    );

    await shot('blocked', async () => {
      await expect(main.getByRole('button', { name: 'Submit for Approval' })).toBeDisabled();
      const reason = main.getByText(
        'A member may ask for up to $800.00 of this type in a budget year; $450.00 is already requested or approved.'
      );
      await expect(reason).toBeVisible();
      await page.waitForTimeout(1500);
      await centre(page, reason);
    });
  });
  expect(state.submitted).toEqual(['5d2e8f4a-1c3b-4e7a-9f60-2b8d7c1e4a90']);
});
