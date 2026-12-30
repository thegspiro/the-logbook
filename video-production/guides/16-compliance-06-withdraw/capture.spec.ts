import { expect, test, type Locator, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { mockClearance } from '../../lib/clearance';
import { SCALE, ZONE, centre, decoyOrigin, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { DRIVER, EMT, MEMBER, MEMBER_NAME, PERMISSIONS, REASON, SCREEN, mock, state } from './withdraw';

/**
 * Training Officer Part 2, December 2026 insert — "Withdrawing a
 * Qualification", on a landscape tablet.
 *
 * Rowan Castellano's profile holds two qualifications: EMT, from a training
 * record, and Driver / Operator, entered directly. The officer withdraws EMT
 * with a reason (the DELETE is asserted to name the source and carry the
 * reason in its body); the card stays, marked Withdrawn with the date, the
 * officer and the reason. Restore brings it back In force (the POST is
 * asserted). Driver / Operator's button is Remove, its dialog asks for no
 * reason, and removing it deletes the line.
 *
 * Followed as the app runs it: QualificationsSection's dialogs and labels,
 * and QualificationService.revoke / restore behind DELETE and POST
 * /users/{id}/qualifications/{code}[/restore]. A withdrawn card has no
 * window in force (windows_of, _current_on), so shift eligibility counts it
 * on no date. The officer holds members.manage, which EMT, a built-in
 * qualification, needs. Every name is invented.
 */

/** Rest the (unseen) pointer on a toast: react-hot-toast holds every toast while one is hovered. */
async function holdToast(page: Page, toast: Locator) {
  const box = await toast.boundingBox();
  if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 16-compliance-06-withdraw', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*?\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await decoyOrigin(page);
  await signIn(page, { permissions: PERMISSIONS });
  await page.waitForLoadState('networkidle');
  await mock(page);
  await mockClearance(page);
  await page.goto(`/members/${MEMBER.id}?tab=training`);

  const main = page.getByRole('main');
  const card = main.locator('div.card', { has: page.getByRole('heading', { name: 'Qualifications', exact: true }) });
  const row = (label: string) => card.locator('li', { has: page.getByText(label, { exact: true }) });
  const emt = row(EMT);
  const driver = row(DRIVER);
  await emt.getByText('From a training record').waitFor({ timeout: 15_000 });
  await settle(page);
  const dialog = page.getByRole('dialog');

  await recordShots(page, '16-compliance-06-withdraw', async (shot) => {
    await shot('intro', async () => {
      // The profile's top first: the EMT Basic completion behind the EMT card.
      await page.waitForTimeout(2500);
      await centre(page, card);
      await expect(emt.getByText('In force', { exact: true })).toBeVisible();
    });
    await shot('kinds', async () => {
      await centre(page, emt.getByText('From a training record'));
      await page.waitForTimeout(1800);
      await centre(page, driver.getByText('Entered directly', { exact: false }));
    });
    await shot('open', async () => {
      const withdraw = emt.getByRole('button', { name: `Withdraw ${EMT}` });
      await expect(emt.getByRole('button', { name: `Remove ${EMT}` })).toHaveCount(0);
      await centre(page, withdraw);
      await withdraw.hover();
      await page.waitForTimeout(900);
      await tap(page, withdraw);
      await dialog.getByRole('heading', { name: 'Withdraw qualification?' }).waitFor();
    });
    await shot('dialog', async () => {
      await expect(
        dialog.getByText(`${MEMBER_NAME} will no longer be cleared for the shift seats ${EMT} unlocks.`, {
          exact: false,
        })
      ).toBeVisible();
      await expect(
        dialog.getByText('Completing the course again will not bring it back', { exact: false })
      ).toBeVisible();
    });
    await shot('reason', async () => {
      const reason = dialog.locator('#qualification-withdraw-reason');
      await tap(page, reason);
      await reason.pressSequentially(REASON, { delay: 35 });
    });
    await shot('withdrawn', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Withdraw', exact: true }));
      await expect.poll(() => state.removals.length).toBe(1);
      expect(state.removals[0]).toEqual({ code: 'emt', source: 'training_record', body: { reason: REASON } });
      await dialog.waitFor({ state: 'detached' });
      const line = emt.getByText(`: ${REASON}`, { exact: false });
      await line.waitFor();
      await expect(emt.getByText('Withdrawn', { exact: true })).toBeVisible();
      await page.mouse.move(SCREEN.width - 8, SCREEN.height - 8);
      await centre(page, line);
    });
    await shot('means', async () => {
      await expect(emt.getByText('In force', { exact: true })).toHaveCount(0);
      await centre(page, emt);
    });
    await shot('restore', async () => {
      const restore = emt.getByRole('button', { name: `Restore ${EMT}` });
      await tap(page, restore);
      await dialog.getByRole('heading', { name: 'Restore qualification?' }).waitFor();
      await expect(dialog.getByText('it is removed from this record instead', { exact: false })).toBeVisible();
    });
    await shot('restored', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Restore', exact: true }));
      await expect.poll(() => state.restores).toEqual(['emt']);
      await dialog.waitFor({ state: 'detached' });
      await emt.getByText('In force', { exact: true }).waitFor();
      const done = page.getByText('Qualification restored');
      await done.waitFor();
      await centre(page, emt);
      await holdToast(page, done);
    });
    await shot('manual', async () => {
      await page.mouse.move(SCREEN.width - 8, SCREEN.height - 8);
      const remove = driver.getByRole('button', { name: `Remove ${DRIVER}` });
      await centre(page, remove);
      await tap(page, remove);
      await dialog.getByRole('heading', { name: 'Remove qualification?' }).waitFor();
      await expect(dialog.locator('textarea')).toHaveCount(0);
    });
    await shot('removed', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Remove', exact: true }));
      await expect.poll(() => state.removals.length).toBe(2);
      expect(state.removals[1]).toEqual({ code: 'driver_operator', source: 'manual', body: null });
      await dialog.waitFor({ state: 'detached' });
      await expect(driver).toHaveCount(0);
      await centre(page, card);
    });
  });

  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
