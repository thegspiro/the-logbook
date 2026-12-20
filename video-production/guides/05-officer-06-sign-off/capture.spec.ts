import { expect, test, type Locator, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, decoyOrigin, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { APPROVAL_NOTE, ID, LATE, LATE_NOTE, ROSTER, SCHEDULED_MINUTES, SCREEN, TOKEN, mock, state } from './signoff';

/**
 * Training Officer Part 1, Chapter 4 — "Finalizing a training session", the
 * sign-off half, on a landscape tablet.
 *
 * Yesterday morning's "Vehicle Extrication: Stabilization and Cutting" is a
 * Training event that has ended with eight members checked in and out, and
 * attendance still open. The officer opens Edit training details, ticks
 * Require sign-off under Training completion on the Training Info step (the
 * Approval deadline field appears at its default of 7), and saves (the PATCH
 * is asserted to carry both). Finalize Attendance's dialog carries the
 * sign-off line; finalizing reports eight members waiting for approval, and
 * the Training details card offers Review and approve. On the approval page
 * one member's approved minutes are raised from 170, first to a mistyped 2400
 * (the over-the-session warning shows) and then to the full 240, with a note;
 * an approval note is added, and Approve and record is confirmed (the POST is
 * asserted to carry the note, the one override and every other row
 * unchanged). Back on the event, the card reads Approved.
 *
 * Followed as the app runs it: the approval page needs training.manage
 * (TrainingApprovalPage; the backend's GET and POST /training/sessions/
 * approve/{token}), the email goes to holders of the Training Officer
 * position (training_session_service), and an approver on the roster is
 * refused. Every name, course and number is invented.
 */

/** Rest the (unseen) pointer on a toast: react-hot-toast holds every toast while one is hovered. */
async function holdToast(page: Page, toast: Locator) {
  const box = await toast.boundingBox();
  if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 05-officer-06-sign-off', async ({ page }) => {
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
  await signIn(page, { permissions: TEST_USER.permissions });
  // Let the sign-in page's own requests finish on the fixtures, so none lands
  // on the catch-all while this guide's routes are still being registered.
  await page.waitForLoadState('networkidle');
  await mock(page);
  await page.goto(`/events/${ID}`);

  const main = page.getByRole('main');
  const finalize = main.getByRole('button', { name: 'Finalize Attendance' });
  await finalize.waitFor({ timeout: 15_000 });
  const card = main
    .locator('div.card', { has: page.getByRole('heading', { name: 'Training details', exact: true }) })
    .last();
  await card.getByText('EXT-120 - Vehicle Extrication Skills').waitFor();
  await settle(page);
  const late = ROSTER.find((r) => r.user_name === LATE);
  if (!late) throw new Error('no late member');

  await recordShots(page, '05-officer-06-sign-off', async (shot) => {
    await shot('intro', async () => {
      await centre(page, card);
      await expect(card.getByText(/Requires sign-off/)).toHaveCount(0);
    });
    await shot('edit', async () => {
      const edit = card.getByRole('link', { name: 'Edit training details' });
      await tap(page, edit);
      await page.waitForURL(`**/events/${ID}/edit?step=training`);
      await main.getByRole('heading', { name: /Training Information/ }).waitFor();
      await settle(page);
    });
    const signOff = main.getByRole('checkbox', { name: 'Require sign-off' });
    await shot('box', async () => {
      await expect(signOff).not.toBeChecked();
      await centre(page, main.getByRole('heading', { name: 'Training completion' }));
      await page.waitForTimeout(600);
      await centre(page, signOff);
    });
    await shot('tick', async () => {
      await tap(page, signOff);
      await expect(signOff).toBeChecked();
      const deadline = main.getByLabel(/Approval deadline \(days\)/);
      await expect(deadline).toHaveValue('7');
      await centre(page, deadline);
    });
    await shot('save', async () => {
      await tap(page, main.getByRole('button', { name: 'Next', exact: true }));
      await main.getByRole('heading', { name: 'Settings', exact: true }).waitFor();
      await settle(page);
      // The step change moves focus to the new step's heading, which scrolls;
      // let that finish before measuring the next press.
      const next = main.getByRole('button', { name: 'Next', exact: true });
      await centre(page, next);
      await tap(page, next);
      const save = main.getByRole('button', { name: 'Save Changes' });
      await save.waitFor();
      await settle(page);
      const signOffRow = main.getByText('Required: a training officer, within 7 days');
      await centre(page, signOffRow);
      await page.waitForTimeout(1500);
      await centre(page, save);
      await tap(page, save);
      await expect.poll(() => state.patches.length).toBe(1);
      const details = state.patches[0]?.training_details as Record<string, unknown> | undefined;
      expect(details?.require_completion_confirmation).toBe(true);
      expect(details?.approval_deadline_days).toBe(7);
      await page.waitForURL(`**/events/${ID}`);
      const badge = card.getByText('Requires sign-off by a training officer');
      await badge.waitFor();
      await settle(page);
      await centre(page, badge);
    });
    const dialog = page.getByRole('dialog');
    await shot('finalize', async () => {
      await centre(page, finalize);
      await tap(page, finalize);
      await dialog.getByText(/Credit waits for a training officer.s approval/).waitFor();
      await page.waitForTimeout(400);
    });
    await shot('finalized', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Finalize and close' }));
      await expect.poll(() => state.finalizes).toBe(1);
      const done = page.getByText('Attendance finalized. Waiting for training officer approval (8 members)');
      await done.waitFor();
      await holdToast(page, done);
    });
    const review = card.getByRole('link', { name: 'Review and approve' });
    await shot('waiting', async () => {
      await card.getByText(/Waiting for sign-off by a training officer \(8 members\)/).waitFor();
      await page.mouse.move(SCREEN.width - 8, SCREEN.height - 8);
      await centre(page, review);
    });
    await shot('held', async () => {
      await centre(page, card.getByText(/Waiting for sign-off/));
      await page.waitForTimeout(600);
    });
    await shot('page', async () => {
      await tap(page, review);
      await page.waitForURL(`**/training/approve/${TOKEN}`);
      await main.getByRole('heading', { name: /Roster \(8\)/ }).waitFor();
      await settle(page);
      await main.getByText('Approve by', { exact: true }).waitFor();
      await main.getByText(/these members' training records show In Progress/).waitFor();
    });
    await shot('roster', async () => {
      await centre(page, main.getByRole('columnheader', { name: 'Credited minutes' }));
    });
    const minutes = main.getByLabel(`Approved minutes for ${LATE}`);
    await shot('adjust', async () => {
      await centre(page, minutes);
      await expect(minutes).toHaveValue('170');
      await page.waitForTimeout(1200);
      await tap(page, minutes);
      await minutes.press('Control+A');
      await minutes.pressSequentially('2400', { delay: 220 });
    });
    await shot('typo', async () => {
      await main.getByText(`More than the ${String(SCHEDULED_MINUTES)}-minute session`).waitFor();
      await page.waitForTimeout(600);
    });
    await shot('fix', async () => {
      await minutes.press('Backspace');
      await page.waitForTimeout(500);
      await expect(minutes).toHaveValue('240');
      await expect(main.getByText(/-minute session$/)).toHaveCount(0);
      const note = main.getByLabel(`Note for ${LATE}`);
      await tap(page, note);
      await note.pressSequentially(LATE_NOTE, { delay: 45 });
    });
    await shot('notes', async () => {
      const notes = main.getByLabel('Approval notes (optional)');
      await centre(page, notes);
      await tap(page, notes);
      await notes.pressSequentially(APPROVAL_NOTE, { delay: 40 });
    });
    const confirm = page.getByRole('dialog', { name: 'Record training credit?' });
    await shot('approve', async () => {
      await tap(page, main.getByRole('button', { name: 'Approve and record' }));
      await confirm.getByText(/Records 8 members' training credit/).waitFor();
      await page.waitForTimeout(400);
    });
    await shot('done', async () => {
      await tap(page, confirm.getByRole('button', { name: 'Approve and record' }));
      await expect.poll(() => state.approvals.length).toBe(1);
      expect(state.approvals[0]?.approval_notes).toBe(APPROVAL_NOTE);
      const sent = state.approvals[0]?.attendees as Record<string, unknown>[];
      expect(sent).toHaveLength(ROSTER.length);
      for (const row of sent) {
        expect(row.approved).toBe(true);
        if (row.user_id === late.user_id) {
          expect(row.override_duration_minutes).toBe(240);
          expect(row.notes).toBe(LATE_NOTE);
        } else {
          expect(row.override_duration_minutes).toBeNull();
          expect(row.notes).toBeNull();
        }
      }
      const done = page.getByText('Training credit recorded for 8 members');
      await done.waitFor();
      await page.waitForURL(`**/events/${ID}`);
      await card.getByText(/^Approved /).waitFor();
      await settle(page);
      await centre(page, card.getByText(/^Approved /));
      await holdToast(page, done);
    });
    await shot('outro', async () => {
      await page.mouse.move(SCREEN.width - 8, SCREEN.height - 8);
      await page.waitForTimeout(800);
    });
  });

  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
