import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8CD — "Decide What a Suspension Blocks", on a phone, as a membership
 * officer holding members.manage.
 *
 * Members Settings › Suspension (`/members/admin/settings/suspension`), on a
 * department that never changed it: all three switches off. Suspended members
 * may attend training and events is turned on, and the section's autosave
 * writes it at once (asserted: one PATCH /organization/settings/suspension
 * carrying all three switches, events on, the other two off), with the
 * header's pill reading "All changes saved". The settings screens report a
 * save in that pill, not in a toast (useSettingsAutosave toasts failures only).
 *
 * The narration about what each switch does is the enforcement in
 * backend/app/services/suspension_policy.py: sign-in is limited to
 * SUSPENDED_MEMBER_PERMISSIONS and SUSPENDED_WRITE_ENDPOINTS, the events
 * switch gates RSVP, being added and check-in, and with the shifts switch off
 * a suspension releases future seats (member_shift_release_service.py).
 *
 * Every GET that reaches the fixtures' catch-all (which answers `{}`) is
 * recorded and fails the capture.
 */

const state = {
  suspension: { may_sign_in: false, may_attend_events: false, may_work_shifts: false },
  patches: [] as Record<string, unknown>[],
  unmocked: new Set<string>(),
};

async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  // The navigation and the app shell ask these on every page.
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'scheduling', 'training'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/organization/settings', (route) =>
    json(route, {
      contact_info_visibility: {
        enabled: true,
        show_email: true,
        show_phone: true,
        show_mobile: true,
      },
      suspension: state.suspension,
    })
  );
  await page.route('**/api/v1/organization/settings/suspension', (route) => {
    const req = route.request();
    if (req.method() !== 'PATCH') return json(route, { detail: 'unexpected' }, 405);
    const body = req.postDataJSON() as typeof state.suspension;
    state.patches.push(body);
    state.suspension = { ...body };
    return json(route, state.suspension);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8cd-suspension-blocks', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await signIn(page, { permissions: ['members.view', 'members.manage'] });
  await mock(page);
  await page.goto('/members/admin/settings/suspension');

  const main = page.getByRole('main');
  const signInSwitch = main.getByRole('switch', { name: 'Suspended members may sign in' });
  const events = main.getByRole('switch', { name: 'Suspended members may attend training and events' });
  const shifts = main.getByRole('switch', { name: 'Suspended members may be scheduled for shifts' });
  for (const s of [signInSwitch, events, shifts]) {
    await expect(s).toBeEnabled();
    await expect(s).toHaveAttribute('aria-checked', 'false');
  }
  await settle(page);

  await recordShots(page, '8cd-suspension-blocks', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByText('Everything is blocked unless you allow it here.')).toBeVisible();
      await page.waitForTimeout(1500);
      // A phone's section strip scrolls sideways and opens at its start, with
      // the current section off its right edge; bring it into view.
      const tab = main
        .getByRole('navigation', { name: 'Members settings sections' })
        .getByRole('button', { name: 'Suspension' });
      await expect(tab).toHaveAttribute('aria-current', 'page');
      await tab.evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' }));
      await page.waitForTimeout(1200);
    });

    await shot('section', async () => {
      await centre(page, events);
      await page.waitForTimeout(1200);
    });

    await shot('events', async () => {
      await page.waitForTimeout(2200);
      await tap(page, events);
      await expect(events).toHaveAttribute('aria-checked', 'true');
      await expect.poll(() => state.patches.length).toBe(1);
      expect(state.patches[0]).toEqual({ may_sign_in: false, may_attend_events: true, may_work_shifts: false });
      await expect(
        main.getByText('They can RSVP, be added by an officer and check in.', { exact: false })
      ).toBeVisible();
    });

    await shot('saved', async () => {
      const pill = page.getByRole('status').filter({ hasText: 'All changes saved' });
      await pill.waitFor();
      await centre(page, pill);
      await page.waitForTimeout(1200);
    });

    await shot('signin', async () => {
      await centre(page, signInSwitch);
      await expect(signInSwitch).toHaveAttribute('aria-checked', 'false');
      await page.waitForTimeout(1200);
    });

    await shot('shifts', async () => {
      await centre(page, shifts);
      await expect(shifts).toHaveAttribute('aria-checked', 'false');
      await page.waitForTimeout(1200);
    });
  });

  expect(state.patches).toHaveLength(1);
  expect([...state.unmocked]).toEqual([]);
});
