import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { mockHubFigures } from '../../lib/adminHub';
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
 * Short 8CW — "Reminders Before and After an Outreach Event", on a phone
 * (handbook 04, "Outreach reminders").
 *
 * Events Administration → Event settings → Outreach Reminders, at the
 * server's defaults (both on, three days before and one day after:
 * `DEFAULTS` in backend/app/utils/outreach_reminders.py, served by the e2e
 * fixtures). **When** for Roles still open is changed to 5 and the box left,
 * and the Close-out switch is turned off. Each write is asserted to PATCH
 * /events/settings with the whole `outreach_reminders` block, as
 * `updateOutreachReminders` sends it.
 *
 * Then Communications → Email Templates opens Outreach Roles Still Open, its
 * name and description exactly as DEFAULT_TEMPLATE_DEFS ships them, and its
 * preview. The template and the preview come from the backend (reminder.py,
 * run once below): the preview is what preview_email_template answers for
 * this officer, so "2 x Educator, 1 x Greeter" and the greeting are the
 * server's. The preview request is asserted to carry no edits, and nothing
 * on Email Templates is saved.
 *
 * The recipients (organizer, alternate, Community Outreach Managers, each
 * holding events.manage) are outreach_reminder_recipients in
 * backend/app/services/outreach_reminder_recipients.py; "essential only" is
 * open_essential_roles in outreach_unfilled_roles_service.py; the member's
 * opt-out is EmailKind.EVENT_DUTIES ("Event officer duties"), which gates
 * the email and not the bell in both services.
 *
 * Templates, footers and the roster come from guide 07's mock, with this
 * template added to its list and the close-out template's name brought up to
 * date. Every name is invented; the preview's link is the .invalid decoy
 * origin. Every GET the signIn fixtures' catch-all answers with `{}` is
 * recorded and fails the capture.
 */

const ROLES_TYPE = 'outreach_unfilled_roles';
const CLOSEOUT_TYPE = 'guest_headcount_reminder';

const PERMISSIONS = [...TEST_USER.permissions, 'events.view', 'events.manage', 'settings.manage'];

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
  closeout: { name: string; description: string };
  preview: { subject: string; html_body: string; text_body: string };
}

/** reminder.py: the shipped template and the backend's preview of it. */
function shipped(): Shipped {
  const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
  const script = join(VIDEO_ROOT, 'shorts', '8cw-outreach-reminders', 'reminder.py');
  const run = spawnSync(
    python,
    ['-I', script, SHOWN_ORIGIN, PROFILE.name, ZONE, OFFICER.first_name, OFFICER.last_name],
    { encoding: 'utf8', timeout: 120_000 }
  );
  if (run.status !== 0) throw new Error(`reminder.py did not run: ${run.stderr}`);
  return JSON.parse(run.stdout) as Shipped;
}

type Reminders = {
  unfilled_roles_enabled: boolean;
  unfilled_roles_days_before: number;
  closeout_enabled: boolean;
  closeout_days_after: number;
};

