import { expect, test, type Page, type Request, type Route } from '@playwright/test';

import { TEST_USER, mockApi } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * IT Manager Guide, Chapters 1–2 — "Introduction — The IT Manager Role" and
 * "Organization Settings", on a landscape tablet.
 *
 * Oakville Fire Department as 02-setup-06-finish left it: setup finished,
 * the menu down the left side, ten modules on, Review Organization Settings
 * marked reviewed (five of fifteen). Dana Whitfield, the System Owner, holds
 * the IT Manager position's wildcard. The profile is the one 02-setup-01
 * entered: Central Time, 400 Station Street, the plain round logo.
 *
 * Followed as the app runs it, not as the script first wrote it:
 * - There is no "Settings" item in the sidebar. Organization Settings is a
 *   group under Administration, and its Organization row opens /settings
 *   (SideNavigation.tsx).
 * - The screen has eight sections (SettingsPage.tsx SECTIONS); General has
 *   Profile, Contact and Addresses. General and Modules save on change, with
 *   the status pill, not a Save button (AUTOSAVED_SECTIONS).
 * - The logo: the screen refuses a file over 2 MB before sending it, and the
 *   server accepts PNG or JPEG only (image_validator.ALLOWED_MIME_TYPES), so
 *   the script's "five megabytes" is the server's limit, not the one a member
 *   meets. The hint beside the button still reads "PNG, JPG, or SVG".
 * - Navigation Layout is on Profile, department-wide, Left sidebar or Top bar.
 * - Members Administration → Settings has six sections, not five: Leave of
 *   Absence joined (membersSettingsSections.ts).
 * - Disabling a module hides it and gates its pages (ModuleGate; the API's
 *   module_gate); the PATCH only flips a flag, so no records go.
 *
 * The short name and website saves are asserted by the whole profile each
 * sends, and the Reports switch by its body. Any write to the organization
 * this capture does not expect fails the run at the end. Every name is
 * invented, every email and website is at example.com or example.org, and
 * the phone number is a 555-01xx number.
 */

const SCREEN = { width: 1180, height: 820 };

const DEPARTMENT = 'Oakville Fire Department';
const ORG_ID = 'org-1';

const OWNER = {
  id: 'owner-1',
  first: 'Dana',
  last: 'Whitfield',
  username: 'dwhitfield',
  email: 'dana.whitfield@example.com',
};

const SHORT_NAME = 'OFD';
const WEBSITE = 'https://oakvillefire.example.org';

/** 02-setup-02-modules: the four always-on modules, then the six Oakville enabled. */
const ALWAYS_ON = ['members', 'events', 'documents', 'roles', 'settings'];

const MODULE_SETTINGS: Record<string, boolean> = {
  training: true,
  inventory: true,
  scheduling: true,
  apparatus: true,
  minutes: true,
  reports: false,
  notifications: false,
  forms: true,
  integrations: false,
  facilities: false,
  prospective_members: false,
  public_info: false,
  communications: false,
  elections: true,
  mobile: false,
  incidents: false,
  hr_payroll: false,
  grants: false,
  storefront: false,
  medical_supplies: false,
  finance: false,
  medical_screening: false,
  testing: false,
  history: false,
  links: false,
};

interface Profile {
  name: string;
  short_name: string;
  timezone: string;
  phone: string;
  email: string;
  website: string;
  county: string;
  founded_year: number | null;
  logo: string | null;
  mailing_address: { line1: string; line2: string; city: string; state: string; zip: string };
  physical_address_same: boolean;
  physical_address: { line1: string; line2: string; city: string; state: string; zip: string };
}

/** As 02-setup-01-organization entered it. */
const startingProfile = (logo: string): Profile => ({
  name: DEPARTMENT,
  short_name: '',
  timezone: 'America/Chicago',
  phone: '(217) 555-0140',
  email: 'contact@example.com',
  website: '',
  county: '',
  founded_year: null,
  logo,
  mailing_address: { line1: '400 Station Street', line2: '', city: 'Oakville', state: 'IL', zip: '62999' },
  physical_address_same: true,
  physical_address: { line1: '', line2: '', city: '', state: '', zip: '' },
});

