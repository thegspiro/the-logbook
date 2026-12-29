import { expect, test, type Page } from '@playwright/test';
import { json, mockApi, signIn, TEST_DEPARTMENT } from './helpers';

const VIEWPORTS = [
  { name: 'narrow portrait', width: 320, height: 568 },
  { name: 'phone portrait', width: 390, height: 844 },
  { name: 'short landscape', width: 568, height: 320 },
] as const;

const LONG = 'West Oakville Volunteer Fire and Emergency Services — Annual Operations Qualification Review';

interface Workflow {
  name: string;
  path: string;
  /** A heading only this page's own body draws, so a refusal or an error page fails the test. */
  heading: string;
  /** What the route requires; the fixture user otherwise holds no permissions. */
  permissions?: string[];
  /** Text from the page's records, where the page lists any. */
  record?: string;
}

const WORKFLOWS: Workflow[] = [
  { name: 'login and MFA', path: '/login', heading: `Sign in to ${TEST_DEPARTMENT}` },
  { name: 'event RSVP and check-in', path: '/events/event-1/check-in', heading: 'Event Check-In' },
  { name: 'member lookup', path: '/members/scan', heading: 'Scan Member ID', permissions: ['users.view'] },
  { name: 'training submission', path: '/training/submit', heading: 'Submit External Training' },
  { name: 'scheduling', path: '/scheduling', heading: 'Shift Scheduling' },
  {
    name: 'inventory scan and checkout',
    path: '/inventory/checkouts',
    heading: 'Temporary Loans',
    permissions: ['inventory.manage'],
    record: LONG,
  },
  { name: 'document access', path: '/documents', heading: 'Documents & Files' },
  { name: 'forms', path: '/forms', heading: 'Forms', permissions: ['forms.manage'], record: LONG },
  {
    name: 'settings',
    path: '/settings',
    heading: 'Organization Settings',
    permissions: ['settings.manage'],
  },
  {
    name: 'administration approvals',
    path: '/admin/audit-log',
    heading: 'Audit Log',
    permissions: ['audit.view'],
    record: 'settings.update',
  },
];

const LOANS = {
  checkouts: [
    {
      checkout_id: 'checkout-1',
      item_id: 'item-1',
      item_name: LONG,
      user_id: 'member-1',
      user_name: 'Alexandria Montgomery-Fitzgerald',
      checked_out_at: '2026-03-01T15:00:00Z',
      expected_return_at: '2026-03-08T15:00:00Z',
      is_overdue: true,
      checkout_reason: 'Annual hose testing',
    },
  ],
  total: 1,
};

const FORM = {
  id: 'form-1',
  organization_id: 'e2e-org',
  name: LONG,
  description: 'Collected at the end of each annual operations review.',
  category: 'operations',
  status: 'published',
  allow_multiple_submissions: true,
  require_authentication: true,
  notify_on_submission: false,
  is_public: false,
  allow_embed: false,
  version: 1,
  is_template: false,
  field_count: 12,
  submission_count: 48,
  created_at: '2026-01-02T15:00:00Z',
  updated_at: '2026-02-10T15:00:00Z',
};

async function installWorkflowData(page: Page) {
  const fixtures: [string | RegExp, unknown][] = [
    ['**/api/v1/events/**', { id: 'event-1', title: LONG, status: 'scheduled', attendees: [], rsvp_status: 'yes' }],
    ['**/api/v1/members/**', { members: [{ id: 'member-1', first_name: 'Alexandria', last_name: LONG }], total: 1 }],
    ['**/api/v1/training/**', { records: [{ id: 'record-1', title: LONG }], courses: [], total: 1 }],
    ['**/api/v1/inventory/**', { items: [{ id: 'item-1', name: LONG, barcode: '012345678901' }], total: 1 }],
    [
      '**/api/v1/documents/**',
      { documents: [{ id: 'document-1', name: `${LONG}.pdf`, can_download: true }], total: 1 },
    ],
    ['**/api/v1/inventory/checkout/active**', LOANS],
    ['**/api/v1/inventory/checkout/overdue**', LOANS],
    [/\/api\/v1\/forms\/?(\?.*)?$/, { forms: [FORM], total: 1, skip: 0, limit: 50 }],
    [
      '**/api/v1/forms/summary',
      {
        total_forms: 1,
        published_forms: 1,
        draft_forms: 0,
        total_submissions: 48,
        submissions_this_month: 6,
        public_forms: 0,
      },
    ],
    ['**/api/v1/admin/**', { items: [{ id: 'approval-1', description: LONG, status: 'pending' }], total: 1 }],
  ];
  for (const [url, body] of fixtures) await page.route(url, (route) => void route.fulfill(json(body)));
}

async function assertMobileBody(page: Page) {
  await page.waitForLoadState('networkidle').catch(() => {});
  await expect(page.locator('body')).not.toContainText('Oops! Something went wrong');
  const dimensions = await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.width + 1);
  await page.keyboard.press('Tab');
  await expect(page.locator(':focus')).toBeVisible();
}

for (const viewport of VIEWPORTS) {
  test.describe(viewport.name, () => {
    test.beforeEach(async ({ page }) => page.setViewportSize(viewport));

    for (const workflow of WORKFLOWS) {
      test(`${workflow.name} @critical-mobile`, async ({ page }) => {
        if (workflow.path === '/login') {
          await mockApi(page);
          await page.route(
            '**/api/v1/auth/login',
            (route) => void route.fulfill(json({ mfa_required: true, mfa_token: 'mfa-e2e' }))
          );
          await page.goto('/login');
          await expect(page.getByRole('heading', { name: workflow.heading, exact: true })).toBeVisible();
          const inputs = page.locator('input:visible');
          if (await inputs.count()) await inputs.first().fill('mobile@example.com');
          await assertMobileBody(page);
          return;
        }

        await signIn(page, workflow.permissions ? { permissions: workflow.permissions } : {});
        await installWorkflowData(page);
        await page.goto(workflow.path);
        // The shared body checks also hold on "Access Denied" and on an error
        // panel, and five of these pages were refused unnoticed until this did.
        await expect(page.getByRole('heading', { name: workflow.heading, exact: true }).first()).toBeVisible();
        if (workflow.record) {
          await expect(page.getByText(workflow.record).filter({ visible: true }).first()).toBeVisible();
        }
        await assertMobileBody(page);

        // Exercise large text and an open overlay without coupling the workflow
        // smoke test to module-specific button copy.
        await page.addStyleTag({ content: 'html { font-size: 125% !important; }' });
        const overlayTrigger = page.locator('button[aria-haspopup]:visible').first();
        if (await overlayTrigger.count()) {
          await overlayTrigger.click();
          await page.keyboard.press('Escape');
        }
        await assertMobileBody(page);
      });
    }

    test('offline recovery @critical-mobile', async ({ page, context }) => {
      await signIn(page);
      await page.goto('/dashboard');
      await context.setOffline(true);
      await expect(page.locator('body')).not.toContainText('Oops! Something went wrong');
      await context.setOffline(false);
      await page.reload();
      await assertMobileBody(page);
    });
  });
}
