import { test, expect, type Page } from '@playwright/test';
import { json, signIn, openNavigation, TEST_USER } from './helpers';

/** The id every record page below is opened with. */
const RECORD_ID = '8f14e45f-ceea-467a-9f6b-1a2b3c4d5e6f';

/**
 * Every page in the Administration menu draws the shared admin header: a trail
 * opening at "Administration", one <h1> carrying the page's menu name close
 * beneath it, and the header controls beside it. The unit tests prove the component; this proves
 * each page actually renders it, in a browser, under its real route.
 */

const ADMIN_PERMISSIONS = [
  'settings.manage',
  'members.manage',
  'members.manage_id_cards',
  'members.confirm_clearance',
  'members.check_in',
  'users.view',
  'users.view_consents',
  'prospective_members.manage',
  'medical_screening.view',
  'medical_screening.approve_gap',
  'medical_screening.manage',
  'events.manage',
  'training.manage',
  'scheduling.manage',
  'inventory.manage',
  'storefront.manage',
  'admin_hours.manage',
  'notifications.manage',
  'suggestions.manage',
  'forms.manage',
  'reports.view',
  'analytics.view',
  'audit.view',
  'system.manage_stations',
  'positions.manage_permissions',
  'organization.update_settings',
  'inventory.check_manage',
  'elections.manage',
  'minutes.manage',
  'facilities.manage',
  'finance.manage',
  'finance.configure_approvals',
  'history.manage',
  'compliance.manage',
  'integrations.manage',
  'integrations.historical_import',
  'finance.view',
  'finance.approve',
  'finance.budget_review',
  'youth_firesetter.manage',
  'evaluations.configure',
  'evaluations.manage',
  'fundraising.view',
  'fundraising.manage',
  'links.manage',
];