interface State {
  logo: string;
  profile: Profile | null;
  modules: Record<string, boolean>;
  profileWrites: unknown[];
  moduleWrites: unknown[];
  unexpected: string[];
}

const state: State = {
  logo: '',
  profile: null,
  modules: { ...MODULE_SETTINGS },
  profileWrites: [],
  moduleWrites: [],
  unexpected: [],
};

function enabledModules() {
  return {
    enabled_modules: [
      ...ALWAYS_ON,
      ...Object.entries(state.modules)
        .filter(([, on]) => on)
        .map(([key]) => key),
    ],
    module_settings: state.modules,
    configured: true,
  };
}

function profileRoute(route: Route, request: Request) {
  if (!state.profile) throw new Error('the profile is planted before the app loads');
  if (request.method() === 'GET') return json(route, state.profile);
  if (request.method() === 'PATCH') {
    const body = request.postDataJSON() as Partial<Profile>;
    state.profileWrites.push(body);
    state.profile = { ...state.profile, ...body };
    return json(route, state.profile);
  }
  state.unexpected.push(`${request.method()} organization/profile`);
  return json(route, { detail: 'Not in this guide' }, 404);
}

function modulesRoute(route: Route, request: Request) {
  if (request.method() === 'GET') return json(route, enabledModules());
  if (request.method() === 'PATCH') {
    const body = request.postDataJSON() as Record<string, boolean>;
    state.moduleWrites.push(body);
    state.modules = { ...state.modules, ...body };
    return json(route, enabledModules());
  }
  state.unexpected.push(`${request.method()} organization/modules`);
  return json(route, { detail: 'Not in this guide' }, 404);
}

/** GET /organization/settings, as setup saved it: SMTP email, local files, local sign-in, the sidebar. */
const ORGANIZATION_SETTINGS = {
  contact_info_visibility: { enabled: false, show_email: false, show_phone: false, show_mobile: false },
  email_service: {
    enabled: true,
    platform: 'other',
    smtp_host: 'mail.example.org',
    smtp_port: 587,
    smtp_encryption: 'tls',
    use_tls: true,
    from_email: 'notices@example.org',
    from_name: DEPARTMENT,
  },
  file_storage: { platform: 'local' },
  auth: { provider: 'local' },
  appearance: { navigation_layout: 'left' },
  forms: { embed_allowed_origins: [] },
};

