import { expect, test, type Page, type Request, type Route } from '@playwright/test';

import { TEST_USER, mockApi } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { menuEntry } from '../../lib/sideMenu';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * First-Time Setup, Chapters 9–11 — Sign-In Method, Navigation Layout and
 * Completing Setup, on a landscape tablet.
 *
 * Oakville Fire Department has finished steps 1 to 10 as the earlier guides
 * left it: ten modules (02-setup-02), thirty-nine positions (02-setup-03), two
 * stations and three units (02-setup-04), two IT contacts, SMTP email and
 * local storage (02-setup-05). Dana Whitfield, the System Owner, is signed in.
 * The draft and the session are planted off camera. The IT contacts are not
 * persisted by the store (PII), so the capture first fills and saves step 8
 * off camera, then moves to step 11 inside the running app, so the completion
 * screen counts the two contacts the way it would after the real run.
 *
 * Followed as the app runs it, not as the script first wrote it:
 * - Sign-in and layout are steps 11 and 12 of 12 (config/steps.ts), not 10.
 * - Authentik is no longer "selectable, not yet usable": it has a sign-in flow
 *   (auth.py, /oauth/authentik) like Google and Microsoft, and all three are
 *   link-existing-only (oauth_service._link_existing_user). Forgot password
 *   is withdrawn only once the chosen provider is live on the server
 *   (sso_provider_is_live); until then members keep passwords and reset.
 * - Local Passwords is preselected and recommended because the email step
 *   chose SMTP; Gmail or Microsoft 365 would have preselected their provider.
 * - The layout step preselects Top Navigation, and Finish setup saves it, then
 *   completes setup (POST /onboarding/complete). The layout is department-wide
 *   (_persist_session_data_to_org → appearance.navigation_layout) and is
 *   changed later under Settings → General → Profile.
 * - Completion lands on /onboarding/complete, whose What's left list is the
 *   essential, unfinished items of GET /organization/setup-checklist, not the
 *   script's five-step list. That checklist is served here as the backend
 *   computes it for this department: members done at two accounts (the owner
 *   and the IT contact created at completion), roles, apparatus and locations
 *   done, the rest open.
 *
 * The step 8 save, the sign-in save, the layout save, the completion and the
 * review acknowledgement are asserted by body, and the onboarding writes by
 * their session and CSRF headers. Any onboarding or checklist request this
 * capture does not expect fails the run at the end. Every name is invented,
 * every email is at example.com and every phone number is a 555-01xx number.
 */

const SCREEN = { width: 1180, height: 820 };

const DEPARTMENT = 'Oakville Fire Department';
const SESSION = 'onboarding-session-video';
const CSRF = 'csrf-video';
const ORG_ID = 'org-1';

/** 02-setup-02-modules: the four always-on modules, then the six Oakville enabled. */
const ENABLED_MODULES = [
  'members',
  'events',
  'documents',
  'forms',
  'training',
  'inventory',
  'scheduling',
  'apparatus',
  'elections',
  'minutes',
];

