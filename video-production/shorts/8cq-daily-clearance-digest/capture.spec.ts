import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { DEFAULT_SETTINGS, type ShiftSettings } from '../../../frontend/src/modules/scheduling/types/shiftSettings';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
  SHOWN_ORIGIN,
  VIDEO_ROOT,
  ZONE,
  centre,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';
import {
  PROFILE,
  mock as mockTemplates,
  state as templateState,
  template,
  templates,
  type PreviewBody,
} from '../../guides/07-secretary-08-email-templates/templates';

/**
 * Short 8CQ — "Who Is Scheduled but Not Cleared", on a phone: the daily
 * Medical Clearance Digest (handbook 13, "Daily Clearance Digest").
 *
 * Scheduling Settings → General → Medical clearance, at the server's defaults
 * (Off, no seat): the digest lists nobody unless the seat gate is Warn or
 * Block with a seat ticked (`load_medical_clearance_rule` in
 * medical_clearance_digest_service.py). Warn is chosen and Driver/Operator ticked, and
 * Save Settings is asserted to PUT /scheduling/shift-settings with
 * medicalClearanceEnforcement "warn", medicalClearancePositions ["driver"]
 * and nothing else changed.
 *
 * Then Communications → Email Templates opens the Medical Clearance Digest,
 * its name and description exactly as DEFAULT_TEMPLATE_DEFS ships them, and
 * its preview. The template and the preview come from the backend (digest.py,
 * run once below): the preview is what preview_email_template answers for
 * this officer, so its one sample line (a Driver/Operator a week out) and the greeting
 * are the server's. The preview request is asserted to carry no edits. The
 * closing shot returns to the editor's Active switch, which is not touched.
 *
 * Templates, footers and the roster come from guide 07's mock, with the
 * digest added to its list. Every name is invented; the preview's link is the
 * .invalid decoy origin. Every GET the signIn fixtures' catch-all answers
 * with `{}` is recorded and fails the capture.
 */

const DIGEST_TYPE = 'medical_clearance_digest';

const PERMISSIONS = [...TEST_USER.permissions, 'settings.manage', 'medical_screening.view', 'apparatus.view'];

const OFFICER = {
  ...TEST_USER,
  username: 'rcastillo',
  email: 'robin.castillo@example.com',
  first_name: 'Robin',
  last_name: 'Castillo',
  permissions: PERMISSIONS,
};

interface Shipped {
  template: {
    template_type: string;
    name: string;
    description: string;
    subject: string;
    html_body: string;
    text_body: string;
    footer_key: string | null;
    header_accent: string;
    status_chip: string;
    layout: string;
    available_variables: { name: string; description: string }[];
  };
  preview: { subject: string; html_body: string; text_body: string };
}

/** digest.py: the shipped template and the backend's preview of it. */
function shipped(): Shipped {
  const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
  const script = join(VIDEO_ROOT, 'shorts', '8cq-daily-clearance-digest', 'digest.py');
  const run = spawnSync(
    python,
    ['-I', script, SHOWN_ORIGIN, PROFILE.name, ZONE, OFFICER.first_name, OFFICER.last_name],
    { encoding: 'utf8', timeout: 120_000 }
  );
  if (run.status !== 0) throw new Error(`digest.py did not run: ${run.stderr}`);
  return JSON.parse(run.stdout) as Shipped;
}