/** [path, the <h1> the page must carry] */
const PAGES: [string, string][] = [
  ['/setup', 'Department Setup'],
  ['/prospective-members', 'Prospective Members'],
  ['/prospective-members/settings', 'Pipeline Settings'],
  ['/members/admin', 'Members Administration'],
  ['/members/scan', 'Scan Member ID'],
  ['/members/admin/waivers', 'Waivers'],
  ['/members/admin/clearance', 'Clearance to Staff'],
  ['/members/admin/reporting-lines', 'Reporting Lines'],
  ['/members/admin/advancements', 'Tier Confirmations'],
  ['/medical-screening', 'Medical Screening'],
  ['/medical-screening/first-annuals', 'First Annual Approvals'],
  ['/events/admin', 'Events Administration'],
  ['/training/admin', 'Training Administration'],
  ['/scheduling/admin', 'Scheduling Administration'],
  ['/inventory/admin', 'Inventory Administration'],
  ['/inventory/admin/quartermaster', 'Quartermaster'],
  ['/inventory/checkouts', 'Quartermaster'],
  ['/inventory/admin/store', 'Department Store'],
  ['/admin-hours/manage', 'Admin Hours'],
  ['/communications/email-templates', 'Email Templates'],
  ['/communications/member-emails', 'Member Emails & Texts'],
  ['/communications/messages', 'Department Messages'],
  ['/communications/suggestion-boxes', 'Suggestion Boxes'],
  ['/communications/photo-use-consent', 'Photo Use Consent'],
  ['/forms', 'Forms'],
  ['/integrations', 'Integrations'],
  ['/reports', 'Reports'],
  ['/settings', 'Organization Settings'],
  ['/settings/roles', 'Role Management'],
  ['/admin/public-portal', 'Public Portal'],
  ['/admin/platform-analytics', 'Platform Analytics'],
  ['/admin/analytics', 'QR Code Analytics'],
  ['/admin/audit-log', 'Audit Log'],
  ['/admin/security-alerts', 'Security Alerts'],
  ['/admin/errors', 'Error Monitor'],
  ['/admin/stations', 'Shared Stations'],
  ['/testing', 'Testing Home'],
  // Sub-pages: hub pages render the hub's own <h1>; settings screens their own.
  ['/members/admin/settings/visibility', 'Members Settings'],
  ['/inventory/admin/checklists/settings', 'Inventory Administration'],
  ['/inventory/admin/checklists/catalog-links', 'Inventory Administration'],
  ['/training/compliance-config', 'Compliance Settings'],
  ['/elections/settings', 'Election Settings'],
  ['/minutes/settings', 'Minutes Settings'],
  ['/facilities/settings', 'Facility Settings'],
  ['/finance/settings', 'Finance Administration'],
  ['/finance/settings/approval-chains', 'Finance Administration'],
  ['/finance/settings/reimbursement-types', 'Finance Administration'],
  ['/finance/settings/quickbooks', 'Finance Administration'],
  ['/history/settings', 'Titles and Clearance'],
  ['/governance/legal', 'Legal Documents'],
  ['/grants', 'Grants & Fundraising'],
  ['/grants/opportunities', 'Grant Opportunities'],
  ['/grants/opportunities/new', 'Add Grant Opportunity'],
  ['/grants/applications', 'Grant Applications'],
  ['/grants/applications/new', 'New Grant Application'],
  ['/grants/campaigns', 'Fundraising Campaigns'],
  ['/grants/donors', 'Donors'],
  ['/grants/donations', 'Donations'],
  ['/grants/donations/new', 'Record Donation'],
  ['/grants/pledges', 'Pledges'],
  ['/grants/events', 'Fundraising Events'],
  ['/grants/zeffy', 'Zeffy'],
  ['/grants/reports', 'Grants & Fundraising Reports'],
  ['/links', 'Short Links'],
  ['/links/e2e-link-1', 'Open house flyer'],
  // Record and tertiary pages below the menu's pages (owner rule, 2026-12-14):
  // the record's name is the title, and the trail leads back to its list.
  ['/members/admin/id-cards', 'ID Cards'],
  ['/members/check-in-station', 'Check-In Station'],
  [`/members/admin/edit/${RECORD_ID}`, `Edit Member: ${TEST_USER.first_name} ${TEST_USER.last_name}`],
  [`/members/admin/history/${RECORD_ID}`, 'Audit History'],
  [`/inventory/admin/clearances/${RECORD_ID}`, 'Departure clearance'],
  ['/integrations/historical-import', 'Historical Data Import'],
  [`/integrations/historical-import/${RECORD_ID}`, 'Historical Import'],
  ['/integrations/mysql-database', 'MySQL Database'],
  [`/integrations/${RECORD_ID}`, 'Integration'],
  ['/communications/member-emails/opt-outs', 'Member Email Opt-Outs'],
  [`/admin-hours/categories/${RECORD_ID}/qr-code`, 'Admin Hours QR Code'],
  ['/reports/saved', 'Saved Reports'],
  [`/scheduling/admin/history-import/${RECORD_ID}`, 'Scheduling Administration'],
  ['/admin/public-website', 'Public Website'],
  ['/admin/public-website/news', 'Website News'],
  // Officer pages inside member sections keep their section strip and draw the
  // admin title beneath it (owner decision, 2026-12-14).
  ['/inventory', 'Inventory Items'],
  ['/inventory/items', 'Inventory Items'],
  ['/inventory/storage-areas', 'Storage Areas'],
  ['/inventory/import', 'Import Inventory from CSV'],
  ['/inventory/put-away', 'Put Away by NFC'],
  ['/inventory/shelf-audit', 'Shelf Audit'],
  ['/training/cohorts', 'Course Cohorts'],
  [`/training/approve/${RECORD_ID}`, 'Approve training credit'],
  ['/training/log-shift', 'Log Shift Report'],
  ['/training/skills-testing/templates/new', 'New Template'],
  [`/training/skills-testing/templates/${RECORD_ID}`, 'View Template'],
  [`/training/skills-testing/templates/${RECORD_ID}/edit`, 'Edit Template'],
  ['/events/templates', 'Event Templates'],
  ['/events/analytics', 'Attendance Trends'],
  ['/events/youth-firesetter', 'Youth Firesetter Cases'],
  [`/events/${RECORD_ID}/edit`, 'Edit Event'],
  [`/events/${RECORD_ID}/monitoring`, 'Check-In Monitoring'],
  [`/events/${RECORD_ID}/analytics`, 'QR Code Analytics'],
  ['/reports/evaluations', 'Templates & periods'],
  [`/reports/evaluations/templates/${RECORD_ID}`, 'Evaluation template'],
  // Finance's officer pages are drawn inside Finance Administration (owner
  // decision, 2026-12-22), so they carry the hub's title like Scheduling's.
  ['/finance', 'Finance Administration'],
  ['/finance/budgets', 'Finance Administration'],
  ['/finance/budget-requests/review', 'Finance Administration'],
  ['/finance/budget-amendments', 'Finance Administration'],
  ['/finance/approvals', 'Finance Administration'],
  ['/finance/reports', 'Finance Administration'],
  ['/finance/dues', 'Finance Administration'],
  ['/finance/screening-invoices', 'Finance Administration'],
];