async function mockOrganization(page: Page) {
  // The E2E fixtures first, serving empty collections: a department that has
  // just finished setup has no shifts, events, training or messages yet. The
  // routes below are registered later, so they win where they overlap.
  await mockApi(page, { empty: true, permissions: ['*'] });
  // Any write to the organization not answered below is a write this guide
  // did not mean to make.
  await page.route('**/api/v1/organization/**', (route) => {
    const request = route.request();
    if (request.method() === 'GET') return route.fallback();
    state.unexpected.push(`${request.method()} ${new URL(request.url()).pathname}`);
    return json(route, { detail: 'Not in this guide' }, 404);
  });
  await page.route('**/api/v1/organization/profile', (route) => profileRoute(route, route.request()));
  await page.route('**/api/v1/organization/modules', (route) => modulesRoute(route, route.request()));
  await page.route(
    (url) => url.pathname === '/api/v1/organization/settings',
    (route) => {
      const method = route.request().method();
      if (method === 'GET') return json(route, ORGANIZATION_SETTINGS);
      state.unexpected.push(`${method} organization/settings`);
      return json(route, { detail: 'Not in this guide' }, 404);
    }
  );
  // Where 02-setup-06-finish left the checklist: five of fifteen.
  await page.route('**/api/v1/organization/setup-checklist', (route) =>
    json(route, {
      items: [],
      completed_count: 5,
      total_count: 15,
      enabled_modules: enabledModules().enabled_modules,
    })
  );
  await page.route('**/api/v1/onboarding/status', (route) =>
    json(route, {
      needs_onboarding: false,
      is_completed: true,
      current_step: 12,
      total_steps: 12,
      steps_completed: {},
      organization_name: DEPARTMENT,
    })
  );
  await page.route('**/api/v1/auth/me', (route) =>
    json(route, {
      ...TEST_USER,
      id: OWNER.id,
      organization_id: ORG_ID,
      username: OWNER.username,
      email: OWNER.email,
      first_name: OWNER.first,
      last_name: OWNER.last,
      membership_type: 'active',
      rank: null,
      timezone: 'America/Chicago',
      permissions: ['*'],
    })
  );
  await page.route('**/api/v1/auth/branding', (route) =>
    json(route, { name: DEPARTMENT, logo: state.logo, navigation_layout: 'left' })
  );

  // ── The dashboard's personal reads, answered as for an account with no
  // shifts, events, training, gear or hours yet. The catch-all's `{}` is not
  // a valid empty answer for the ones that read nested fields. ──
  await page.route('**/api/v1/scheduling/my-hours-history**', (route) =>
    json(route, { current_month: { hours: 0, shifts: 0, calls: 0 }, months: [], years: [], all_time: { hours: 0 } })
  );
  await page.route('**/api/v1/scheduling/my-shifts**', (route) => json(route, { shifts: [], total: 0 }));
  await page.route('**/api/v1/scheduling/shifts/open**', (route) => json(route, []));
  await page.route('**/api/v1/scheduling/eligibility/positions**', (route) =>
    json(route, { positions: [], is_excluded: false })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/events',
    (route) => json(route, [])
  );
  await page.route('**/api/v1/training/module-config/my-training**', (route) =>
    json(route, { hours_summary: { hours_this_month: 0, total_hours: 0 }, certifications: [] })
  );
  await page.route('**/api/v1/training/programs/enrollments/me**', (route) => json(route, []));
  await page.route('**/api/v1/admin-hours/summary**', (route) =>
    json(route, {
      totalHours: 0,
      totalEntries: 0,
      approvedHours: 0,
      approvedEntries: 0,
      pendingHours: 0,
      pendingEntries: 0,
      byCategory: [],
    })
  );
  await page.route(`**/api/v1/inventory/users/${OWNER.id}/inventory**`, (route) =>
    json(route, { permanent_assignments: [], issued_items: [], active_checkouts: [] })
  );
  // The navigation's own reads: nobody reports to Dana yet, no approver has
  // been chosen for waiver requests, and the department has not chosen a practical
  // skills method, which the server reports as skills testing.
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/training/module-config/config', (route) =>
    json(route, { organization_id: ORG_ID, practical_skills_method: 'skills_testing' })
  );
  await page.route('**/api/v1/messages/inbox**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return json(route, path.endsWith('/unread-count') ? { unread_count: 0 } : []);
  });
}

