import { expect, test, type Page, type Request, type Route } from '@playwright/test';

import { TEST_USER, mockApi } from '../../../frontend/src/e2e/helpers';

import { SCALE, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * IT Manager Guide, Chapter 9 — the September 6 upgrade's note on the
 * Inventory wildcard, on a landscape tablet.
 *
 * Equipment checklists moved into Inventory and their permissions were
 * renamed inventory.check_view / check_manage / check_submit
 * (core/permissions.py), so a position holding `inventory.*` covers them.
 * Role Management ticks every box a module wildcard covers, and unticking one
 * replaces the wildcard with the module's other catalog permissions
 * (RoleManagementPage.tsx, grants / handleTogglePermission, #5151). Unticking
 * a second one then removes just that name.
 *
 * Followed as the app runs it:
 * - The wildcard covers names in the `inventory` module, not the whole
 *   Inventory group: the group also lists storefront.view / order / manage,
 *   which `inventory.*` does not match, so the store boxes stay clear and the
 *   group's own box shows a dash.
 * - The seeded Quartermaster holds inventory.check_manage by name
 *   (DEFAULT_POSITIONS["quartermaster"], written to stored rows by the
 *   20260930 add_quartermaster_check_manage migration).
 * - Saving needs a recent step-up (require_stepup). Dana confirmed a few
 *   minutes before this capture starts, so the save goes straight through;
 *   a refused write would still be answered LB-AUTH-013 and fail the run.
 *
 * The PATCH body is asserted. The permission catalog is the one
 * get_permissions_by_category serves, copied on 2026-12-18. Every name is
 * invented and every email is at example.com.
 */

const SCREEN = { width: 1180, height: 820 };

const DEPARTMENT = 'Oakville Fire Department';
const ORG_ID = 'org-1';
const STAMP = '2026-12-01T15:00:00Z';

const OWNER = {
  id: 'owner-1',
  first: 'Dana',
  last: 'Whitfield',
  username: 'dwhitfield',
  email: 'dana.whitfield@example.com',
};

// ── GET /roles/permissions/by-category (get_permissions_by_category) ──

const CATALOG: [string, [string, string][]][] = [
  [
    'users',
    [
      ['users.view', 'View user list'],
      ['users.create', 'Create new users'],
      ['users.edit', 'Edit user information'],
      ['users.delete', 'Delete users'],
      ['users.view_contact', 'View user contact information'],
      ['users.view_consents', 'View member privacy consent records'],
      ['users.update_positions', 'Update user positions'],
    ],
  ],
  [
    'members',
    [
      ['members.view', 'View member list'],
      ['members.manage', 'Manage member profiles'],
      ['members.assign_positions', 'Assign positions to members'],
      ['members.manage_id_cards', 'Issue and revoke member ID card (NFC) credentials'],
      ['members.check_in', 'Check members in at an ID card check-in station'],
      ['members.create', 'Add prospective members to the recruitment pipeline'],
    ],
  ],
  [
    'positions',
    [
      ['positions.view', 'View positions'],
      ['positions.create', 'Create new positions'],
      ['positions.edit', 'Edit positions'],
      ['positions.update', 'Update positions'],
      ['positions.delete', 'Delete positions'],
      ['positions.manage_permissions', 'Manage position permissions'],
    ],
  ],
  [
    'organization',
    [
      ['organization.view', 'View organization info'],
      ['organization.edit', 'Edit organization info'],
      ['organization.update_settings', 'Update organization settings'],
      ['organization.template.manage', 'Export and import department configuration templates'],
      ['orgchart.manage', 'Maintain the department organizational chart'],
    ],
  ],
  [
    'settings',
    [
      ['settings.view', 'View settings'],
      ['settings.edit', 'Edit settings'],
      ['settings.manage', 'Full settings and admin management'],
      ['settings.manage_contact_visibility', 'Manage contact info visibility'],
      ['legal.propose', 'View legal documents and propose revisions'],
      ['legal.publish', 'Publish legal document revisions to the public pages'],
    ],
  ],
  [
    'security',
    [
      ['security.manage', 'Manage IP security and access controls'],
      ['security.kiosk_session', 'Run a long-lived station kiosk session'],
    ],
  ],
  [
    'training',
    [
      ['training.view', 'View training records'],
      ['training.manage', 'Manage training records'],
      ['training.configure', 'Configure training module settings'],
      ['training.view_all', 'View all training records across organization'],
      ['training.view_analytics', 'View department-wide shift report analytics'],
    ],
  ],
  [
    'compliance',
    [
      ['compliance.view', 'View compliance records'],
      ['compliance.manage', 'Manage compliance records'],
      ['medical_screening.view', 'View member medical screenings'],
      ['medical_screening.view_details', 'View the clinical detail of medical screenings (provider, results, notes)'],
      ['medical_screening.manage', 'Manage member medical screenings'],
    ],
  ],
  [
    'scheduling',
    [
      ['scheduling.view', 'View schedules'],
      ['scheduling.manage', 'Manage schedules'],
      ['scheduling.assign', 'Assign members to shifts'],
      ['scheduling.assign_outreach', 'Assign members to community outreach signup sheets'],
      ['scheduling.swap', 'Request and manage shift swaps'],
      ['scheduling.report', 'View shift reports and analytics'],
    ],
  ],
  [
    'inventory',
    [
      ['inventory.view', 'View gear, uniforms and equipment'],
      ['inventory.manage', 'Manage gear, uniforms and equipment'],
      ['inventory.view_medical', 'View medical supplies'],
      ['inventory.manage_medical', 'Manage medical supplies, stock lots, and expiration tracking'],
      ['inventory.check_view', 'View equipment check templates and results'],
      ['inventory.check_manage', 'Create and edit equipment check templates'],
      ['inventory.check_submit', 'Submit equipment checks on shifts'],
      ['inventory.kiosk', 'Open self-service checkout kiosk mode'],
      ['storefront.view', 'Browse the department store and track your own orders'],
      ['storefront.order', 'Place store orders'],
      ['storefront.manage', 'Manage the store catalog, order windows, orders, and payments'],
    ],
  ],
  [
    'meetings',
    [
      ['meetings.view', 'View meetings'],
      ['meetings.manage', 'Manage meetings'],
    ],
  ],
  [
    'elections',
    [
      ['elections.view', 'View elections'],
      ['elections.manage', 'Manage elections'],
    ],
  ],
  [
    'fundraising',
    [
      ['fundraising.view', 'View fundraising data'],
      ['fundraising.manage', 'Manage fundraising'],
    ],
  ],
  [
    'audit',
    [
      ['audit.view', 'View audit logs'],
      ['audit.export', 'Export audit logs'],
      ['audit.manage', 'Manage and clear diagnostic error logs'],
    ],
  ],
  [
    'events',
    [
      ['events.view', 'View events'],
      ['events.create', 'Create events'],
      ['events.edit', 'Edit events'],
      ['events.delete', 'Delete events'],
      ['events.manage', 'Manage all events'],
      ['events.reopen_attendance', 'Reopen finalized event attendance'],
      ['apparatus_events.signup', 'Sign up for crew seats on apparatus events'],
      ['apparatus_events.manage', 'Manage apparatus event templates, nights and crew assignments'],
      ['crr.record', 'Record community risk reduction activities and see the activity log'],
      ['crr.view_contact', 'View the resident address and contact details on CRR activities'],
      ['youth_firesetter.manage', 'Record and view juvenile firesetter intervention cases'],
    ],
  ],
  [
    'locations',
    [
      ['locations.view', 'View locations'],
      ['locations.create', 'Create locations'],
      ['locations.edit', 'Edit locations'],
      ['locations.delete', 'Delete locations'],
      ['locations.manage', 'Manage all locations'],
      ['locations.manage_nfc_tags', 'Write NFC check-in tags for rooms'],
    ],
  ],
  [
    'forms',
    [
      ['forms.view', 'View forms and submissions'],
      ['forms.manage', 'Create, edit, and manage forms'],
      ['sensitive_answers.view', 'View answers to form fields marked Sensitive'],
    ],
  ],
  [
    'admin',
    [
      ['admin.access', 'Full administrative access'],
      ['system.run_tasks', 'Trigger platform-wide background tasks'],
      ['system.manage_link_domain', 'Change the address links in outgoing email use'],
    ],
  ],
  [
    'minutes',
    [
      ['minutes.view', 'View meeting minutes'],
      ['minutes.manage', 'Create, edit, and manage meeting minutes'],
    ],
  ],
  [
    'documents',
    [
      ['documents.view', 'View documents'],
      ['documents.manage', 'Manage documents and folders'],
    ],
  ],
  [
    'apparatus',
    [
      ['apparatus.view', 'View apparatus and fleet information'],
      ['apparatus.create', 'Create new apparatus records'],
      ['apparatus.edit', 'Edit apparatus records'],
      ['apparatus.delete', 'Delete apparatus records'],
      ['apparatus.maintenance', 'Log and manage maintenance records'],
      ['apparatus.manage', 'Full apparatus and fleet management'],
      ['apparatus.approve_driver_exception', 'Approve exceptions to the EVOC driving requirement'],
      ['apparatus.manage_nfc_tags', 'Write NFC shift check-in tags for apparatus'],
    ],
  ],
  [
    'facilities',
    [
      ['facilities.view', 'View facilities and buildings'],
      [
        'facilities.view_sensitive',
        'View sensitive facility data (access codes, utility accounts, insurance, budgets, occupants)',
      ],
      ['facilities.create', 'Create new facility records'],
      ['facilities.edit', 'Edit facility records'],
      ['facilities.delete', 'Delete facility records'],
      ['facilities.maintenance', 'Log and manage facility maintenance'],
      ['facilities.manage', 'Full facility management'],
    ],
  ],
  ['analytics', [['analytics.view', 'View analytics and dashboards']]],
  [
    'integrations',
    [
      ['integrations.manage', 'Manage third-party integrations'],
      ['integrations.mcp_keys', 'Issue and revoke Claude MCP service keys'],
      ['integrations.historical_import', 'Import historical hours from a previous system'],
    ],
  ],
  [
    'notifications',
    [
      ['notifications.view', 'View notifications'],
      ['notifications.manage', 'Manage notification rules'],
    ],
  ],
  ['suggestions', [['suggestions.manage', 'Create and configure suggestion boxes and their reviewers']]],
  [
    'links',
    [
      ['links.view', "View the department's short links and their click counts"],
      ['links.manage', 'Create, change and delete short links'],
    ],
  ],
  [
    'reports',
    [
      ['reports.view', 'View and generate reports'],
      ['reports.manage', 'Create, edit, and delete saved reports'],
    ],
  ],
  [
    'evaluations',
    [
      ['evaluations.configure', 'Build evaluation templates and their workflows'],
      ['evaluations.manage', 'Open and close evaluation review periods'],
      ['evaluations.conduct', 'Evaluate members as their assigned evaluator'],
      ['evaluations.view_all', "View every member's evaluations and record that calibration is complete"],
      ['evaluations.delete', "Delete an evaluation, with a reason kept on the member's history"],
    ],
  ],
  [
    'admin_hours',
    [
      ['admin_hours.view', 'View own admin hours'],
      ['admin_hours.log', 'Log admin hours (clock in/out, manual entry)'],
      ['admin_hours.manage', 'Manage admin hours categories, approve/reject entries, view all members'],
    ],
  ],
  [
    'finance',
    [
      ['finance.view', 'View financial data and budgets'],
      ['finance.manage', 'Manage budgets, fiscal years, categories, and process payments'],
      ['finance.approve', 'Approve purchase requests, expenses, and check requests'],
      ['finance.configure_approvals', 'Manage approval chains and routing configuration'],
      ['finance.request', 'Create, submit and track your own purchase requests, expense reports and check requests'],
      ['finance.budget_review', "Adjust next year's budget requests during leadership review"],
    ],
  ],
  [
    'history',
    [
      ['history.view', 'View unpublished history records, research and change history'],
      ['history.manage', 'Create and edit history records, the title list and the clearance list'],
      ['history.publish', 'Publish history records to the department and the public'],
    ],
  ],
  [
    'prospective_members',
    [
      ['prospective_members.view', 'View prospective member pipeline'],
      ['prospective_members.manage', 'Manage prospective members and pipeline'],
      ['prospective_members.view_all', 'View every prospective member, assigned or not'],
    ],
  ],
];

const PERMISSION_CATEGORIES = CATALOG.map(([category, permissions]) => ({
  category,
  permissions: permissions.map(([name, description]) => ({ name, description, category })),
}));

const INVENTORY_MODULE = (CATALOG.find(([c]) => c === 'inventory')?.[1] ?? [])
  .map(([name]) => name)
  .filter((name) => name.startsWith('inventory.'));
const UNTICKED = ['inventory.check_manage', 'inventory.check_submit'];

interface Role {
  id: string;
  organization_id: string;
  name: string;
  slug: string;
  description: string | null;
  permissions: string[];
  is_system: boolean;
  priority: number;
  mirrors_rank: boolean;
  kind: string;
  created_at: string;
  updated_at: string;
}

/** slug, name, description, priority, kind, is_system, permissions (space-separated). */
const POSITIONS: [string, string, string, number, string, boolean, string][] = [
  [
    'it_manager',
    'IT Manager',
    'System Owner \u2013 full system access for IT administration',
    100,
    'system',
    true,
    '*',
  ],
  [
    'quartermaster',
    'Quartermaster',
    'Manages gear, uniforms, and member issuance \u2014 and medical supplies too, unless the department appoints an EMS supply officer',
    85,
    'office',
    true,
    'users.view users.view_contact members.view positions.view organization.view settings.view legal.propose inventory.view storefront.view storefront.order inventory.manage inventory.view_medical inventory.manage_medical storefront.manage inventory.check_manage compliance.view apparatus.view facilities.view locations.create',
  ],
  [
    'station_supply_lead',
    'Station Supply Lead',
    'Keeps Maple Ridge Station stocked and its gear issued',
    60,
    'office',
    false,
    'inventory.* members.view apparatus.view',
  ],
  [
    'apparatus_officer',
    'Apparatus Officer',
    'Day-to-day fleet tracking, maintenance logging, and equipment checks, including the medical stock carried on the rigs',
    50,
    'office',
    true,
    'users.view members.view positions.view organization.view inventory.view storefront.view storefront.order inventory.manage inventory.view_medical inventory.manage_medical storefront.manage compliance.view locations.view inventory.check_view inventory.check_manage inventory.check_submit apparatus.view apparatus.create apparatus.edit apparatus.maintenance apparatus.manage_nfc_tags',
  ],
  [
    'firefighter',
    'Firefighter',
    'Line firefighter with standard operational access',
    15,
    'system',
    true,
    'members.view organization.view training.view scheduling.view scheduling.swap inventory.view storefront.view storefront.order meetings.view elections.view events.view apparatus_events.signup forms.view minutes.view documents.view locations.view',
  ],
  [
    'member',
    'Regular Member',
    'Default position assigned to every department member for baseline access',
    10,
    'system',
    true,
    'members.view organization.view training.view scheduling.view scheduling.swap inventory.check_submit inventory.view storefront.view storefront.order meetings.view elections.view events.view apparatus_events.signup forms.view minutes.view documents.view locations.view finance.request',
  ],
];

const ROLES: Role[] = POSITIONS.map(([slug, name, description, priority, kind, isSystem, permissions]) => ({
  id: `role-${slug}`,
  organization_id: ORG_ID,
  name,
  slug,
  description,
  permissions: permissions.split(' '),
  is_system: isSystem,
  priority,
  mirrors_rank: slug === 'firefighter',
  kind,
  created_at: STAMP,
  updated_at: STAMP,
}));

const SUPPLY = ROLES.find((r) => r.slug === 'station_supply_lead');
if (!SUPPLY) throw new Error('no Station Supply Lead');
const SUPPLY_BEFORE = [...SUPPLY.permissions];
/** What handleTogglePermission leaves: the wildcard swapped for the rest of the module. */
const SUPPLY_SAVED = [
  ...SUPPLY_BEFORE.filter((p) => p !== 'inventory.*'),
  ...INVENTORY_MODULE.filter((p) => !UNTICKED.includes(p)),
];

/** How many positions each is held by, for the cards' delete prompt. */
const HOLDERS: Record<string, number> = {
  it_manager: 1,
  quartermaster: 1,
  station_supply_lead: 2,
  apparatus_officer: 1,
  firefighter: 4,
  member: 7,
};

// ── State ──

const state = {
  roles: ROLES.map((r) => ({ ...r, permissions: [...r.permissions] })),
  /** Dana confirmed it was her a few minutes ago; a sensitive save goes through. */
  steppedUp: true,
  roleUpdates: [] as { id: string; body: Record<string, unknown> }[],
  refused: [] as string[],
  unexpected: [] as string[],
  unmocked: new Set<string>(),
};

async function rolesRoute(route: Route, request: Request) {
  const method = request.method();
  const path = new URL(request.url()).pathname.replace(/^\/api\/v1\/roles\/?/, '');
  if (method === 'GET' && path === '') {
    return json(
      route,
      [...state.roles]
        .sort((a, b) => b.priority - a.priority || a.name.localeCompare(b.name))
        .map((r) => ({ ...r, user_count: HOLDERS[r.slug] ?? 0 }))
    );
  }
  if (method === 'GET' && path === 'permissions/by-category') return json(route, PERMISSION_CATEGORIES);
  const target = state.roles.find((r) => r.id === path);
  if (method === 'PATCH' && target) {
    if (!state.steppedUp) {
      state.refused.push(`PATCH /roles/${path}`);
      return route.fulfill({
        status: 403,
        contentType: 'application/json',
        headers: { 'X-Stepup-Required': 'true' },
        body: JSON.stringify({ detail: 'Please confirm your identity to continue.', code: 'LB-AUTH-013' }),
      });
    }
    const body = request.postDataJSON() as Record<string, unknown>;
    state.roleUpdates.push({ id: path, body });
    if (Array.isArray(body.permissions)) target.permissions = body.permissions as string[];
    return json(route, target);
  }
  if (method === 'GET') {
    state.unmocked.add(`GET /roles/${path}`);
    return route.fallback();
  }
  state.unexpected.push(`${method} /roles/${path}`);
  return json(route, { detail: 'Not in this guide' }, 404);
}

const ENABLED_MODULES = [
  'members',
  'events',
  'documents',
  'roles',
  'settings',
  'training',
  'inventory',
  'scheduling',
  'apparatus',
  'minutes',
  'forms',
  'elections',
  'reports',
];

async function mockShell(page: Page) {
  await mockApi(page, { empty: true, permissions: ['*'] });
  // A read none of this guide's routes answers is recorded, and fails the run.
  await page.route('**/api/v1/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, '');
    if (request.method() === 'GET') state.unmocked.add(`GET ${path}`);
    else state.unexpected.push(`${request.method()} ${path}`);
    return route.fallback();
  });
  await page.route(
    (url) => url.pathname === '/api/v1/roles' || url.pathname.startsWith('/api/v1/roles/'),
    (route) => rolesRoute(route, route.request())
  );
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { enabled_modules: ENABLED_MODULES, module_settings: {}, configured: true })
  );
  await page.route('**/api/v1/organization/setup-checklist', (route) =>
    json(route, { items: [], completed_count: 6, total_count: 15, enabled_modules: ENABLED_MODULES })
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
      rank: 'lieutenant',
      timezone: ZONE,
      permissions: ['*'],
      mfa_enabled: true,
      passkey_count: 0,
    })
  );
  await page.route('**/api/v1/auth/branding', (route) =>
    json(route, { name: DEPARTMENT, logo: '', navigation_layout: 'left' })
  );
  // The shell's own reads, answered as for a department with nothing waiting.
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/users/leave-requests/summary', (route) =>
    json(route, { requests_enabled: false, to_decide: 0, waiting_on_me: 0 })
  );
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/training/module-config/config', (route) =>
    json(route, { organization_id: ORG_ID, practical_skills_method: 'skills_testing' })
  );
  await page.route('**/api/v1/system-notices', (route) => json(route, []));
  await page.route('**/api/v1/auth/session-settings', (route) => json(route, { session_timeout_minutes: 60 }));
  await page.route('**/api/v1/messages/inbox**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return json(route, path.endsWith('/unread-count') ? { unread_count: 0 } : []);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 03-admin-24-wildcard', async ({ page }) => {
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
  await mockShell(page);

  await page.goto('/privacy');
  await page.evaluate(() => localStorage.setItem('has_session', '1'));
  await page.goto('/settings/roles');
  const main = page.getByRole('main');
  await main.getByRole('heading', { name: 'Role Management', level: 1 }).waitFor({ timeout: 15_000 });
  await settle(page);

  /** One position's card on Role Management, by its heading. */
  const card = (name: string) =>
    main.locator('li').filter({ has: page.getByRole('heading', { name, exact: true, level: 2 }) });
  const dialog = page.getByRole('dialog', { name: 'Edit Role: Station Supply Lead', exact: true });
  /** A permission's checkbox in the dialog, by the permission's name. */
  const permission = (name: string) =>
    dialog
      .locator('label')
      .filter({ has: page.getByText(name, { exact: true }) })
      .getByRole('checkbox');
  /** A module group's own checkbox, by the category's name. */
  const category = (name: string) =>
    dialog
      .locator('label')
      .filter({ has: page.locator('span', { hasText: new RegExp(`^${name}$`) }) })
      .getByRole('checkbox');

  /**
   * Let the screen stop changing before a shot ends. The recorder takes each
   * shot's still as its action ends, and a still taken while Chromium is
   * still painting (a scroll settling, a long dialog's rows rasterising)
   * reaches the screencast as frames at CSS size: the page shrunk into the
   * corner on black.
   */
  const calm = async () => {
    await page.evaluate(
      () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))
    );
    await page.waitForTimeout(900);
  };
  /**
   * Bring a row of the long permission dialog to the middle at once. A smooth
   * scroll through thirty-odd groups outran painting, and the dialog's body
   * showed blank white for most of a second.
   */
  const jumpTo = async (target: ReturnType<typeof permission>) => {
    await target.evaluate((el) => el.scrollIntoView({ behavior: 'instant', block: 'center' }));
    await expect(target).toBeInViewport();
    await settle(page);
  };

  await recordShots(page, '03-admin-24-wildcard', async (shot) => {
    // ── Checklists and the wildcard ──

    await shot('intro', async () => {
      await expect(main.getByRole('heading', { level: 2 })).toHaveCount(ROLES.length);
      const supply = card('Station Supply Lead');
      await expect(supply.getByText('System Role', { exact: true })).toHaveCount(0);
      await expect(supply.getByText('inventory.*', { exact: true })).toBeVisible();
      await page.waitForTimeout(1200);
      await centre(page, supply);
      await calm();
    });

    const quartermasterDialog = page.getByRole('dialog', { name: 'Edit Role: Quartermaster', exact: true });
    const held = (name: string) =>
      quartermasterDialog
        .locator('label')
        .filter({ has: page.getByText(name, { exact: true }) })
        .getByRole('checkbox');

    await shot(
      'quartermaster',
      async () => {
        expect(state.roles.filter((r) => r.is_system && r.permissions.includes('inventory.*'))).toEqual([]);
        const quartermaster = card('Quartermaster');
        await expect(quartermaster.getByText('System Role', { exact: true })).toBeVisible();
        await tap(page, quartermaster.getByRole('button', { name: 'Edit Quartermaster', exact: true }));
        await quartermasterDialog.waitFor();
        await jumpTo(held('inventory.check_submit'));
        await expect(held('inventory.check_manage')).toBeChecked();
        await expect(held('inventory.check_view')).not.toBeChecked();
        await expect(held('inventory.check_submit')).not.toBeChecked();
        await calm();
      },
      async () => {
        await tap(page, quartermasterDialog.getByRole('button', { name: 'Cancel', exact: true }));
        await expect(quartermasterDialog).toHaveCount(0);
        await centre(page, card('Station Supply Lead'));
      }
    );

    // ── Narrowing the wildcard ──

    await shot('open', async () => {
      await tap(
        page,
        card('Station Supply Lead').getByRole('button', { name: 'Edit Station Supply Lead', exact: true })
      );
      await dialog.waitFor();
      await jumpTo(permission('inventory.check_submit'));
      for (const name of INVENTORY_MODULE) await expect(permission(name)).toBeChecked();
      await expect(permission('storefront.view')).not.toBeChecked();
      await expect(permission('storefront.manage')).not.toBeChecked();
      await expect(category('inventory')).not.toBeChecked();
      expect(await category('inventory').evaluate((el) => (el as HTMLInputElement).indeterminate)).toBe(true);
      await calm();
    });

    await shot('untick', async () => {
      await tap(page, permission('inventory.check_manage'));
      await expect(permission('inventory.check_manage')).not.toBeChecked();
      await page.waitForTimeout(700);
      await tap(page, permission('inventory.check_submit'));
      await expect(permission('inventory.check_submit')).not.toBeChecked();
      for (const name of INVENTORY_MODULE.filter((p) => !UNTICKED.includes(p))) {
        await expect(permission(name)).toBeChecked();
      }
      await calm();
    });

    // ── Saving ──

    await shot('save', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Save Changes', exact: true }));
      await expect.poll(() => state.roleUpdates.length).toBe(1);
      const body = state.roleUpdates[0]?.body ?? {};
      const sent = Array.isArray(body.permissions) ? (body.permissions as string[]) : [];
      expect(state.roleUpdates[0]?.id).toBe(SUPPLY.id);
      expect(body).toEqual({ permissions: SUPPLY_SAVED });
      expect(sent).not.toContain('inventory.*');
      for (const name of UNTICKED) expect(sent).not.toContain(name);
      for (const name of INVENTORY_MODULE.filter((p) => !UNTICKED.includes(p))) expect(sent).toContain(name);
      await expect(dialog).toHaveCount(0);
      await settle(page);
      const supply = card('Station Supply Lead');
      await centre(page, supply);
      await expect(supply.getByText('inventory.*', { exact: true })).toHaveCount(0);
      await expect(supply.getByText(`+${SUPPLY_SAVED.length - 5} more`)).toBeVisible();
    });

    await shot('outro', async () => {
      await page.waitForTimeout(1500);
    });
  });

  expect(state.refused).toEqual([]);
  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