const shotDir = process.env.ADMIN_HEADER_SHOTS;

/**
 * Shapes for the pages the shared fixtures do not cover. The catch-all
 * answers `{}`, which these pages read as a list and crash on before drawing
 * their header -- the same on the code before this header existed, so the gap
 * is in the fixtures, not the pages. Registered after `signIn`, so they take
 * precedence over the catch-all.
 */
const EMPTY_BY_PATH: Record<string, unknown> = {
  '/api/v1/organization/setup-checklist': { items: [], completed_count: 0, total_count: 0, enabled_modules: [] },
  '/api/v1/messages': { messages: [], total: 0 },
  '/api/v1/messages/roles': [],
  '/api/v1/platform-analytics': {
    totalUsers: 0,
    activeUsers: 0,
    inactiveUsers: 0,
    newUsersLast30Days: 0,
    adoptionRate: 0,
    loginTrend: [],
    modules: [],
    totalEvents: 0,
    eventsLast30Days: 0,
    totalCheckIns: 0,
    trainingHoursLast30Days: 0,
    formsSubmittedLast30Days: 0,
    errorsLast7Days: 0,
    errorTrend: [],
    topErrorTypes: {},
    totalDocuments: 0,
    documentsLast30Days: 0,
    generatedAt: '2026-11-05T12:00:00Z',
  },
  '/api/v1/errors': { errors: [], total: 0 },
  '/api/v1/errors/stats': { total: 0, by_type: {}, recent_errors: [] },
  '/api/v1/errors/codes': { codes: [] },
  '/api/v1/equipment-checks/inventory-link-report': {
    coverage: { linkable: 0, linked: 0, unlinked: 0 },
    templateCount: 0,
    groups: [],
  },
};

Object.assign(EMPTY_BY_PATH, {
  [`/api/v1/users/${RECORD_ID}/with-roles`]: { ...TEST_USER, id: RECORD_ID, status: 'active', roles: [] },
  [`/api/v1/users/${RECORD_ID}/service-history`]: {
    user_id: RECORD_ID,
    hire_date: null,
    periods: [],
    credited_days: 0,
    credited_years: 0,
    prior_days: 0,
    effective_service_start: null,
    is_recorded: false,
  },
  [`/api/v1/users/${RECORD_ID}/supervisor`]: { member_id: RECORD_ID, current: null, history: [] },
  [`/api/v1/elections/members/${RECORD_ID}/voting-eligibility`]: {
    user_id: RECORD_ID,
    voting_wait_waived: false,
    outcomes: [],
  },
  '/api/v1/integrations/historical-imports': { imports: [] },
  '/api/v1/integrations/outside-database': {
    connected: true,
    host: 'db.example.org',
    port: 3306,
    database: 'rescue_app',
    username: 'logbook_reader',
    tls_mode: 'verify_ca',
  },
});

