import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import { LIBRARY, MODULE_CONFIG, TRAUMA, TRAUMA_ITEM } from '../15-skills-01-sheet/skills';

/**
 * Skills Testing, Chapter 3 — "No Signal", on a landscape tablet.
 *
 * An examiner opens John Smith's trauma evaluation with signal and scores the
 * first step. The browser is then taken offline (Playwright's own network
 * emulation, and every API route refuses while it is): the offline banner
 * appears, the next tap is autosaved to the device ("Saved on this device"),
 * and the scorecard is finished and submitted with no signal ("Submitted on
 * this device"). Sign Out asks first, because the evaluation has not been
 * sent; the examiner stays signed in. The signal returns, but an officer
 * voided the test meanwhile, so the queued save is refused with the server's
 * own reason and the red banner offers to discard it. Asserted: no request
 * reached the server while offline, the refused save carried the offline
 * scoring, and nothing was completed. Every name is invented.
 */

const SCREEN = { width: 1180, height: 820 };
const TEST_ID = 'test-js-1';
const REFUSAL = 'Cannot update a voided test';

const startedAt = new Date(Date.now() - 4 * 60_000).toISOString();

const state = {
  offline: false,
  voided: false,
  refusedSaves: [] as Record<string, unknown>[],
  completed: false,
  current: {
    id: TEST_ID,
    organization_id: 'org-demo',
    template_id: TRAUMA.id,
    template_name: TRAUMA_ITEM.name,
    candidate_id: 'u-jsmith',
    candidate_name: 'John Smith',
    examiner_id: 'e2e-user-id',
    examiner_name: 'Alex Tester',
    status: 'in_progress',
    result: 'incomplete',
    is_practice: false,
    version: 1,
    section_results: [],
    created_at: startedAt,
    updated_at: startedAt,
    started_at: startedAt,
    template_sections: TRAUMA.sections,
    template_time_limit_seconds: 600,
    template_require_all_critical: true,
  } as Record<string, unknown>,
};