const state = {
  // GET /events/settings as the fixtures serve it, then as each PATCH leaves it.
  settings: null as (Record<string, unknown> & { outreach_reminders: Reminders }) | null,
  patches: [] as Record<string, unknown>[],
  previews: [] as PreviewBody[],
  unmocked: new Set<string>(),
};

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page, shippedRoles: Shipped) {
  const row = Object.assign(template([ROLES_TYPE, shippedRoles.template.name, '', '', '', 'notice']), {
    ...shippedRoles.template,
    sent_count: 0,
  });
  // The shared list has a stand-in for every type; this one is the real wording.
  const standIn = templates.findIndex((t) => t.id === row.id);
  if (standIn < 0) templates.push(row);
  else templates[standIn] = row;
  // Guide 07's list predates the rename of 2026-12-13.
  const closeout = templates.find((t) => t.template_type === CLOSEOUT_TYPE);
  if (closeout) Object.assign(closeout, shippedRoles.closeout);
  await mockTemplates(page);
  await page.route(`**/api/v1/email-templates/${row.id}/preview`, (route) => {
    const req = route.request();
    if (req.method() !== 'POST') return route.fallback();
    state.previews.push(req.postDataJSON() as PreviewBody);
    return json(route, shippedRoles.preview);
  });

  // The GET is the fixtures' (see the response listener in the test); a
  // PATCH is merged into what they served, as the backend merges the block.
  await page.route('**/api/v1/events/settings', (route) => {
    const req = route.request();
    if (req.method() !== 'PATCH') return route.fallback();
    const sent = req.postDataJSON() as { outreach_reminders?: Partial<Reminders> };
    state.patches.push(sent);
    if (!state.settings) throw new Error('PATCH before the settings were read');
    state.settings = {
      ...state.settings,
      outreach_reminders: { ...state.settings.outreach_reminders, ...sent.outreach_reminders },
    };
    return json(route, state.settings);
  });

  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/auth/me', (route) => json(route, OFFICER));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'communications'], module_settings: {} })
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
  return row;
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8cw-outreach-reminders', async ({ page }) => {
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
    const path = new URL(res.url()).pathname;
    const text = await res.text().catch(() => '');
    // The fixtures' catch-all answers anything nobody mocked with `{}`.
    if (text.trim() === '{}') state.unmocked.add(`GET ${path}`);
    if (path === '/api/v1/events/settings' && !state.settings) {
      state.settings = JSON.parse(text) as NonNullable<typeof state.settings>;
    }
  });

  const roles = shipped();
  expect(roles.template.name).toBe('Outreach Roles Still Open');
  expect(roles.preview.subject).toBe('Station 2 Open House still needs volunteers');
  expect(roles.preview.html_body).toContain('Hello Robin Castillo');
  expect(roles.preview.html_body).toContain('2 x Educator, 1 x Greeter');
  expect(roles.preview.html_body).toContain(`${SHOWN_ORIGIN}/events/sample`);
  expect(roles.closeout.name).toBe('Outreach Close-out Reminder');

  await prepare(page);
  await page.clock.setFixedTime(zoned(zoneDay(0), 10, 0));
  await signIn(page, { permissions: PERMISSIONS });
  const row = await mock(page, roles);
  await mockHubFigures(page, 'events');
  await page.goto('/events/admin?tab=settings');
  await settle(page);

  const main = page.getByRole('main');
  const strip = main.getByRole('navigation', { name: 'Event settings sections' });
  const section = strip.getByRole('button', { name: 'Outreach Reminders', exact: true });
  await section.waitFor();
  await expect
    .poll(() => state.settings?.outreach_reminders)
    .toEqual({
      unfilled_roles_enabled: true,
      unfilled_roles_days_before: 3,
      closeout_enabled: true,
      closeout_days_after: 1,
    });

  const intro = main.getByText(/^Sent by email and in the app to an outreach event/);
  const rolesSwitch = main.getByRole('switch', { name: 'Send the roles still open reminder' });
  const closeoutSwitch = main.getByRole('switch', { name: 'Send the close-out reminder' });
  const rolesDays = main.locator('#outreach-unfilled-roles-days');
  const closeoutDays = main.locator('#outreach-closeout-days');
  const rolesHeading = main.getByRole('heading', { name: 'Roles still open', exact: true });
  const closeoutHeading = main.getByRole('heading', { name: 'Close-out', exact: true });

  const seen = (name: string) => main.getByRole('button', { name, exact: true }).locator('visible=true').first();
  const email = page.frameLocator('iframe[title="Email template preview"]');

  const reminders = (patch: Partial<Reminders>) => ({
    outreach_reminders: {
      unfilled_roles_enabled: true,
      unfilled_roles_days_before: 3,
      closeout_enabled: true,
      closeout_days_after: 1,
      ...patch,
    },
  });

  await recordShots(page, '8cw-outreach-reminders', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(900);
      await centre(page, strip);
      // The strip scrolls sideways on a phone; bring the pill into it first.
      await section.evaluate((el) => el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' }));
      await page.waitForTimeout(900);
      await tap(page, section);
      await expect(section).toHaveAttribute('aria-current', 'page');
      await main.getByRole('heading', { name: 'Outreach reminders', exact: true }).waitFor();
      await expect(rolesSwitch).toHaveAttribute('aria-checked', 'true');
      await expect(closeoutSwitch).toHaveAttribute('aria-checked', 'true');
    });

    await shot('who', async () => {
      await expect(intro).toHaveText(
        "Sent by email and in the app to an outreach event's organizer and alternate, and to every Community Outreach Manager. Each event is reminded about once. Edit their wording under Communications → Email Templates."
      );
      await centre(page, intro);
      await page.waitForTimeout(1200);
    });

    await shot('roles', async () => {
      await centre(page, rolesHeading);
      await expect(
        main.getByText('Before the event, if its signup sheet still has open seats in roles marked essential.', {
          exact: true,
        })
      ).toBeVisible();
      await expect(rolesDays).toHaveValue('3');
      await expect(main.getByText('Default 3 days.', { exact: true })).toBeVisible();
      await page.waitForTimeout(1200);
    });

    await shot('days', async () => {
      await centre(page, rolesDays);
      await tap(page, rolesDays);
      await rolesDays.press('ControlOrMeta+a');
      await rolesDays.pressSequentially('5', { delay: 200 });
      await page.waitForTimeout(600);
      // Leaving the box is what saves it.
      await tap(page, rolesHeading);
      await expect.poll(() => state.patches.length).toBe(1);
      expect(state.patches[0]).toEqual(reminders({ unfilled_roles_days_before: 5 }));
      await expect(main.getByText('All changes saved', { exact: true }).first()).toBeVisible();
      await expect(rolesDays).toHaveValue('5');
    });

    await shot('closeout', async () => {
      await centre(page, closeoutHeading);
      await expect(
        main.getByText('After the event, if its guest headcount or "How it went" has not been recorded.', {
          exact: true,
        })
      ).toBeVisible();
      await expect(closeoutDays).toHaveValue('1');
      await expect(main.getByText('Default 1 day.', { exact: true })).toBeVisible();
      await page.waitForTimeout(1200);
    });

    await shot(
      'off',
      async () => {
        await tap(page, closeoutSwitch);
        await expect.poll(() => state.patches.length).toBe(2);
        expect(state.patches[1]).toEqual(reminders({ unfilled_roles_days_before: 5, closeout_enabled: false }));
        await expect(closeoutSwitch).toHaveAttribute('aria-checked', 'false');
        await expect(closeoutDays).toBeHidden();
        await expect(rolesSwitch).toHaveAttribute('aria-checked', 'true');
      },
      async () => {
        await page.goto(`/communications/email-templates?tab=templates&template=${ROLES_TYPE}`);
        await main.locator('#template-html').waitFor();
        await expect(main.locator('#template-html')).toHaveValue(row.html_body);
        await settle(page);
        await page.evaluate(() => window.scrollTo({ top: 0 }));
      }
    );

    await shot('template', async () => {
      // The list, with this template picked under Events & Scheduling...
      const listed = main.getByText(row.name, { exact: true }).locator('visible=true').first();
      await centre(page, listed);
      await page.waitForTimeout(800);
      // ...then the editor's heading and the shipped description.
      const description = main.getByText(row.description, { exact: true });
      await expect(description).toBeVisible();
      await centre(page, description);
      await page.waitForTimeout(200);
      await tap(page, seen('Preview'));
      await email.getByText('Volunteer Roles Still Open').first().waitFor();
      await page.waitForTimeout(400);
      await centre(page, page.locator('iframe[title="Email template preview"]'));
    });

    await shot('preview', async () => {
      const line = email.getByText('2 x Educator, 1 x Greeter', { exact: true });
      await line.waitFor();
      await page.waitForTimeout(300);
      // The frame's own boxes are in page coordinates, so this brings the
      // line up under the header.
      const inner = await line.boundingBox();
      if (inner) await page.evaluate((dy) => window.scrollBy({ top: dy, behavior: 'smooth' }), inner.y - 260);
      await page.waitForTimeout(1500);
    });

    await shot('member', async () => {
      // The preview scrolls inside its own frame, where the link sits below the fold.
      const button = email.getByText('Open the Event', { exact: true });
      await button.scrollIntoViewIfNeeded();
      await expect(button).toBeInViewport();
      await page.waitForTimeout(1500);
    });
  });

  // Nothing was edited, so every preview asked for the stored template as it is.
  expect(state.previews.length).toBeGreaterThan(0);
  for (const body of state.previews) {
    expect(body.subject ?? row.subject).toBe(row.subject);
    expect(body.html_body ?? row.html_body).toBe(row.html_body);
  }
  expect(templateState.puts).toEqual([]);
  expect(state.patches).toHaveLength(2);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