/**
 * Record pages whose detail shapes are large and covered by their own specs.
 * Answered 404 here: the header is drawn on the error state as it is on the
 * loaded one, which is all this spec looks at.
 */
const NOT_FOUND_PATHS = new Set([
  `/api/v1/inventory/clearances/${RECORD_ID}`,
  `/api/v1/integrations/historical-imports/${RECORD_ID}`,
  `/api/v1/scheduling/history-import/${RECORD_ID}`,
  `/api/v1/events/${RECORD_ID}`,
  `/api/v1/training/sessions/approve/${RECORD_ID}`,
  `/api/v1/training/skills-testing/templates/${RECORD_ID}`,
]);

async function mockUncoveredPages(page: Page) {
  await page.route(
    (url) => url.pathname in EMPTY_BY_PATH,
    (route) => route.fulfill(json(EMPTY_BY_PATH[new URL(route.request().url()).pathname]))
  );
  await page.route(
    (url) => NOT_FOUND_PATHS.has(url.pathname),
    (route) => route.fulfill(json({ detail: 'Not found' }, 404))
  );
}

async function expectAdminHeader(page: Page, path: string, title: string) {
  await page.goto(path);
  const h1 = page.locator('h1:visible');
  await expect(h1.first()).toHaveText(title, { timeout: 15_000 });
  await expect(h1).toHaveCount(1);
  // The trail opens the page. Any other navigation drawn above the title -- a
  // module's section strip -- comes after it, as on every admin page.
  const navsBeforeTitle = await page.evaluate(() => {
    const title = [...document.querySelectorAll('h1')].find((el) => (el as HTMLElement).offsetParent !== null);
    const layout = document.querySelector('[data-page-layout="application"]');
    if (!title || !layout) return [];
    return [...layout.querySelectorAll('nav')]
      .filter((nav) => nav.offsetParent !== null)
      .filter((nav) => nav.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING)
      .map((nav) => nav.getAttribute('aria-label') ?? '');
  });
  // Every administration trail opens at "Administration", whatever the URL
  // (owner rule, 2026-12-14), and it comes before anything else drawn above
  // the title, such as a module's section strip.
  expect(navsBeforeTitle[0], `${path} trail comes first`).toBe('Breadcrumb');
  const trail = page.getByRole('navigation', { name: 'Breadcrumb' }).first();
  await expect(trail.getByRole('listitem').nth(1), `${path} trail opens at Administration`).toHaveText(
    'Administration'
  );
  // The title starts at the layout's own gutter, and the trail at its top: a
  // page that pads or centres its own wrapper as well puts its header
  // somewhere its neighbours' is not. No page is exempt (owner rule,
  // 2026-12-14): a narrow column is left-aligned under the header.
  const gutter = await page.locator('[data-page-layout="application"]').evaluate((el) => {
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return { left: box.left + parseFloat(style.paddingLeft), top: box.top + parseFloat(style.paddingTop) };
  });
  const titleLeft = (await h1.first().boundingBox())?.x ?? -1;
  expect(Math.abs(titleLeft - gutter.left), `${path} header inset`).toBeLessThanOrEqual(2);
  const trailTop = (await trail.boundingBox())?.y ?? -1;
  expect(Math.abs(trailTop - gutter.top), `${path} trail top`).toBeLessThanOrEqual(2);
  await expectOneTabStyle(page, path);
  await expectPhoneActions(page, path);
  if (shotDir) {
    await page.screenshot({ path: `${shotDir}/${path.replace(/\//g, '_').replace(/^_/, '')}.png` });
  }
}

/**
 * Section tabs directly under the header sit in the shared card, with the line
 * that says what the open one is for (owner decision, 2026-12-26). Every tab
 * that has room is on screen: from sm up the row wraps rather than scrolling.
 */
