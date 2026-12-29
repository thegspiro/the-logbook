import { expect, test, type Page } from '@playwright/test';
import { json, signIn } from './helpers';

/**
 * A member's profile opens on an overview and keeps each section under a tab.
 * Seen here as a membership officer who also manages training and gear, the
 * viewer with every tab, so the row of tabs is at its longest.
 */

const TABS = ['Overview', 'Training', 'Shifts and hours', 'Equipment', 'Membership', 'Voting'];

const EMPTY = { shifts: 0, hours: 0, calls: 0, pending_shifts: 0, pending_hours: 0 };

const requirement = (id: string, name: string, type: string, done: number, required: number) => ({
  id,
  name,
  requirement_type: type,
  frequency: 'annual',
  required_hours: required,
  original_required_hours: required,
  completed_hours: done,
  progress_percentage: 0,
  is_met: false,
  due_date: null,
  days_until_due: null,
});

const open = async (page: Page, query = '') => {
  await signIn(page, {
    memberRecord: true,
    permissions: [
      'members.view',
      'members.manage',
      'training.manage',
      'scheduling.report',
      'inventory.manage',
      'elections.manage',
    ],
  });
  const answer = (url: string, body: unknown) => page.route(`**/api/v1/${url}`, (route) => route.fulfill(json(body)));
  await answer('organization/modules', {
    enabled_modules: ['training', 'scheduling', 'inventory', 'elections'],
    module_settings: {},
  });
  await answer('training/records**', []);
  await answer('training/compliance-summary/**', {
    user_id: 'member-2',
    requirements_met: 0,
    requirements_total: 2,
    certs_expiring_soon: 0,
    expiring_certificate_ids: [],
    certs_expired: 0,
    compliance_status: 'red',
    compliance_label: 'Non-Compliant',
    hours_this_year: 8.5,
    active_certifications: 0,
  });
  await answer('training/module-config/members/member-2/requirements', {
    user_id: 'member-2',
    requirements_detail: [
      requirement('r-1', 'Annual Continuing Education and Company Drill Hours', 'hours', 8.5, 24),
      requirement('r-2', 'CPR/BLS Provider Certification', 'certification', 0, 1),
    ],
  });
  await answer('scheduling/members/*/hours-history**', {
    year: 2026,
    earliest_year: null,
    timezone: 'America/New_York',
    months: [],
    totals: EMPTY,
    all_time: EMPTY,
    current_month: { year: 2026, month: 12, ...EMPTY },
    previous_month: { year: 2026, month: 11, ...EMPTY },
  });
  await answer('inventory/users/*/inventory', { permanent_assignments: [], active_checkouts: [], issued_items: [] });
  await answer('users/member-2/service-history', {
    user_id: 'member-2',
    hire_date: '2019-04-11',
    periods: [],
    revision: '1',
    credited_days: 2800,
    credited_years: 7.6,
    prior_days: 0,
    effective_service_start: '2019-04-11',
    is_recorded: false,
    is_estimated: false,
  });
  await answer('users/member-2/supervisor', { member_id: 'member-2', current: null, history: [] });
  await answer('users/member-2/qualifications', []);
  await page.goto(`/members/member-2${query}`);
  await expect(page.getByRole('tab', { name: 'Overview' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Requirements met/ })).toHaveCount(query ? 0 : 1);
};

for (const { name, width, height } of [
  { name: 'phone', width: 390, height: 844 },
  { name: 'tablet', width: 820, height: 1180 },
  { name: 'laptop', width: 1366, height: 768 },
]) {
  test.describe(`member profile on a ${name}`, () => {
    test.use({ viewport: { width, height } });

    test('shows one section at a time and never runs off the side', async ({ page }) => {
      await open(page);
      await expect(page.getByRole('tab')).toHaveText(TABS);
      for (const tab of TABS) {
        await page.getByRole('tab', { name: tab, exact: true }).click();
        await expect(page.getByRole('tabpanel', { name: tab, exact: true })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Contact Information' })).toBeVisible({
          visible: tab === 'Overview',
        });
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth
        );
        expect(overflow, `${tab} is ${overflow}px wider than the screen`).toBeLessThanOrEqual(0);
      }
    });

    test('names what is missing and opens where it is dealt with', async ({ page }) => {
      await open(page);
      const list = page.getByRole('region', { name: 'Needs attention' });
      await expect(list.getByText('8.5 of 24 hrs')).toBeVisible();
      await expect(list.getByText('Not recorded')).toBeVisible();

      // Well down the page, so the tabs are off screen when the overview goes.
      const view = list.getByRole('button', { name: 'View: CPR/BLS Provider Certification' });
      await view.evaluate((button) => button.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await view.click();
      await expect(page).toHaveURL(/tab=training/);
      await expect(page.getByRole('heading', { name: 'Training & Certifications' })).toBeVisible();
      await expect(page.getByRole('tab', { name: 'Training' })).toBeFocused();
      await expect(page.getByRole('tab', { name: 'Training' })).toBeInViewport();
    });

    test('opens on the tab in its address, and Back leaves the member', async ({ page }) => {
      await open(page, '?tab=membership');
      await expect(page.getByRole('heading', { name: 'Service History' })).toBeVisible();
      await page.getByRole('tab', { name: 'Voting', exact: true }).click();
      await expect(page).toHaveURL(/tab=voting/);
      await page.goBack();
      await expect(page).not.toHaveURL(/members\/member-2/);
    });
  });
}
