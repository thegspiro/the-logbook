import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn, TEST_USER } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, offCamera, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8AO — "Where Did /testing Go?".
 *
 * On a phone, as the IT manager (settings.manage). /testing answers with the
 * module gate's "The Testing Checklist is not enabled"; Open module settings →
 * Additional Modules → Enable Testing Checklist (the PATCH's `testing: true` is
 * asserted); /testing then shows the run's earlier marks, served unchanged
 * from the checklist endpoint, as they would be from the server.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const MODULES = {
  training: true,
  inventory: true,
  scheduling: true,
  apparatus: true,
  communications: true,
  elections: true,
  minutes: true,
  reports: true,
  notifications: true,
  mobile: true,
  forms: true,
  integrations: false,
  facilities: true,
  incidents: false,
  hr_payroll: false,
  grants: false,
  storefront: false,
  medical_supplies: false,
  prospective_members: true,
  public_info: false,
  finance: false,
  medical_screening: false,
  testing: false,
  history: false,
  links: false,
};

let modules = { ...MODULES };
let patched: unknown = null;

const run = {
  id: 'run-1',
  sequence: 1,
  label: 'Go-live walk',
  startedAt: '2026-12-01T14:00:00Z',
  startedByName: 'Alex Rivera',
  isCurrent: true,
};
const mark = (routePath: string, status: string, note: string | null = null) => ({
  id: `m-${routePath}`,
  routePath,
  status,
  note,
  checkedAt: '2026-12-03T15:30:00Z',
  userId: 'test-user-id',
  userName: 'Alex Rivera',
  testedAs: ['IT Manager'],
  isMine: true,
});
const ENTRIES = [
  mark('/dashboard', 'pass'),
  mark('/learning', 'pass'),
  mark('/account', 'pass'),
  mark('/governance/org-chart', 'fail', 'Deputy Chief card cut off on a phone'),
  mark('/governance/legal', 'pass'),
  mark('/action-items', 'blocked', 'Waiting on the chief to assign an item'),
  mark('/documents', 'pass'),
];

async function mockModules(page: Page) {
  await page.route('**/api/v1/organization/modules', async (route) => {
    if (route.request().method() === 'PATCH') {
      patched = route.request().postDataJSON();
      modules = { ...modules, ...(patched as Record<string, boolean>) };
    }
    return json(route, {
      enabled_modules: Object.entries(modules)
        .filter(([, on]) => on)
        .map(([k]) => k),
      module_settings: modules,
      configured: true,
    });
  });
  await page.route('**/api/v1/testing-checklist**', (route) =>
    json(route, { entries: ENTRIES, run, runs: [run], includesAllTesters: false, testerCount: 1 })
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ao-testing-module', async ({ page }) => {
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, { permissions: [...TEST_USER.permissions, 'settings.manage', 'settings.view'] });
  await mockModules(page);
  await page.goto('/testing');
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();

  await recordShots(page, '8ao-testing-module', async (shot) => {
    await shot('gone', async () => {
      const heading = seen(page.getByRole('heading', { name: 'The Testing Checklist is not enabled' }));
      await heading.waitFor();
      await centre(page, heading);
      await page.waitForTimeout(2500);
    });
    await shot('module', async () => {
      await tap(page, seen(page.getByRole('link', { name: 'Open module settings' })));
      await tap(
        page,
        seen(
          page
            .getByRole('button', { name: /Additional Modules/ })
            .or(page.getByRole('tab', { name: /Additional Modules/ }))
        )
      );
      const enable = seen(page.getByRole('button', { name: 'Enable Testing Checklist' }));
      await centre(page, enable);
      await page.waitForTimeout(500);
      await tap(page, enable);
      await seen(page.getByRole('button', { name: 'Disable Testing Checklist' })).waitFor();
      if ((patched as { testing?: boolean } | null)?.testing !== true)
        throw new Error(`unexpected PATCH ${JSON.stringify(patched)}`);
      await page.waitForTimeout(900);
    });
    await shot('back', async () => {
      const tally = seen(page.getByText(/^7 of \d+ pages checked by you$/));
      await offCamera(async () => {
        await page.goto('/testing');
        await tally.waitFor();
      });
      await centre(page, tally);
      await page.waitForTimeout(1500);
      const core = seen(page.getByRole('heading', { name: /^Core/ }));
      await centre(page, core);
      await tap(page, core);
      const note = seen(page.getByRole('textbox', { name: 'Note for Org Chart' }));
      await note.waitFor();
      if ((await note.inputValue()) !== 'Deputy Chief card cut off on a phone') throw new Error('note not restored');
      await centre(page, note);
    });
    await shot('catch', async () => {
      await page.waitForTimeout(1500);
      const note = seen(page.getByRole('textbox', { name: 'Note for Action Items' }));
      if ((await note.inputValue()) !== 'Waiting on the chief to assign an item') throw new Error('note not restored');
      await centre(page, note);
      await page.waitForTimeout(1500);
    });
  });
});
