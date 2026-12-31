import { expect, test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { CHIEF_PERMISSIONS, COMPLIANCE_PCT, ME, SCREEN, mock } from './dashboard';
import { menuEntry } from '../../lib/sideMenu';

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
 * My Department, as the chief's grants assemble it: "Your work as Fire Chief"
 * with its four most pressing rows, the rest folded into one button for each
 * area (Gear and supplies is opened), and the two figures it carries;
 * Department pulse with the campaign alone, since the work already lists the
 * grant deadlines and the public request, and there is no finance grant for
 * dues or a budget; Critical exceptions, all zero, so they fold to "All clear ·
 * 5 checks"; Scheduling Operations with a Platoon dropdown and no Station one;
 * and Assets & operations, which has only its clear checks left to name. The
 * "All clear" disclosure is opened only after checking it is shut.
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
  const navButton = (name: string) => menuEntry(nav, { name, exact: true });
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

    await shot('aides', async () => {
      await openGroup('Organization-Settings');
      await centre(page, navButton('Role Management'));
    });

    await shot('personal', async () => {
      await centre(page, nextThirty);
      await expect(nextThirty.getByText('Shift · Command 1').first()).toBeVisible();
      await expect(nextThirty.getByText('Open Shift · Engine 2', { exact: true })).toBeVisible();
      await expect(nextThirty.getByText('Officers Meeting', { exact: true }).first()).toBeVisible();
      await page.waitForTimeout(600);
    });
    const work = main.locator('section[aria-labelledby="your-work-heading"]');

    await shot('department', async () => {
      await page.mouse.move(10, 10);
      const department = tabs.getByRole('tab', { name: /^My Department/ });
      await expect(department).toContainText('11 waiting, 4 urgent');
      await tap(page, department);
      await expect(department).toHaveAttribute('aria-selected', 'true');
      await expect(work.getByRole('heading', { name: 'Your work as Fire Chief' })).toBeVisible();
      await expect(work.getByRole('listitem')).toHaveCount(4);
      await expect(work.getByText('4 urgent', { exact: true })).toBeVisible();
      await settle(page);
      await page.waitForTimeout(900);
    });

    await shot('more', async () => {
      const gear = work.getByRole('button', { name: /^Gear and supplies 2/ });
      await centre(page, gear);
      await tap(page, gear);
      await expect(work.getByText('3 categories low on stock', { exact: true })).toBeVisible();
      await expect(work.getByRole('listitem')).toHaveCount(6);
      await expect(work.getByRole('button', { name: 'Choose areas' })).toBeVisible();
      await page.waitForTimeout(900);
    });

    await shot('compliance', async () => {
      const figure = work.getByRole('link', {
        name: 'Compliance',
        exact: true,
      });
      await centre(page, figure);
      await expect(work).toContainText(`${COMPLIANCE_PCT}%`);
      await page.waitForTimeout(600);
    });

    await shot('pulse', async () => {
      const pulse = main.getByRole('heading', { name: 'Department pulse' });
      await centre(page, pulse);
      await expect(main.getByText('Summaries for the areas you can access · This month')).toBeVisible();
      await expect(main.getByRole('link', { name: /^Campaign progress/ })).toContainText('43%');
      for (const said of [/^Grant deadlines/, /^Public requests/, /^Dues/, /^Budget threshold/]) {
        await expect(main.getByRole('link', { name: said })).toHaveCount(0);
      }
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
      await expect(exceptions.getByRole('link', { name: /^Shifts without an officer/ })).toContainText('None');
      await expect(exceptions.getByRole('link', { name: /^Notification failures/ })).toBeVisible();
      await centre(page, exceptions);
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
      await expect(
        main.getByText('Clear: Expiring lots, Overdue checks, Urgent work orders, Compliance deadlines')
      ).toBeVisible();
      await page.waitForTimeout(1200);
    });

    await shot('ahead', async () => {
      await page.waitForTimeout(900);
      await centre(page, tabs);
    });
  });
});
