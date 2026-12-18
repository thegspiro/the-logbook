import { expect, test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { ACTIVE_MEMBERS, CHIEF_PERMISSIONS, COMPLIANCE_PCT, ME, SCREEN, TOTAL_MEMBERS, mock } from './dashboard';

/**
 * Fire Chief & Department Leadership, Chapters 1 and 2 — "Introduction —
 * Leading with The Logbook" and "The Leadership Dashboard", on a landscape
 * tablet.
 *
 * Signed in as Avery Brooks with exactly the seeded Chief position's grants
 * (`fire_chief` in backend/app/core/permissions.py: the leadership view list
 * plus the chief's own, 114 names, no wildcard). The tour starts on the
 * dashboard's Personal tab, then reads the sidebar: Administration offers
 * every hub, Organization Settings opens to Role Management, Platform
 * Analytics, the Audit Log and Security Alerts, and the approval Admin Hours
 * page is absent (admin_hours.manage is not the chief's), which the "limits"
 * shot asserts. Governance shows Elections and Minutes for the President beat.
 *
 * My Department, as the chief's grants assemble it: Department pulse with the
 * grant and outreach cards only (no finance.manage, so no dues or cash flow);
 * the operations sections the backend emits for these grants (readiness,
 * critical exceptions all zero so they fold to "All clear · 5 checks", member
 * health, command dates, training trend; no pending approvals); the
 * settings.manage Department overview row; Scheduling Operations with a
 * Platoon dropdown and no Station one; and the asset tiles for inventory,
 * apparatus and facilities. The "All clear" disclosure is opened only after
 * checking it is shut.
 *
 * Dashboard, dashboard-widget, scheduling, events and training schemas
 * serialize snake_case; admin hours camelCase. Every name and number is
 * invented.
 */

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 04-chief-01-dashboard', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  // Exactly the Chief position: the tour shows what it opens, and no more.
  await signIn(page, { permissions: CHIEF_PERMISSIONS });
  // A chief of some years has long since waved off the new-member orientation card.
  await page.evaluate((id) => localStorage.setItem(`logbook.learning-prompt-dismissed.v1.${id}`, '1'), ME);
  await mock(page);
  await page.goto('/dashboard');

  const main = page.getByRole('main');
  const nav = page.getByRole('navigation', { name: 'Side navigation' });
  const navButton = (name: string) => nav.getByRole('button', { name, exact: true });
  // A group's header carries aria-controls naming its submenu (submenuId in
  // SideNavigation.tsx); the top-level Members link carries none.
  const group = (id: string) => nav.locator(`button[aria-controls="submenu-${id}"]`);
  /** Open a group, tapping its header only when it says it is shut. */
  const openGroup = async (id: string) => {
    const header = group(id);
    await header.waitFor();
    if ((await header.getAttribute('aria-expanded')) !== 'true') await tap(page, header);
    await expect(header).toHaveAttribute('aria-expanded', 'true');
  };
  const tabs = page.getByRole('tablist', { name: 'Dashboard view' });
  const section = (key: string) => main.locator(`section[aria-labelledby="operations-${key}"]`);
  const nextThirty = main.locator('section[aria-labelledby="next-thirty-days-heading"]');

  await main.getByRole('heading', { name: 'Hi, Avery', level: 1 }).waitFor({ timeout: 15_000 });
  await nextThirty.getByText('Hose and Ladder Drill').waitFor({ timeout: 15_000 });
  await settle(page);

  await recordShots(page, '04-chief-01-dashboard', async (shot) => {
    await shot('hook', async () => {
      await expect(tabs.getByRole('tab', { name: 'Personal' })).toHaveAttribute('aria-selected', 'true');
      await expect(tabs.getByRole('tab', { name: 'My Department' })).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('sidebar', async () => {
      await centre(page, nav.getByText('Administration', { exact: true }));
      for (const name of [
        'Department Setup',
        'Events Administration',
        'Training Administration',
        'Scheduling Administration',
        'Inventory Administration',
      ]) {
        await expect(navButton(name)).toBeVisible();
      }
      await expect(group('Members')).toBeVisible();
      await page.waitForTimeout(900);
      await centre(page, navButton('Reports'));
    });

    await shot('settings', async () => {
      await openGroup('Organization-Settings');
      for (const name of ['Role Management', 'Platform Analytics', 'Audit Log', 'Security Alerts']) {
        await expect(navButton(name)).toBeVisible();
      }
      await centre(page, navButton('Security Alerts'));
    });

    await shot('limits', async () => {
      // admin_hours.manage is not the chief's: the approval page is absent,
      // and the one admin-hours item left is the chief's own log.
      await expect(navButton('Admin Hours')).toHaveCount(0);
      await expect(navButton('My Admin Hours')).toHaveCount(1);
      await centre(page, group('Forms-Comms'));
      await page.waitForTimeout(600);
    });

    await shot('president', async () => {
      await openGroup('Governance');
      for (const name of ['Org Chart', 'Elections', 'Minutes', 'Action Items']) {
        await expect(navButton(name)).toBeVisible();
      }
      await centre(page, navButton('Minutes'));
    });

    await shot('personal', async () => {
      await centre(page, nextThirty);
      await expect(nextThirty.getByText('Shift · Command 1').first()).toBeVisible();
      await expect(nextThirty.getByText('Open Shift · Engine 2', { exact: true })).toBeVisible();
      await expect(nextThirty.getByText('Officers Meeting', { exact: true }).first()).toBeVisible();
      await page.waitForTimeout(600);
    });

    await shot('department', async () => {
      await page.mouse.move(10, 10);
      await tap(page, tabs.getByRole('tab', { name: 'My Department' }));
      await expect(tabs.getByRole('tab', { name: 'My Department' })).toHaveAttribute('aria-selected', 'true');
      await main.getByRole('heading', { name: 'Department pulse' }).waitFor({ timeout: 15_000 });
      await section('upcoming_command_dates').waitFor({ timeout: 15_000 });
      await settle(page);
      await expect(main.getByText('Summaries for the areas you can access · This month')).toBeVisible();
      await expect(main.getByRole('link', { name: /^Grant deadlines/ })).toContainText('Due in the next 30 days');
      await expect(main.getByRole('link', { name: /^Campaign progress/ })).toContainText('43%');
      await expect(main.getByRole('link', { name: /^Community engagement/ })).toBeVisible();
      await expect(main.getByRole('link', { name: /^Public requests/ })).toBeVisible();
      await expect(main.getByRole('link', { name: /^Dues/ })).toHaveCount(0);
      await expect(main.getByRole('link', { name: /^Cash flow/ })).toHaveCount(0);
      await page.waitForTimeout(900);
    });

    await shot('clear', async () => {
      const exceptions = section('critical_exceptions');
      await centre(page, exceptions);
      const fold = exceptions.locator('details');
      await expect(fold.locator('summary')).toHaveText('All clear · 5 checks');
      await page.waitForTimeout(1200);
      // Open the disclosure only when it is shut.
      if ((await fold.getAttribute('open')) === null) await tap(page, fold.locator('summary'));
      await expect(fold).toHaveAttribute('open', '');
      await expect(exceptions.getByRole('button', { name: /^Shifts without an officer/ })).toContainText('None');
      await expect(exceptions.getByRole('button', { name: /^Notification failures/ })).toBeVisible();
      await centre(page, exceptions);
    });

    await shot('cards', async () => {
      await expect(section('pending_approvals')).toHaveCount(0);
      await expect(section('membership_health')).toContainText(String(ACTIVE_MEMBERS));
      const dates = section('upcoming_command_dates').getByRole('button', { name: /^Next 30 days/ });
      await expect(dates).toContainText('Next: ');
      await centre(page, section('upcoming_command_dates'));
      await page.waitForTimeout(900);
    });

    const overview = main.getByRole('region', { name: 'Department overview' });
    await shot('overview', async () => {
      await centre(page, overview);
      await expect(overview).toContainText('Active Members');
      await expect(overview).toContainText(`${TOTAL_MEMBERS} total`);
      await expect(overview.getByRole('button', { name: 'Action Items: 4 open' })).toBeVisible();
      await expect(overview).toContainText('2 pending approval');
    });

    await shot('compliance', async () => {
      await expect(overview).toContainText('Training Compliance');
      await expect(overview).toContainText(`${COMPLIANCE_PCT}%`);
      await page.waitForTimeout(600);
    });

    await shot('scheduling', async () => {
      const heading = main.getByRole('heading', { name: 'Scheduling Operations' });
      await centre(page, heading);
      await expect(main.getByRole('combobox', { name: /^Platoon/ })).toBeVisible();
      await expect(main.getByRole('combobox', { name: /^Station/ })).toHaveCount(0);
      await expect(
        main.getByRole('button', { name: 'Future Coverage Gaps: 3. View filtered schedule.' })
      ).toBeVisible();
      await page.waitForTimeout(900);
    });

    await shot('assets', async () => {
      const heading = main.getByRole('heading', { name: 'Assets & operations' });
      await centre(page, heading);
      await expect(main.getByRole('button', { name: 'Unresolved defects: 1. Open filtered results' })).toBeVisible();
      await page.waitForTimeout(1200);
      await centre(page, main.getByRole('button', { name: 'Upcoming inspections: 1. Open' }));
    });

    await shot('ahead', async () => {
      await centre(page, section('period_trends'));
      await expect(section('period_trends')).toContainText('Training records (+4)');
      await page.waitForTimeout(900);
      await centre(page, tabs);
    });
  });
});