const state = {
  settings: { ...DEFAULT_SETTINGS } as ShiftSettings,
  puts: [] as Record<string, unknown>[],
  previews: [] as PreviewBody[],
  unmocked: new Set<string>(),
};

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page, digest: Shipped) {
  const row = Object.assign(template([DIGEST_TYPE, digest.template.name, '', '', '', 'notice']), {
    ...digest.template,
    // RECIPIENT_ONLY_TYPES: the editor says it is never copied to anyone.
    never_copied: true,
    sent_count: 0,
  });
  // The shared list has a stand-in for every type; this one is the real wording.
  const standIn = templates.findIndex((t) => t.id === row.id);
  if (standIn < 0) templates.push(row);
  else templates[standIn] = row;
  await mockTemplates(page);
  await page.route(`**/api/v1/email-templates/${row.id}/preview`, (route) => {
    const req = route.request();
    if (req.method() !== 'POST') return route.fallback();
    state.previews.push(req.postDataJSON() as PreviewBody);
    return json(route, digest.preview);
  });

  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/auth/me', (route) => json(route, OFFICER));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, {
      configured: true,
      enabled_modules: ['scheduling', 'training', 'medical_screening', 'communications'],
      module_settings: {},
    })
  );
  await page.route('**/api/v1/organization/settings', (route) =>
    json(route, {
      contact_info_visibility: { enabled: true, show_email: false, show_phone: false, show_mobile: false },
    })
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
  await page.route('**/api/v1/training/module-config/config', (route) =>
    json(route, { practical_skills_method: 'shift_signoffs' })
  );
  await page.route('**/api/v1/scheduling/templates**', (route) => json(route, []));
  await page.route(
    (url) => url.pathname === '/api/v1/scheduling/apparatus',
    (route) => json(route, [])
  );
  await page.route('**/api/v1/qualifications', (route) => json(route, { built_in: [], department: [] }));
  await page.route('**/api/v1/scheduling/shift-settings', (route) => {
    const request = route.request();
    if (request.method() === 'PUT') {
      const sent = request.postDataJSON() as Record<string, unknown>;
      state.puts.push(sent);
      state.settings = sent as unknown as ShiftSettings;
    }
    return json(route, { settings: state.settings, stored: true });
  });
  return row;
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8cq-daily-clearance-digest', async ({ page }) => {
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
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  const digest = shipped();
  expect(digest.preview.subject).toBe('Scheduled members who need medical clearance (1)');
  expect(digest.preview.html_body).toContain('Hello Robin Castillo');
  expect(digest.preview.html_body).toContain(`${SHOWN_ORIGIN}/medical-screening?tab=compliance`);

  await prepare(page);
  await page.clock.setFixedTime(zoned(zoneDay(0), 10, 0));
  await signIn(page, { permissions: PERMISSIONS });
  const row = await mock(page, digest);
  await page.goto('/scheduling/admin/settings/general');
  await settle(page);

  const card = page
    .locator('div.card-secondary')
    .filter({ has: page.getByRole('heading', { name: 'Medical clearance', exact: true }) });
  const heading = card.getByRole('heading', { name: 'Medical clearance', exact: true });
  const warn = card.getByRole('radio', { name: /^Warn/ });
  const driver = card.getByRole('checkbox', { name: 'Driver/Operator', exact: true });
  await heading.waitFor();
  await expect(card.getByRole('radio', { name: /^Off/ })).toBeChecked();
  await expect(driver).not.toBeChecked();

  const main = page.getByRole('main');
  const seen = (name: string) => main.getByRole('button', { name, exact: true }).locator('visible=true').first();
  const email = page.frameLocator('iframe[title="Email template preview"]');
  const toggle = main.getByRole('button', { name: 'Switch this email off' });

  await recordShots(page, '8cq-daily-clearance-digest', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1200);
      await centre(page, heading);
      await page.waitForTimeout(600);
    });

    await shot('enforce', async () => {
      await centre(page, card.getByText('Enforcement', { exact: true }));
      await page.waitForTimeout(1200);
      await tap(page, warn);
      await expect(warn).toBeChecked();
      await page.waitForTimeout(900);
      await centre(page, driver);
      await tap(page, driver);
      await expect(driver).toBeChecked();
    });

    await shot(
      'save',
      async () => {
        const save = page.getByRole('button', { name: 'Save Settings', exact: true });
        await centre(page, save);
        await tap(page, save);
        await expect.poll(() => state.puts.length).toBe(1);
        expect(state.puts[0]).toEqual({
          ...DEFAULT_SETTINGS,
          medicalClearanceEnforcement: 'warn',
          medicalClearancePositions: ['driver'],
        });
        await page.getByRole('status').filter({ hasText: 'Settings saved' }).waitFor();
      },
      async () => {
        await page.goto(`/communications/email-templates?tab=templates&template=${DIGEST_TYPE}`);
        await main.locator('#template-html').waitFor();
        await expect(main.locator('#template-html')).toHaveValue(row.html_body);
        await settle(page);
        await page.evaluate(() => window.scrollTo({ top: 0 }));
      }
    );

    await shot('template', async () => {
      // The list, with the digest picked under Training & Certifications...
      const listed = main.getByText(row.name, { exact: true }).locator('visible=true').first();
      await centre(page, listed);
      await page.waitForTimeout(2600);
      // ...then the editor's heading: its name, the shipped description and
      // the Active switch.
      const description = main.getByText(row.description, { exact: true });
      await expect(description).toBeVisible();
      await expect(toggle).toBeVisible();
      await centre(page, description);
      await page.waitForTimeout(800);
    });

    await shot('preview', async () => {
      await tap(page, seen('Preview'));
      await email.getByText('Medical Clearance for Upcoming Shifts').first().waitFor();
      await page.waitForTimeout(600);
      await centre(page, page.locator('iframe[title="Email template preview"]'));
    });

    await shot('line', async () => {
      const line = email.getByText('Alex Johnson', { exact: true });
      await line.waitFor();
      await page.waitForTimeout(400);
      // The frame's own boxes are in page coordinates, so this brings the
      // line up under the header.
      const inner = await line.boundingBox();
      if (inner) await page.evaluate((dy) => window.scrollBy({ top: dy, behavior: 'smooth' }), inner.y - 220);
      await page.waitForTimeout(1500);
    });

    await shot('off', async () => {
      await tap(page, seen('Edit'));
      await centre(page, toggle);
      // The status beside the switch, not the list's Active filter.
      await expect(toggle.locator('xpath=preceding-sibling::span[1]')).toHaveText('Active');
      await page.waitForTimeout(800);
    });
  });

  // Nothing was edited, so every preview asked for the stored template as it is.
  expect(state.previews.length).toBeGreaterThan(0);
  for (const body of state.previews) {
    expect(body.subject ?? row.subject).toBe(row.subject);
    expect(body.html_body ?? row.html_body).toBe(row.html_body);
  }
  expect(templateState.puts).toEqual([]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