async function expectOneTabStyle(page: Page, path: string) {
  const line = page.getByTestId('admin-hub-hint').first();
  if ((await line.count()) === 0) return;
  await expect(line, `${path} describes its open section`).toHaveText(/^[^:]+: \S/);
  if ((page.viewportSize()?.width ?? 0) < 640) return;
  const hidden = await line.evaluate((el) => {
    const card = el.parentElement?.getBoundingClientRect();
    return [...(el.parentElement?.querySelectorAll('[data-hub-hint]') ?? [])]
      .filter((tab) => card && tab.getBoundingClientRect().right > card.right + 1)
      .map((tab) => tab.getAttribute('data-hub-label'));
  });
  expect(hidden, `${path} tabs past the card's edge`).toEqual([]);
}

/**
 * On a phone the header's buttons follow the `page-header-actions` rule every
 * page header uses (owner decision, 2026-12-14): text buttons and links on one
 * row share it at one width, an icon-only button keeps its square, and nothing
 * runs past the screen's edge. A desktop-sized project skips this.
 */
async function expectPhoneActions(page: Page, path: string) {
  const width = page.viewportSize()?.width ?? 0;
  if (width >= 640) return;
  const problems = await page.evaluate(() => {
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const name = (el: Element) => (el.textContent ?? '').trim() || el.getAttribute('aria-label') || el.tagName;
    const title = [...document.querySelectorAll('h1')].find(visible);
    const header = title?.closest('.flex-col');
    const area = header?.querySelector('.page-header-actions');
    if (!area || !visible(area)) return [];
    const found: string[] = [];
    const box = area.getBoundingClientRect();
    if (box.right > window.innerWidth + 1) found.push(`actions run past the screen (${Math.round(box.right)}px)`);
    const children = [...area.children].filter((el) => (el.tagName === 'BUTTON' || el.tagName === 'A') && visible(el));
    const icons = children.filter((el) => el.matches('.btn-icon, .btn-icon-sm'));
    for (const el of icons) {
      if (el.getBoundingClientRect().width > 48) found.push(`icon button stretched: ${name(el)}`);
    }
    const rows = new Map<number, Element[]>();
    for (const el of children.filter((c) => !icons.includes(c))) {
      const top = Math.round(el.getBoundingClientRect().top);
      const key = [...rows.keys()].find((k) => Math.abs(k - top) <= 2) ?? top;
      rows.set(key, [...(rows.get(key) ?? []), el]);
    }
    for (const row of rows.values()) {
      const widths = row.map((el) => el.getBoundingClientRect().width);
      if (Math.max(...widths) - Math.min(...widths) > 1) found.push(`unequal row: ${row.map(name).join(' | ')}`);
    }
    return found;
  });
  expect(problems, `${path} header buttons on a phone`).toEqual([]);
}

test.describe('administration page headers', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, { permissions: ADMIN_PERMISSIONS });
    await mockUncoveredPages(page);
  });

  for (const [path, title] of PAGES) {
    test(`${path} carries the shared header titled "${title}"`, async ({ page }) => {
      await expectAdminHeader(page, path, title);
    });
  }

  test('Events Administration opens the Events Administration hub', async ({ page }) => {
    await page.goto('/dashboard');
    await openNavigation(page);
    await page.locator('aside, nav').getByRole('link', { name: 'Events Administration' }).first().click();
    await expect(page).toHaveURL(/\/events\/admin$/);
    await expect(page.locator('h1:visible')).toHaveText('Events Administration');
  });
});

test.describe('administration menu for a narrow grant', () => {
  test('an audit.view holder finds Audit Log in the side menu', async ({ page }) => {
    await signIn(page, { permissions: ['audit.view'] });
    await page.goto('/dashboard');
    await openNavigation(page);
    const nav = page.locator('aside, nav');
    await nav.getByRole('button', { name: 'Organization Settings' }).first().click();
    await nav.getByRole('link', { name: 'Audit Log' }).first().click();
    await expect(page).toHaveURL(/\/admin\/audit-log$/);
    await expect(page.locator('h1:visible')).toHaveText('Audit Log');
  });
});