const MODULE_SETTINGS = {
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

/**
 * 02-setup-03-positions: every fire department template position except the
 * meeting hall coordinator, plus the custom Chaplain — thirty-nine in all.
 */
const POSITION_IDS = [
  'it_manager',
  'fire_chief',
  'deputy_chief',
  'assistant_chief',
  'captain',
  'lieutenant',
  'engineer',
  'firefighter',
  'emt',
  'president',
  'vice_president',
  'board_of_directors',
  'secretary',
  'assistant_secretary',
  'chief_administrative_aide',
  'president_administrative_aide',
  'treasurer',
  'training_officer',
  'safety_officer',
  'compliance_officer',
  'communications_officer',
  'quartermaster',
  'ems_supply_officer',
  'scheduling_officer',
  'public_outreach',
  'youth_firesetter_interventionist',
  'physicals_coordinator',
  'historian',
  'apparatus_officer',
  'membership_coordinator',
  'assistant_membership_coordinator',
  'fundraising_chair',
  'facilities_manager',
  'member',
  'community_outreach_team',
  'history_committee',
  'fundraising_committee',
  'membership_committee',
  'chaplain',
];

const OWNER = {
  id: 'owner-1',
  first: 'Dana',
  last: 'Whitfield',
  username: 'dwhitfield',
  email: 'dana.whitfield@example.com',
  phone: '(217) 555-0142',
};

const VOLUNTEER = {
  name: 'Marcus Ellery',
  email: 'marcus.ellery@example.com',
  phone: '(217) 555-0158',
  rank: 'firefighter',
};

const BACKUP = {
  email: 'officers@example.com',
  phone: '(217) 555-0176',
  secondary: 'deputy.chief@example.com',
};

// ── The rank ladder as 02-setup-03-positions left it, for step 8's picker ──

const STAMP = '2026-12-01T15:00:00Z';
const rank = (order: number, code: string, name: string, builtIn = true) => ({
  id: `5b0c7e1a-3d42-4f6e-9a1b-00000000000${order}`,
  organization_id: ORG_ID,
  rank_code: code,
  display_name: name,
  description: null,
  sort_order: order,
  is_active: true,
  eligible_positions: null,
  default_permission_count: builtIn ? 1 : 0,
  is_built_in: builtIn,
  created_at: STAMP,
  updated_at: STAMP,
});

const RANKS = [
  rank(0, 'fire_chief', 'Chief'),
  rank(1, 'deputy_chief', 'Deputy Chief'),
  rank(2, 'assistant_chief', 'Assistant Chief'),
  rank(3, 'captain', 'Captain'),
  rank(4, 'lieutenant', 'Lieutenant'),
  rank(5, 'engineer', 'Driver Operator'),
  rank(6, 'firefighter_ii', 'Firefighter II', false),
  rank(7, 'firefighter', 'Firefighter'),
  rank(8, 'emt', 'EMT'),
];

// ── The setup checklist, as get_setup_checklist computes it for Oakville ──

interface ChecklistItem {
  key: string;
  title: string;
  description: string;
  path: string;
  category: string;
  is_complete: boolean;
  count: number;
  required: boolean;
  kind: 'auto' | 'review';
}

const item = (
  key: string,
  title: string,
  description: string,
  path: string,
  category: string,
  count: number,
  options: { kind?: 'auto' | 'review'; done?: boolean } = {}
): ChecklistItem => ({
  key,
  title,
  description,
  path,
  category,
  is_complete: options.done ?? false,
  count,
  required: category === 'essential',
  kind: options.kind ?? 'auto',
});

/** The rows behind the counts: two accounts, 39 positions, 3 units, 2 stations. */
function checklist(acknowledged: ReadonlySet<string>) {
  const items: ChecklistItem[] = [
    item(
      'members',
      'Add Department Members',
      'Import or manually add your department roster. Members need accounts to use the system.',
      '/members/admin',
      'essential',
      2,
      { done: true }
    ),
    item(
      'roles',
      'Review Roles & Permissions',
      'Verify role assignments and fine-tune permissions for each role in your department.',
      '/settings/roles',
      'essential',
      39,
      { done: true }
    ),
    item(
      'apparatus',
      'Set Up Apparatus & Vehicles',
      'Define your apparatus with unit numbers, types, and crew positions for shift staffing.',
      '/apparatus',
      'essential',
      3,
      { done: true }
    ),
    item(
      'locations',
      'Set Up Stations & Locations',
      'Add your stations and rooms for event check-in, scheduling, and resource management.',
      '/locations',
      'essential',
      2,
      { done: true }
    ),
    item(
      'org_settings',
      'Review Organization Settings',
      'Verify department contact info, membership ID format, and contact visibility preferences.',
      '/settings',
      'essential',
      0,
      { kind: 'review', done: acknowledged.has('org_settings') }
    ),
    item(
      'modules',
      'Review Enabled Modules',
      'Enable the modules your department needs: training, scheduling, inventory, forms, and more.',
      '/settings?tab=modules',
      'essential',
      0,
      { kind: 'review', done: acknowledged.has('modules') }
    ),
    item(
      'members_signed_in',
      'Get Members Signed In',
      'Send member logins and confirm they can sign in. Adding a member to the roster does not give them access on its own.',
      '/members/admin',
      'essential',
      1
    ),
    item(
      'documents',
      'Upload SOPs & Policies',
      'Add your standard operating procedures, bylaws, and policy documents so members can find them in one place.',
      '/documents',
      'essential',
      0
    ),
    item(
      'events',
      'Schedule Your First Event',
      'Create a drill, business meeting, or training so members have something to RSVP to and check in against.',
      '/events',
      'essential',
      0
    ),
    item(
      'mfa',
      'Enable Multi-Factor Authentication',
      'Turn on MFA for administrators. This system holds protected health information, and admin accounts are the highest-value target.',
      '/account?tab=security',
      'essential',
      0
    ),
    item(
      'scheduling',
      'Create Shift Templates',
      'Define reusable shift templates (Day Shift, Night Shift, etc.) for faster schedule building.',
      '/scheduling/admin/planning/templates',
      'scheduling',
      0
    ),
    item(
      'training',
      'Set Up Training Courses & Requirements',
      'Create training courses, set certification requirements, and define expiration periods.',
      '/training/admin',
      'training',
      0
    ),
    item(
      'training_requirements',
      'Add Training Requirements',
      'Define mandatory training requirements such as state certifications, NFPA standards, and department-specific courses.',
      '/training/admin?page=setup&tab=requirements',
      'training',
      0
    ),
    item(
      'inventory',
      'Set Up Inventory Categories',
      'Create equipment categories (PPE, tools, uniforms, etc.) so items can be tracked and assigned to members.',
      '/inventory/admin',
      'inventory',
      0
    ),
    item(
      'forms',
      'Create Custom Forms',
      'Build forms for shift checkouts, equipment inspections, surveys, and other data collection.',
      '/forms',
      'forms',
      0
    ),
  ];
  return {
    items,
    completed_count: items.filter((i) => i.is_complete).length,
    total_count: items.length,
    enabled_modules: ENABLED_MODULES,
  };
}

interface Written {
  body: unknown;
  session: string | undefined;
  csrf: string | undefined;
}

interface State {
  arrived: boolean;
  /** The logo the draft carries, drawn once the page is on the app origin. */
  logo: string;
  completed: boolean;
  itTeam: Written[];
  auth: Written[];
  department: Written[];
  complete: Written[];
  acknowledged: Set<string>;
  acknowledgements: string[];
  unexpected: string[];
}

const state: State = {
  arrived: false,
  logo: '',
  completed: false,
  itTeam: [],
  auth: [],
  department: [],
  complete: [],
  acknowledged: new Set(),
  acknowledgements: [],
  unexpected: [],
};

const written = (request: Request): Written => ({
  body: request.postDataJSON() as unknown,
  session: request.headers()['x-session-id'],
  csrf: request.headers()['x-csrf-token'],
});

function onboarding(route: Route, request: Request) {
  const endpoint = new URL(request.url()).pathname.replace('/api/v1/onboarding/', '');
  switch (`${request.method()} ${endpoint}`) {
    case 'GET status':
      return json(route, {
        needs_onboarding: !state.completed,
        is_completed: state.completed,
        current_step: 10,
        total_steps: 12,
        steps_completed: { admin_user: { completed: true }, key_custody: { completed: true } },
        organization_name: DEPARTMENT,
      });
    case 'POST session/it-team':
      state.itTeam.push(written(request));
      return json(route, { success: true, message: 'IT team information saved successfully', step: 'it_team' });
    case 'POST session/auth':
      state.auth.push(written(request));
      return json(route, { success: true, message: 'Authentication platform saved successfully', step: 'auth' });
    case 'POST session/department':
      state.department.push(written(request));
      return json(route, { success: true, message: 'Department information saved successfully', step: 'department' });
    case 'POST complete':
      state.complete.push(written(request));
      state.completed = true;
      return json(route, {
        message: 'Onboarding completed successfully!',
        organization: DEPARTMENT,
        admin_user: OWNER.username,
        completed_at: '2026-12-13T16:05:00+00:00',
        next_steps: 'Work through the department setup checklist at /setup',
      });
    default:
      if (state.arrived) state.unexpected.push(`${request.method()} ${endpoint}`);
      return json(route, { detail: `Not in this guide: ${endpoint}` }, 404);
  }
}

function setupChecklist(route: Route, request: Request) {
  const url = new URL(request.url());
  const path = url.pathname.replace('/api/v1/organization/setup-checklist', '');
  if (request.method() === 'GET' && path === '') return json(route, checklist(state.acknowledged));
  const ack = /^\/([a-z_]+)\/acknowledge$/.exec(path);
  if (request.method() === 'POST' && ack?.[1]) {
    const key = ack[1];
    const on = url.searchParams.get('acknowledged') !== 'false';
    state.acknowledgements.push(`${key}=${String(on)}`);
    if (on) state.acknowledged.add(key);
    else state.acknowledged.delete(key);
    return json(route, { item_key: key, acknowledged: on });
  }
  state.unexpected.push(`${request.method()} setup-checklist${path}`);
  return json(route, { detail: 'Not in this guide' }, 404);
}

async function mockSetup(page: Page) {
  // The E2E fixtures first, serving empty collections: a department that has
  // just finished setup has no shifts, events, training or messages yet. The
  // routes below are registered later, so they win where they overlap.
  await mockApi(page, { empty: true, permissions: ['*'] });
  await page.route('**/api/v1/onboarding/**', (route) => onboarding(route, route.request()));
  await page.route('**/api/v1/organization/setup-checklist**', (route) => setupChecklist(route, route.request()));
  // Step 8's rank picker reads the ladder (useRanks, is_active=true).
  await page.route('**/api/v1/operational-ranks', (route) => json(route, RANKS));
  await page.route('**/api/v1/operational-ranks?**', (route) => json(route, RANKS));
  await page.route('**/api/v1/operational-ranks/validate**', (route) => json(route, { issues: [], total: 0 }));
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
      permissions: ['*'],
    })
  );
  // The app shell after setup: the layout chosen on step 12, and the modules
  // chosen on step 4.
  await page.route('**/api/v1/auth/branding', (route) =>
    json(route, { name: DEPARTMENT, logo: state.logo, navigation_layout: state.completed ? 'left' : 'top' })
  );
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, {
      enabled_modules: [...ENABLED_MODULES, 'roles', 'settings'],
      module_settings: MODULE_SETTINGS,
      configured: true,
    })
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
  await page.route('**/api/v1/messages/inbox**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return json(route, path.endsWith('/unread-count') ? { unread_count: 0 } : []);
  });
}

