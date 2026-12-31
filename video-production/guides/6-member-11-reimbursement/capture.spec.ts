import { expect, test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, choose, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { MEMBER_PERMISSIONS, OUTLINE, fillEmtRequest } from './flow';
import { PREFERRED, mockReimbursements, state } from './reimbursement';
import { menuEntry } from '../../lib/sideMenu';

/**
 * Member Guide, Chapter 7 — "Reimbursement Requests", as an ordinary member
 * (the seeded Member position's grants, which carry `finance.request`) on a
 * landscape tablet.
 *
 * Finance › My Reimbursement Requests › New Reimbursement Request: an EMT
 * school request is filled in and saved (`POST /finance/reimbursement-requests`,
 * body asserted). On the draft, the missing Course outline is attached
 * (multipart upload, label and file name asserted) and the draft submitted
 * (`POST …/submit`, asserted); the type's per-request limit is a warning, so
 * the "Its approvers will be told:" box shows and Submit goes through. Then a
 * conference draft over the type's yearly limit, a blocking gate: Submit is
 * disabled and the reason is listed. See reimbursement.ts for the rules the
 * mock follows.
 */

const SCREEN = { width: 1180, height: 820 };

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 6-member-11-reimbursement', async ({ page }) => {
  test.setTimeout(600_000);
  await prepare(page);
  await signIn(page, { permissions: MEMBER_PERMISSIONS });
  await mockReimbursements(page);
  await page.goto('/events');

  const main = page.getByRole('main');
  const nav = page.getByRole('navigation', { name: 'Side navigation' });
  const finance = menuEntry(nav, { name: 'Finance', exact: true });
  await finance.waitFor({ timeout: 15_000 });
  await settle(page);

  await recordShots(page, '6-member-11-reimbursement', async (shot) => {
    await shot('menu', async () => {
      await centre(page, finance);
      await page.waitForTimeout(800);
      await tap(page, finance);
      const mine = menuEntry(nav, { name: 'My Reimbursement Requests', exact: true });
      await page.waitForTimeout(500);
      await tap(page, mine);
      await page.waitForURL('**/finance/reimbursement-requests');
      await expect(main.getByRole('heading', { name: 'My Reimbursement Requests' })).toBeVisible();
      await expect(main.getByText('State fire conference, spring')).toBeVisible();
      await settle(page);
    });

    await shot('new', async () => {
      await tap(page, main.getByRole('link', { name: 'New Reimbursement Request' }));
      await page.waitForURL('**/finance/reimbursement-requests/new');
      await expect(main.getByRole('heading', { name: 'New Reimbursement Request' })).toBeVisible();
      await settle(page);
      await choose(page, main.locator('#requestTypeId'), 'rt-emt');
      await page.waitForTimeout(500);
      await choose(page, main.locator('#fiscalYearId'), 'fy-2027');
      await page.waitForTimeout(500);
      await tap(page, main.locator('#title'));
      await main.locator('#title').pressSequentially('EMT-Basic course, spring term', { delay: 30 });
    });

    await shot('vendor', async () => {
      const vendor = main.locator('#vendor');
      await expect(
        main.getByText(`Preferred: ${PREFERRED}. Choosing another asks for Price comparison.`)
      ).toBeVisible();
      await centre(page, vendor);
      await tap(page, vendor);
      await vendor.pressSequentially(PREFERRED, { delay: 25 });
      await page.waitForTimeout(800);
    });

    await shot('costs', async () => {
      await fillEmtRequest(page, { head: false });
      const save = main.getByRole('button', { name: 'Save draft' });
      await centre(page, save);
      await tap(page, save);
      await page.waitForURL('**/finance/reimbursement-requests/5d2e8f4a-1c3b-4e7a-9f60-2b8d7c1e4a90');
      expect(state.created).toEqual([
        {
          requestTypeId: 'rt-emt',
          fiscalYearId: 'fy-2027',
          title: 'EMT-Basic course, spring term',
          description: 'I start on Engine 2 in the spring. The department needs two more EMTs on that crew.',
          vendor: PREFERRED,
          startDate: '2027-01-11',
          endDate: '2027-05-07',
          costLines: [
            { label: 'Tuition', amount: '1150.00' },
            { label: 'Books', amount: '135.00' },
          ],
        },
      ]);
      await settle(page);
    });

    await shot('attach', async () => {
      const blocked = main.getByText('Before this can be submitted:');
      await expect(blocked).toBeVisible();
      await expect(main.getByText('Attach Course outline.')).toBeVisible();
      await expect(main.getByRole('button', { name: 'Submit for Approval' })).toBeDisabled();
      await centre(page, main.getByRole('heading', { name: 'Files' }));
      await choose(page, main.getByLabel('What it is'), 'Course outline');
      await page.waitForTimeout(400);
      const chooser = page.waitForEvent('filechooser');
      await tap(page, main.getByText('Attach a file', { exact: true }));
      await (await chooser).setFiles(OUTLINE);
      await expect(main.getByText('riverside-emt-course-outline.pdf', { exact: false })).toBeVisible();
      expect(state.uploads).toEqual([
        expect.objectContaining({ label: 'Course outline', fileName: 'riverside-emt-course-outline.pdf' }),
      ]);
      await page.waitForTimeout(800);
    });

    await shot(
      'submit',
      async () => {
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
        await page.waitForTimeout(700);
        await expect(main.getByText('Before this can be submitted:')).toHaveCount(0);
        const told = main.getByText('Its approvers will be told:');
        await expect(told).toBeVisible();
        await expect(
          main.getByText('One request of this type may ask for up to $1,000.00; this one asks for $1,285.00.')
        ).toBeVisible();
        await page.waitForTimeout(1800);
        const submit = main.getByRole('button', { name: 'Submit for Approval' });
        await expect(submit).toBeEnabled();
        await tap(page, submit);
        await expect.poll(() => state.submitted).toEqual(['5d2e8f4a-1c3b-4e7a-9f60-2b8d7c1e4a90']);
        await expect(main.getByText('Pending approval').first()).toBeVisible();
        await expect(main.getByText('When it was submitted, its approvers were told:')).toBeVisible();
        const waiting = main.getByText('Waiting on Training Officer position', { exact: true });
        await expect(waiting).toBeVisible();
        await page.waitForTimeout(800);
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
      await page.waitForTimeout(1500);
    });
  });
  expect(state.submitted).toEqual(['5d2e8f4a-1c3b-4e7a-9f60-2b8d7c1e4a90']);
});