/** The plain round logo 02-setup-01-organization uploaded. */
async function drawLogo(page: Page): Promise<string> {
  const url = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const g = canvas.getContext('2d');
    if (!g) return '';
    g.fillStyle = '#991b1b';
    g.beginPath();
    g.arc(128, 128, 120, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#ffffff';
    g.lineWidth = 8;
    g.beginPath();
    g.arc(128, 128, 100, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = '#ffffff';
    g.font = 'bold 64px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('OFD', 128, 132);
    return canvas.toDataURL('image/png');
  });
  if (!url) throw new Error('could not draw the logo');
  return url;
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 03-admin-01-organization', async ({ page }) => {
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
  await mockOrganization(page);

  // Off camera: draw the logo on the app origin and plant the session.
  await page.goto('/privacy');
  state.logo = await drawLogo(page);
  state.profile = startingProfile(state.logo);
  const before = startingProfile(state.logo);
  await page.evaluate(() => localStorage.setItem('has_session', '1'));

  await page.goto('/dashboard');
  const main = page.getByRole('main');
  await main.getByRole('heading', { name: `Hi, ${OWNER.first}`, level: 1 }).waitFor({ timeout: 15_000 });
  await settle(page);

  const nav = page.getByRole('navigation', { name: 'Side navigation' });
  const navButton = (name: string) => nav.getByRole('button', { name, exact: true });
  // A group's header carries aria-controls naming its submenu (submenuId in
  // SideNavigation.tsx).
  const group = (id: string) => nav.locator(`button[aria-controls="submenu-${id}"]`);

  const sections = main.getByRole('navigation', { name: 'Settings sections' });
  const section = (name: string) => sections.getByRole('button', { name, exact: true });
  const subPage = (rail: string, name: string) =>
    main.getByRole('navigation', { name: `${rail} pages` }).getByRole('button', { name, exact: true });
  const pill = main.getByRole('status').filter({ hasText: 'All changes saved' });

  await recordShots(page, '03-admin-01-organization', async (shot) => {
    // ── The IT manager role ──

    await shot('intro', async () => {
      await expect(main.getByText('New here? Start with the basics')).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('admin-menu', async () => {
      await centre(page, nav.getByText('Administration', { exact: true }));
      await expect(navButton('Department Setup')).toBeVisible();
      await expect(group('Organization-Settings')).toBeVisible();
      await page.waitForTimeout(2500);
      await centre(page, navButton('Department Setup'));
    });

    await shot('org-group', async () => {
      const header = group('Organization-Settings');
      await expect(header).toHaveAttribute('aria-expanded', 'false');
      await tap(page, header);
      await expect(header).toHaveAttribute('aria-expanded', 'true');
      for (const name of ['Role Management', 'Audit Log', 'Security Alerts', 'Error Monitor'])
        await expect(navButton(name)).toBeVisible();
      await centre(page, navButton('Error Monitor'));
      await page.waitForTimeout(2500);
      await centre(page, navButton('Organization'));
    });

    // ── General ──

    await shot('sections', async () => {
      await tap(page, navButton('Organization'));
      await page.waitForURL('**/settings');
      await main.getByRole('heading', { name: 'Organization Settings', exact: true }).waitFor();
      await main.getByRole('heading', { name: 'Department Profile', exact: true }).waitFor();
      await settle(page);
      await expect(sections.getByRole('button')).toHaveCount(8);
      for (const name of [
        'General',
        'Modules',
        'Email',
        'Department Email',
        'Storage',
        'Label Printers',
        'Authentication',
        'Forms',
      ])
        await expect(section(name)).toBeVisible();
      await expect(section('General')).toHaveAttribute('aria-current', 'page');
    });

    await shot('profile', async () => {
      await expect(subPage('General', 'Profile')).toHaveAttribute('aria-current', 'page');
      await expect(main.getByText('Visible to every member', { exact: true })).toBeVisible();
      await expect(page.locator('#settings-department-name')).toHaveValue(DEPARTMENT);
      await expect(main.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
      await centre(page, main.getByRole('heading', { name: 'Department Profile', exact: true }));
    });

    await shot('timezone', async () => {
      const zone = page.locator('#settings-timezone');
      await expect(zone).toHaveValue('America/Chicago');
      await expect(zone.locator('option')).toHaveCount(10);
      await centre(page, zone);
    });

    await shot('short-name', async () => {
      const field = page.locator('#settings-department-short-name');
      await centre(page, field);
      await tap(page, field);
      await field.pressSequentially(SHORT_NAME, { delay: 180 });
      await expect(pill).toBeVisible();
      await expect.poll(() => state.profileWrites).toEqual([{ ...before, short_name: SHORT_NAME }]);
    });

    await shot('logo', async () => {
      await expect(main.getByAltText(`${DEPARTMENT} logo`)).toBeVisible();
      await expect(main.getByText('PNG, JPG, or SVG. Max 2 MB.', { exact: true })).toBeVisible();
      await expect(main.getByRole('button', { name: 'Upload logo', exact: true })).toBeVisible();
      await expect(main.getByRole('button', { name: 'Remove logo', exact: true })).toBeVisible();
      await centre(page, main.getByText('Department Logo', { exact: true }));
    });

    await shot('layout', async () => {
      const left = page.locator('input[name="navigation-layout"][value="left"]');
      const top = page.locator('input[name="navigation-layout"][value="top"]');
      await expect(left).toBeChecked();
      await expect(top).not.toBeChecked();
      await expect(main.getByText('Applies to everyone in the department, not just this browser.')).toBeVisible();
      await centre(page, main.getByText('Navigation Layout', { exact: true }));
    });

    await shot('contact', async () => {
      await tap(page, subPage('General', 'Contact'));
      await main.getByRole('heading', { name: 'Contact Information', exact: true }).waitFor();
      await expect(page.locator('#settings-contact-phone')).toHaveValue(before.phone);
      await expect(page.locator('#settings-contact-email')).toHaveValue(before.email);
      await page.waitForTimeout(3500);
      const website = page.locator('#settings-contact-website');
      await tap(page, website);
      await website.pressSequentially(WEBSITE, { delay: 45 });
      await expect
        .poll(() => state.profileWrites)
        .toEqual([
          { ...before, short_name: SHORT_NAME },
          { ...before, short_name: SHORT_NAME, website: WEBSITE },
        ]);
      await expect(pill).toBeVisible();
    });

    await shot('addresses', async () => {
      await tap(page, subPage('General', 'Addresses'));
      await main.getByRole('heading', { name: 'Addresses', exact: true }).waitFor();
      await expect(main.getByLabel('Mailing address line 1')).toHaveValue(before.mailing_address.line1);
      await expect(main.getByLabel('Mailing address city')).toHaveValue(before.mailing_address.city);
      await expect(main.getByRole('checkbox', { name: 'Same as mailing address' })).toBeChecked();
      await expect(main.getByLabel('Physical address line 1')).toHaveCount(0);
    });

    // ── Modules ──

    const moduleRow = (name: string) =>
      main.locator('div.rounded-lg.border').filter({ has: page.locator('p', { hasText: new RegExp(`^${name}$`) }) });

    await shot('modules', async () => {
      await tap(page, section('Modules'));
      await main.getByRole('heading', { name: 'Standard Modules', exact: true }).waitFor();
      await expect(
        main.getByText('Members, Events and Documents are core and always active.', { exact: false })
      ).toBeVisible();
      await expect(main.getByText('6 / 12 enabled', { exact: true })).toBeVisible();
      await expect(moduleRow('Scheduling')).toContainText('Enabled');
      await expect(moduleRow('Reports & Analytics')).toContainText('Disabled');
    });

    await shot('disable', async () => {
      const scheduling = main.getByRole('button', { name: 'Disable Scheduling', exact: true });
      await expect(scheduling).toBeVisible();
      await centre(page, moduleRow('Scheduling'));
    });

    await shot('enable-reports', async () => {
      await expect(navButton('Reports')).toHaveCount(0);
      const enable = main.getByRole('button', { name: 'Enable Reports & Analytics', exact: true });
      await centre(page, enable);
      await page.waitForTimeout(1500);
      await tap(page, enable);
      await expect(main.getByRole('button', { name: 'Disable Reports & Analytics', exact: true })).toBeVisible();
      await expect.poll(() => state.moduleWrites).toEqual([{ reports: true }]);
      await expect(main.getByText('7 / 12 enabled', { exact: true })).toBeVisible();
      await expect(navButton('Reports')).toBeVisible();
      await page.waitForTimeout(1500);
      await centre(page, navButton('Reports'));
    });

    await shot('additional', async () => {
      await tap(page, subPage('Modules', 'Additional Modules'));
      await main.getByRole('heading', { name: 'Additional Modules', exact: true }).waitFor();
      await expect(main.getByText('1 / 12 enabled', { exact: true })).toBeVisible();
      await expect(moduleRow('Elections & Voting')).toContainText('Enabled');
      await page.waitForTimeout(3500);
      const history = moduleRow('History');
      await expect(history).toContainText('Disabled');
      await centre(page, history);
    });

    // ── Settings that live elsewhere ──

    await shot('moved', async () => {
      const link = main.getByRole('link', { name: 'Members Administration → Settings', exact: true });
      await expect(link).toBeVisible();
      await centre(page, link);
    });

    await shot('outro', async () => {
      await centre(page, main.getByRole('heading', { name: 'Organization Settings', exact: true }));
      await settle(page);
    });
  });

  expect(state.unexpected).toEqual([]);
});
