import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { inDays, json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8EU — "Pause a Shift Pattern", on a phone, as a scheduling officer
 * (scheduling.manage) in Scheduling administration › Shift Patterns.
 *
 * The A/B/C 24/48 Rotation is paused and resumed: Pause and Resume are each
 * asserted to send exactly PATCH /scheduling/patterns/pat-abc with
 * `{ is_active: false }` / `{ is_active: true }` (handleTogglePattern in
 * frontend/src/pages/scheduling/PatternsTab.tsx). While paused the row reads
 * Paused and both Generate buttons are disabled; the server answers 409 for a
 * paused pattern (generate_shifts_from_pattern in
 * backend/app/api/v1/endpoints/scheduling.py) and the daily generation run
 * selects active patterns only (auto_generate_shifts_for_org).
 *
 * The Weekend Reserve Cover pattern names the Reserve Engine Crew template,
 * which was deactivated because it was in use, so the list response carries
 * `inactive_templates: ['Reserve Engine Crew']` (inactive_templates_by_pattern)
 * and the row shows the "Template inactive" notice with Generate disabled. On
 * Shift Templates, Reactivate is asserted to send PATCH
 * /scheduling/templates/tpl-reserve with `{ is_active: true }`
 * (handleReactivateTemplate in frontend/src/pages/ShiftTemplatesPage.tsx); the
 * mock then recomputes the pattern's inactive templates as the server would,
 * and back on Shift Patterns the notice is gone and Generate is enabled.
 *
 * Every name is invented. Responses are snake_case, as schemas/scheduling.py
 * serializes. Every GET the app makes is answered here or by the E2E
 * fixtures; one the catch-all answers with `{}` fails the capture.
 */

const STAMP = {
  organization_id: 'org-1',
  created_at: `${inDays(-200)}T15:00:00Z`,
  updated_at: `${inDays(-30)}T15:00:00Z`,
  created_by: 'e2e-user-id',
};

const seat = (position: string, required = true) => ({ position, required, allow_administrative_members: false });

const template = (id: string, name: string, extra: Record<string, unknown>) => ({
  id,
  name,
  description: null as string | null,
  start_time_of_day: '07:00',
  end_time_of_day: '07:00',
  duration_hours: 24,
  color: '#991b1b',
  positions: [seat('officer'), seat('driver'), seat('firefighter'), seat('firefighter')],
  min_staffing: 3,
  category: 'standard',
  apparatus_type: null,
  apparatus_id: null,
  is_default: false,
  is_active: true,
  open_to_all_members: false,
  equipment_check_template_ids: [],
  ...STAMP,
  ...extra,
});

const RESERVE = 'Reserve Engine Crew';
const templates = [
  template('tpl-tour', '24-Hour Tour', {
    description: 'One platoon on Engine 1 for a full tour, 07:00 to 07:00.',
    is_default: true,
  }),
  template('tpl-reserve', RESERVE, {
    description: 'Weekend crew for the reserve engine.',
    start_time_of_day: '08:00',
    end_time_of_day: '20:00',
    duration_hours: 12,
    color: '#4338ca',
    positions: [seat('driver'), seat('firefighter'), seat('firefighter', false)],
    min_staffing: 2,
    is_active: false,
  }),
];

const ROTATION = 'A/B/C 24/48 Rotation';
const WEEKEND = 'Weekend Reserve Cover';
const patterns = [
  {
    id: 'pat-abc',
    name: ROTATION,
    description: 'Each platoon works 24 hours on, then 48 off.',
    pattern_type: 'platoon',
    template_id: 'tpl-tour',
    rotation_days: 3,
    days_on: 1,
    days_off: 2,
    schedule_config: { platoons: ['A', 'B', 'C'] },
    start_date: inDays(-120),
    end_date: null,
    assigned_members: null,
    is_active: true,
    ...STAMP,
  },
  {
    id: 'pat-weekend',
    name: WEEKEND,
    description: 'Reserve engine staffed on Saturdays and Sundays.',
    pattern_type: 'weekly',
    template_id: 'tpl-reserve',
    rotation_days: null,
    days_on: null,
    days_off: null,
    schedule_config: { weekdays: [0, 6] },
    start_date: inDays(-90),
    end_date: null,
    assigned_members: null,
    is_active: true,
    ...STAMP,
  },
];

/** The list response, with each pattern's inactive templates as the server computes them. */
const patternList = () =>
  patterns.map((p) => ({
    ...p,
    inactive_templates: templates.filter((t) => t.id === p.template_id && !t.is_active).map((t) => t.name),
  }));

const state = {
  patches: [] as { path: string; body: unknown }[],
  unmocked: new Set<string>(),
};

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['scheduling'], module_settings: {} })
  );
  await page.route('**/api/v1/organization/settings', (route) =>
    json(route, {
      contact_info_visibility: { enabled: true, show_email: false, show_phone: false, show_mobile: false },
    })
  );
  await page.route('**/api/v1/scheduling/shift-settings', (route) => json(route, { settings: {}, stored: false }));
  // The roster the pattern form's member pickers read; no form is opened here.
  await page.route('**/api/v1/users', (route) => json(route, []));
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route(
    (url) =>
      url.pathname.startsWith('/api/v1/scheduling/templates') || url.pathname.startsWith('/api/v1/scheduling/patterns'),
    async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      const method = req.method();
      if (path === '/api/v1/scheduling/templates' && method === 'GET') return json(route, templates);
      if (path === '/api/v1/scheduling/patterns' && method === 'GET') return json(route, patternList());
      const pat = /^\/api\/v1\/scheduling\/patterns\/([^/]+)$/.exec(path);
      if (pat && method === 'PATCH') {
        const body = req.postDataJSON() as { is_active?: boolean };
        state.patches.push({ path, body });
        const row = patterns.find((p) => p.id === pat[1]);
        if (!row) return json(route, { detail: 'Shift pattern not found' }, 404);
        if (typeof body.is_active === 'boolean') row.is_active = body.is_active;
        return json(
          route,
          patternList().find((p) => p.id === row.id)
        );
      }
      const tpl = /^\/api\/v1\/scheduling\/templates\/([^/]+)$/.exec(path);
      if (tpl && method === 'PATCH') {
        const body = req.postDataJSON() as { is_active?: boolean };
        state.patches.push({ path, body });
        // Answered after the tap marker has faded: the reload removes
        // Reactivate, and Delete would slide in under the marker.
        await new Promise((resolve) => setTimeout(resolve, 700));
        const row = templates.find((t) => t.id === tpl[1]);
        if (!row) return json(route, { detail: 'Shift template not found' }, 404);
        if (typeof body.is_active === 'boolean') row.is_active = body.is_active;
        return json(route, row);
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8eu-pausing-a-pattern', async ({ page }) => {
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
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await signIn(page, { permissions: ['scheduling.view', 'scheduling.manage'] });
  await mock(page);
  await page.goto('/scheduling/admin/planning/patterns');

  const main = page.getByRole('main');
  const card = (name: string) => main.locator('div.card').filter({ has: page.getByText(name, { exact: true }) });
  const rotation = card(ROTATION);
  const weekend = card(WEEKEND);
  const generateRow = (name: string) => main.getByRole('button', { name: `Generate shifts from ${name}` });
  const generateBar = rotation.getByRole('button', { name: 'Generate Shifts', exact: true });
  const pause = main.getByRole('button', { name: `Pause ${ROTATION}` });
  const resume = main.getByRole('button', { name: `Resume ${ROTATION}` });
  // Reactivate leaves the card once it is pressed, and Delete slides in under
  // the pointer; its hover state would read as a second tap.
  // Into the left gutter: the top would hover a toast, which holds it open.
  const away = () => page.mouse.move(2, SCREEN.height / 2);
  const toast = page.getByText(`"${RESERVE}" is active again. Patterns using it generate shifts again.`).first();
  // The administration header's page strip, which names its pages in title case.
  const strip = (name: string) => main.getByRole('link', { name, exact: true });
  const notice = weekend.getByRole('status').filter({ hasText: 'Template inactive' });
  await pause.waitFor();
  await expect(generateRow(ROTATION)).toBeEnabled();
  await expect(generateRow(WEEKEND)).toBeDisabled();
  await settle(page);

  await recordShots(page, '8eu-pausing-a-pattern', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1500);
      await centre(page, pause);
      await page.waitForTimeout(600);
      await tap(page, pause);
      await resume.waitFor();
      expect(state.patches).toEqual([{ path: '/api/v1/scheduling/patterns/pat-abc', body: { is_active: false } }]);
    });

    await shot('paused', async () => {
      await expect(rotation.getByText('Paused', { exact: true })).toBeVisible();
      await expect(generateRow(ROTATION)).toBeDisabled();
      await expect(generateBar).toBeDisabled();
      await centre(page, rotation.getByText('Paused', { exact: true }));
      await page.waitForTimeout(2000);
      await centre(page, generateBar);
      await page.waitForTimeout(1200);
    });

    await shot('resume', async () => {
      await tap(page, resume);
      await pause.waitFor();
      await page.getByText('Pattern resumed').first().waitFor();
      expect(state.patches.slice(1)).toEqual([
        { path: '/api/v1/scheduling/patterns/pat-abc', body: { is_active: true } },
      ]);
      await expect(generateBar).toBeEnabled();
      await expect(rotation.getByText('Paused', { exact: true })).toHaveCount(0);
    });

    await shot('held', async () => {
      await expect(notice).toContainText(
        `Template inactive — this pattern is not generating shifts (${RESERVE}). Reactivate the template, or point the pattern at another one.`
      );
      await centre(page, weekend);
      await page.waitForTimeout(1500);
    });

    const reactivate = main.getByRole('button', { name: `Reactivate ${RESERVE}` });
    await shot('templates', async () => {
      await tap(page, strip('Shift Templates'));
      await page.waitForURL('**/scheduling/admin/planning/templates');
      await reactivate.waitFor();
      await settle(page);
      const reserveCard = main
        .locator('div.card-secondary')
        .filter({ has: page.getByRole('heading', { name: RESERVE, exact: true }) });
      await expect(reserveCard.getByText('Inactive', { exact: true })).toBeVisible();
      await centre(page, reserveCard);
      await page.waitForTimeout(1500);
      await tap(page, reactivate);
      await away();
      await toast.waitFor();
      expect(state.patches.slice(2)).toEqual([
        { path: '/api/v1/scheduling/templates/tpl-reserve', body: { is_active: true } },
      ]);
      await expect(reactivate).toHaveCount(0);
      // Let the toast go, so it does not cover the page strip tapped next.
      await toast.waitFor({ state: 'hidden', timeout: 10_000 });
    });

    await shot('back', async () => {
      await strip('Shift Patterns').scrollIntoViewIfNeeded();
      await tap(page, strip('Shift Patterns'));
      await page.waitForURL('**/scheduling/admin/planning/patterns');
      await weekend.waitFor();
      await expect(weekend.getByRole('status')).toHaveCount(0);
      await expect(generateRow(WEEKEND)).toBeEnabled();
      await centre(page, weekend);
      await page.waitForTimeout(1500);
    });
  });

  expect(state.patches).toHaveLength(3);
  expect([...state.unmocked]).toEqual([]);
});