async function mockTesting(page: Page) {
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, MODULE_CONFIG));
  await page.route('**/api/v1/training/programs/requirements**', (route) => json(route, []));
  const base = '/api/v1/training/skills-testing';
  await page.route(
    (url) => url.pathname.startsWith(base),
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.slice(base.length);
      if (path === '/templates') return json(route, [TRAUMA_ITEM, ...LIBRARY]);
      if (path === '/templates/tpl-trauma') return json(route, TRAUMA);
      if (path === `/tests/${TEST_ID}` && request.method() === 'PUT') {
        if (state.voided) {
          state.refusedSaves.push(request.postDataJSON() as Record<string, unknown>);
          return json(route, { detail: REFUSAL }, 400);
        }
        const body = request.postDataJSON() as Record<string, unknown>;
        state.current = { ...state.current, ...body, version: Number(state.current.version) + 1 };
        return json(route, state.current);
      }
      if (path === `/tests/${TEST_ID}/complete`) {
        state.completed = true;
        return json(route, { detail: REFUSAL }, 400);
      }
      if (path === `/tests/${TEST_ID}`) return json(route, state.current);
      if (path === '/tests') return json(route, { items: [], total: 0 });
      return json(route, []);
    }
  );
  // Registered last so it runs first: while "offline", nothing is answered.
  await page.route(
    (url) => url.pathname.startsWith('/api/'),
    async (route) => (state.offline ? route.abort('internetdisconnected') : route.fallback())
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 15-skills-11-no-signal', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, { permissions: ['training.view'] });
  await mockTesting(page);
  await page.goto(`/training/skills-testing/test/${TEST_ID}/active`);
  await settle(page);

  const main = page.getByRole('main');
  const pass = main.getByRole('button', { name: 'PASS' });
  const stepTimer = (verb: string) =>
    main.getByRole('button', { name: `${verb} timer for Controls major bleeding within 60 seconds` });
  await pass.first().waitFor({ timeout: 15_000 });
  await settle(page);

  const goOffline = async (offline: boolean) => {
    state.offline = offline;
    await page.context().setOffline(offline);
  };

  await recordShots(page, '15-skills-11-no-signal', async (shot) => {
    // ── When the signal drops ──

    await shot('scoring', async () => {
      await centre(page, main.getByText('John Smith', { exact: true }).first());
      await page.waitForTimeout(800);
      await tap(page, pass.nth(0));
      await expect(pass.nth(0)).toHaveAttribute('aria-pressed', 'true');
    });

    await shot('drop', async () => {
      await goOffline(true);
      const offline = main.getByText(/^No signal\. Your scoring is saved on this device/);
      await expect(offline).toBeVisible();
      await centre(page, offline);
      await page.waitForTimeout(1200);
      await tap(page, pass.nth(1));
      await expect(pass.nth(1)).toHaveAttribute('aria-pressed', 'true');
      await centre(page, offline);
    });

    // The Save button writes at once; the autosave would take up to 30
    // seconds, held on screen.
    await shot('saved', async () => {
      await tap(page, main.getByRole('button', { name: 'Save', exact: true }));
      await expect(page.getByText('Saved on this device — it will be sent when you are back online')).toBeVisible();
      const line = main.getByText('Saved on this device', { exact: true });
      await expect(line).toBeVisible();
      await centre(page, line);
      await page.waitForTimeout(1500);
    });

    // ── Two habits ──

    await shot('habit', async () => {
      await page.waitForTimeout(1000);
    });

    await shot('finish', async () => {
      const next = main.getByRole('button', { name: 'Next' });
      await tap(page, next);
      await main.getByRole('heading', { name: 'Primary Survey' }).waitFor();
      const three = main.getByRole('button', { name: '3', exact: true });
      await tap(page, three);
      await expect(three).toHaveAttribute('aria-pressed', 'true');
      await tap(page, main.getByRole('button', { name: 'Candidate did none of these' }));
      await centre(page, stepTimer('Start'));
      await tap(page, stepTimer('Start'));
      await page.waitForTimeout(2500);
      await tap(page, stepTimer('Stop'));
    });

    await shot('submit', async () => {
      await tap(page, main.getByRole('button', { name: 'Finish & Review' }));
      await main.getByRole('heading', { name: /^Check the scorecard/ }).waitFor();
      await settle(page);
      await tap(page, main.getByRole('button', { name: 'Submit Test' }));
      const confirmation = page.getByRole('dialog', { name: 'Submit this test?' });
      await tap(page, confirmation.getByRole('button', { name: 'Submit', exact: true }));
      await main.getByRole('heading', { name: 'Submitted on this device' }).waitFor();
      await settle(page);
    });

    await shot('browsers', async () => {
      await page.waitForTimeout(2000);
    });

    // ── Signing out ──

    await shot('signout', async () => {
      await tap(page, page.getByRole('button', { name: 'Logout' }).first());
      const confirmLogout = page.getByRole('dialog', { name: 'Confirm Logout' });
      await tap(page, confirmLogout.getByRole('button', { name: 'Logout' }));
      await page.getByRole('dialog', { name: 'Scored evaluations have not been sent' }).waitFor();
      await page.waitForTimeout(1500);
    });

    await shot('stay', async () => {
      const warning = page.getByRole('dialog', { name: 'Scored evaluations have not been sent' });
      await expect(warning).toContainText('1 skills evaluation scored on this device has not reached the server.');
      await page.waitForTimeout(2000);
      await tap(page, warning.getByRole('button', { name: 'Stay signed in' }));
      await expect(warning).toHaveCount(0);
      await expect(main.getByRole('heading', { name: 'Submitted on this device' })).toBeVisible();
    });

    await shot('idle', async () => {
      await page.waitForTimeout(1500);
    });

    // ── When it's refused ──

    await shot('refused', async () => {
      state.voided = true;
      state.current = { ...state.current, status: 'voided', voided_by_name: 'Riya Patel' };
      await goOffline(false);
      await expect(
        page.getByRole('alert').filter({ hasText: 'The server did not accept this evaluation' })
      ).toBeVisible({ timeout: 20_000 });
      await settle(page);
    });

    await shot('discard', async () => {
      const banner = page.getByRole('alert').filter({ hasText: 'The server did not accept this evaluation' });
      await expect(banner).toContainText(`${REFUSAL}. The scoring is still saved on this device.`);
      await centre(page, banner.getByRole('button', { name: 'Discard from this device' }));
      await page.waitForTimeout(2000);
    });

    await shot('outro', async () => {
      await page.waitForTimeout(1000);
    });
  });

  // The refused save is the one queued offline: it carries the second step,
  // tapped after the signal dropped.
  const refused = state.refusedSaves[0] as
    { section_results?: { criteria_results: { criterion_label?: string; passed?: boolean | null }[] }[] } | undefined;
  const mechanism = refused?.section_results?.[0]?.criteria_results.find((c) =>
    String(c.criterion_label).startsWith('Determines the mechanism')
  );
  expect(mechanism?.passed).toBe(true);
  expect(state.completed).toBe(false);
});