/** The plain round logo 02-setup-01-organization uploaded, as the data URL the draft keeps. */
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

/** What RoleSetup persists per selected position; only the count is read on these screens. */
const positionsConfig = () =>
  Object.fromEntries(
    POSITION_IDS.map((id, index) => [
      id,
      {
        id,
        name: id
          .split('_')
          .map((word) => (word[0] ?? '').toUpperCase() + word.slice(1))
          .join(' '),
        description: '',
        icon: 'Users',
        priority: 100 - index,
        permissions: {},
        isCustom: id === 'chaplain',
      },
    ])
  );

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 02-setup-06-finish', async ({ page }) => {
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
  await mockSetup(page);

  // Off camera: leave the draft and the session as steps 1 to 10 would have.
  await page.goto('/privacy');
  const logo = await drawLogo(page);
  state.logo = logo;
  await page.evaluate(
    ({ department, logoData, owner, modules, positions, session, csrf }) => {
      localStorage.setItem('has_session', '1');
      // A System Owner who has only just signed up has not waved off the
      // dashboard's orientation prompt, so nothing about it is planted.
      localStorage.setItem(
        'onboarding-storage',
        JSON.stringify({
          state: {
            departmentName: department,
            organizationType: 'fire_department',
            logoData,
            navigationLayout: 'top',
            systemOwnerFirstName: owner.first,
            systemOwnerLastName: owner.last,
            systemOwnerEmail: owner.email,
            positionsConfig: positions,
            reconciledSeededSlugs: [],
            selectedModules: modules,
            moduleStatuses: Object.fromEntries(modules.map((id) => [id, 'enabled'])),
            emailPlatform: 'selfhosted',
            emailConfigured: true,
            fileStoragePlatform: 'local',
            authPlatform: null,
          },
          version: 0,
        })
      );
      sessionStorage.setItem('onboarding_session_id', session);
      sessionStorage.setItem('onboarding_csrf_token', csrf);
    },
    {
      department: DEPARTMENT,
      logoData: logo,
      owner: OWNER,
      modules: ENABLED_MODULES,
      positions: positionsConfig(),
      session: SESSION,
      csrf: CSRF,
    }
  );
  state.arrived = true;

  // Off camera: step 8 as 02-setup-05-integrations filled it. The contacts
  // live only in memory, so the rest of the run stays in this page load.
  await page.goto('/onboarding/it-team');
  const main = page.getByRole('main');
  await main.getByRole('heading', { name: 'IT & Backup Contacts', exact: true }).waitFor();
  await expect(page.locator('#it-contact-1-name')).toHaveValue(`${OWNER.first} ${OWNER.last}`);
  await page.locator('#it-contact-1-phone').fill(OWNER.phone);
  await main.getByRole('button', { name: 'Add Member', exact: true }).click();
  const second = main
    .locator('div.card-secondary')
    .filter({ has: page.locator('h4', { hasText: 'IT Team Member 2' }) });
  await second.locator('input[id$="-name"]').fill(VOLUNTEER.name);
  await second.locator('input[id$="-email"]').fill(VOLUNTEER.email);
  await second.locator('input[id$="-phone"]').fill(VOLUNTEER.phone);
  const rankPicker = page.getByRole('combobox', { name: 'Operational rank for IT contact 2' });
  await expect(rankPicker.locator('option')).toHaveCount(RANKS.length + 1);
  await rankPicker.selectOption(VOLUNTEER.rank);
  await page.locator('#backup-email').fill(BACKUP.email);
  await page.locator('#backup-phone').fill(BACKUP.phone);
  await page.locator('#secondary-admin-email').fill(BACKUP.secondary);
  await main.getByRole('button', { name: 'Continue to Email', exact: true }).click();
  await page.waitForURL('**/onboarding/email-platform');
  await expect.poll(() => state.itTeam.length).toBe(1);
  expect(state.itTeam[0]?.session).toBe(SESSION);

  // Steps 9 and 10 were saved in 02-setup-05-integrations; jump to step 11
  // through the router, which keeps the in-memory contacts.
  await page.evaluate(() => {
    window.history.pushState({}, '', '/onboarding/authentication');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await page.waitForURL('**/onboarding/authentication');
  await main.getByRole('heading', { name: 'Sign-In Method', exact: true }).waitFor();
  await expect(page.getByText('Your setup session has ended')).toHaveCount(0);
  await page.evaluate(() => window.scrollTo(0, 0));
  await settle(page);
  await page.waitForTimeout(800);

  const authCard = (name: string) =>
    main.locator('button', { has: page.locator('h3', { hasText: new RegExp(`^${name}$`) }) });

  await recordShots(page, '02-setup-06-finish', async (shot) => {
    // ── Step 11: Sign-In Method ──

    await shot('signin', async () => {
      await expect(main.getByText('Step 11 of 12: Sign-In Method')).toBeAttached();
      await expect(main.getByText('Recommended for you')).toHaveCount(0);
      for (const name of ['Google OAuth', 'Microsoft Entra ID', 'Authentik SSO', 'Local Passwords'])
        await expect(authCard(name)).toBeVisible();
      await page.waitForTimeout(1500);
      await centre(page, authCard('Local Passwords'));
      await expect(authCard('Local Passwords')).toHaveAttribute('aria-pressed', 'true');
      await expect(authCard('Local Passwords')).toContainText('Recommended');
    });

    await shot('local', async () => {
      const local = authCard('Local Passwords');
      await expect(local).toContainText('Passwords hashed with Argon2id');
      await expect(local).toContainText('No external services required');
      await expect(local).toContainText('Admins manage user accounts directly in the system.');
      await centre(page, local);
    });

    await shot('providers', async () => {
      const google = authCard('Google OAuth');
      const microsoft = authCard('Microsoft Entra ID');
      await expect(google).toHaveAttribute('aria-pressed', 'false');
      await expect(google).toContainText(
        "plus GOOGLE_REDIRECT_URI set to this server's Google callback address. Until then members sign in with passwords."
      );
      await expect(microsoft).toContainText('Members sign in with their Microsoft 365 work account');
      await expect(microsoft).toContainText(
        "plus AZURE_AD_REDIRECT_URI set to this server's Microsoft callback address. Until then members sign in with passwords."
      );
      await centre(page, google);
      await page.waitForTimeout(4000);
      await centre(page, microsoft);
    });

    await shot('authentik', async () => {
      const authentik = authCard('Authentik SSO');
      await expect(authentik).toContainText('Self-hosted, open-source SSO');
      await expect(authentik).toContainText('Until then members sign in with passwords.');
      await centre(page, authentik);
    });

    await shot('save-signin', async () => {
      const go = main.getByRole('button', { name: 'Continue to next step' });
      await centre(page, go);
      await page.waitForTimeout(4500);
      await tap(page, go);
      await expect(page.getByText('Sign-in method saved')).toBeVisible();
      await page.waitForURL('**/onboarding/navigation-choice');
      await main.getByRole('heading', { name: 'Choose Your Navigation Style', exact: true }).waitFor();

      await expect.poll(() => state.auth.length).toBe(1);
      const saved = state.auth[0];
      expect(saved?.session).toBe(SESSION);
      expect(saved?.csrf).toBe(CSRF);
      expect(saved?.body).toEqual({ platform: 'local' });
    });

    // ── Step 12: Navigation Layout ──

    const topCard = main.getByRole('button', { name: 'Top navigation layout', exact: true });
    const leftCard = main.getByRole('button', { name: 'Left sidebar navigation layout', exact: true });

    await shot('layout', async () => {
      await expect(main.getByText('Step 12 of 12: Navigation Layout')).toBeAttached();
      await centre(page, main.getByText('Where should the main menu go?'));
      await expect(topCard).toHaveAttribute('aria-pressed', 'true');
      await expect(leftCard).toHaveAttribute('aria-pressed', 'false');
      await page.waitForTimeout(2500);
      await centre(page, topCard);
    });

    await shot('everyone', async () => {
      await expect(topCard).toContainText('Links displayed horizontally across the top of the page');
      await expect(leftCard).toContainText('Links displayed vertically down the left side of the page');
      await centre(page, leftCard);
    });

    await shot('finish', async () => {
      await tap(page, leftCard);
      await expect(leftCard).toHaveAttribute('aria-pressed', 'true');
      await expect(topCard).toHaveAttribute('aria-pressed', 'false');
      const finish = main.getByRole('button', { name: 'Finish setup', exact: true });
      await centre(page, finish);
      await expect(main.getByText('You can change this later in Settings.')).toBeVisible();
      await page.waitForTimeout(3500);
      // Nothing is saved until Finish setup.
      expect(state.department).toEqual([]);
      await tap(page, finish);
      await expect(page.getByText('Setup complete', { exact: true })).toBeVisible();
      await page.waitForURL('**/onboarding/complete');
      await page.getByRole('heading', { name: `${DEPARTMENT} is set up`, exact: true }).waitFor();

      await expect.poll(() => state.complete.length).toBe(1);
      expect(state.department).toHaveLength(1);
      const layout = state.department[0];
      expect(layout?.session).toBe(SESSION);
      expect(layout?.csrf).toBe(CSRF);
      expect(layout?.body).toEqual({ name: DEPARTMENT, logo, navigation_layout: 'left' });
      const done = state.complete[0];
      expect(done?.session).toBe(SESSION);
      expect(done?.csrf).toBe(CSRF);
      expect(done?.body).toEqual({});
    });

    // ── Setup complete ──

    const finished = page.getByRole('main');

    await shot('complete', async () => {
      const summary = finished.locator('section[aria-labelledby="setup-summary-heading"]');
      const entry = (label: string) =>
        summary.locator('dl > div').filter({ has: page.locator('dt', { hasText: label }) });
      await expect(entry('Modules enabled').locator('dd')).toHaveText('10');
      await expect(entry('Positions defined').locator('dd')).toHaveText('39');
      await expect(entry('Sign-in method').locator('dd')).toHaveText('Username & password');
      await expect(entry('Email platform').locator('dd')).toHaveText('SMTP');
      await expect(entry('File storage').locator('dd')).toHaveText('Local storage');
      await expect(entry('IT contacts').locator('dd')).toHaveText('2');
      await expect(summary).toContainText('Training & Certifications');
      await page.waitForTimeout(2500);
      await centre(page, summary);
    });

    await shot('whats-left', async () => {
      const left = finished.locator('section[aria-labelledby="next-steps-heading"]');
      const open = left.getByRole('listitem');
      await expect(open).toHaveCount(6);
      await expect(open.first()).toContainText('Review Organization Settings');
      await expect(left.getByRole('button', { name: 'Add Department Members', exact: true })).toHaveCount(0);
      await centre(page, left);
      await page.waitForTimeout(5000);
      const go = finished.getByRole('link', { name: 'Go to Department Setup', exact: true });
      await centre(page, go);
      await expect(finished.getByRole('link', { name: 'Skip to Dashboard', exact: true })).toBeVisible();
    });

    // ── Department Setup ──

    const card = (title: string) => page.locator('div.card').filter({ has: page.locator('h3', { hasText: title }) });

    await shot('checklist', async () => {
      await tap(page, finished.getByRole('link', { name: 'Go to Department Setup', exact: true }));
      await page.waitForURL('**/setup');
      await page.getByRole('heading', { name: 'Department Setup', exact: true }).waitFor();
      const progress = page.getByText('Setup Progress').locator('..');
      await expect(progress).toContainText('4 / 15 steps');
      await expect(page.getByText('27%', { exact: true })).toBeVisible();
      await settle(page);
      await page.waitForTimeout(2500);
      const members = card('Add Department Members');
      await expect(members).toContainText('2 items');
      await centre(page, members);
      await expect(card('Review Roles & Permissions')).toContainText('39 items');
      await expect(card('Set Up Apparatus & Vehicles')).toContainText('3 items');
      await expect(card('Set Up Stations & Locations')).toContainText('2 items');
    });

    await shot('first-steps', async () => {
      const signedIn = card('Get Members Signed In');
      await expect(signedIn).toContainText('Required');
      await centre(page, signedIn);
      await page.waitForTimeout(3500);
      await centre(page, card('Schedule Your First Event'));
    });

    await shot('reviewed', async () => {
      const settings = card('Review Organization Settings');
      await centre(page, settings);
      await expect(settings).toContainText('Nothing to count here');
      await page.waitForTimeout(3000);
      await tap(page, page.getByRole('button', { name: 'Mark Review Organization Settings as reviewed', exact: true }));
      await expect(page.getByText('“Review Organization Settings” marked reviewed')).toBeVisible();
      await expect(
        page.getByRole('button', { name: 'Mark Review Organization Settings as not reviewed', exact: true })
      ).toBeVisible();
      await expect.poll(() => state.acknowledgements).toEqual(['org_settings=true']);
      const progress = page.getByText('Setup Progress').locator('..');
      await expect(progress).toContainText('5 / 15 steps');
      await expect(page.getByText('33%', { exact: true })).toBeVisible();
      await page.waitForTimeout(1500);
      await centre(page, progress);
    });

    await shot('mfa', async () => {
      const mfa = card('Enable Multi-Factor Authentication');
      await expect(mfa).toContainText('Required');
      await centre(page, mfa);
    });

    await shot('modules-config', async () => {
      await centre(page, page.getByRole('heading', { name: 'Module Configuration', exact: true }));
      for (const title of [
        'Create Shift Templates',
        'Set Up Training Courses & Requirements',
        'Add Training Requirements',
        'Set Up Inventory Categories',
        'Create Custom Forms',
      ])
        await expect(card(title)).toBeVisible();
      await page.waitForTimeout(2500);
      await centre(page, card('Create Custom Forms'));
    });

    // ── The dashboard ──

    const nav = page.getByRole('navigation', { name: 'Side navigation' });

    await shot('dashboard', async () => {
      await tap(page, menuEntry(nav, { name: 'Dashboard', exact: true }));
      await page.waitForURL('**/dashboard');
      await page
        .getByRole('main')
        .getByRole('heading', { name: `Hi, ${OWNER.first}`, level: 1 })
        .waitFor({ timeout: 15_000 });
      await expect(page.getByText('New here? Start with the basics')).toBeVisible();
      await expect(page.getByText('Nothing scheduled through', { exact: false })).toBeVisible();
      await settle(page);
    });

    await shot('outro', async () => {
      const setup = menuEntry(nav, { name: 'Department Setup', exact: true });
      await expect(setup).toBeVisible();
      await centre(page, setup);
      await settle(page);
    });
  });

  expect(state.unexpected).toEqual([]);
});
