import { expect, test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, choose, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { TRAUMA_ITEM } from '../15-skills-01-sheet/skills';
import {
  COHORT_NAME,
  COHORT_ROOM,
  CPR,
  DASHBOARD_URL,
  HOURS,
  KARA,
  MORGAN,
  PAST_COHORT,
  PERMISSIONS,
  RILEY,
  RS_ID,
  SCORECARD,
  SCREEN,
  SESSION,
  START,
  filed,
  full,
  mock,
  state,
} from './officer';

/**
 * Training Officer Part 1, Chapters 1 and 5 — the introduction and "What
 * You've Built, and What's Next", on a landscape tablet.
 *
 * Opens on Training Administration's Overview, the same dashboard and data as
 * 05-officer-01-dashboard: 75% compliant, four certificates expiring inside
 * ninety days, and a capacity-limited Hazmat class with three seats open (all
 * asserted). The role beats are narrated from the seeded Training Officer
 * position in DEFAULT_POSITIONS (backend/app/core/permissions.py), which holds
 * events.manage as well as events.view — not the "view access to Events" the
 * script says — so the capture signs in with events.manage and the hub header
 * shows Create Session (asserted). After the Part 1 / Part 2 beat the
 * dashboard is reloaded off camera for the close: Requirements Status, Recent
 * Completions, Training Hours and Members Needing Intervention.
 *
 * Then four quick cuts of Part 2: the Compliance Matrix queue, Program
 * Management › Reports' Compliance Report (its export request asserted), the
 * cohort wizard's preview of Recruit School (driven off camera, as in
 * 14-cohorts-02-generate, from a smaller copy of its data kept here: that
 * guide's shared course.ts carries an unused parameter that fails this
 * capture's type check), and an accepted skills test scorecard (from
 * 15-skills-03-validate's data). Every name, date and number is invented;
 * the dashboard's dates are relative to the render day.
 */

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 05-officer-05-bookends', async ({ page }) => {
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
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto(DASHBOARD_URL);

  const main = page.getByRole('main');
  // Each dashboard widget is one link, titled by its heading.
  const widget = (title: string) => main.getByRole('link', { name: new RegExp(`^${title}`) });
  const compliance = widget('Department Compliance');
  const upcoming = widget('Upcoming Expirations');
  const capacity = widget('Upcoming Session Capacity');
  const requirements = widget('Requirements Status');
  const recent = widget('Recent Completions');
  const trainingHours = widget('Training Hours');
  const intervention = widget('Members Needing Intervention');
  const title = main.getByRole('heading', {
    level: 1,
    name: 'Training Administration',
  });
  const areas = main.getByRole('tablist', { name: 'Training admin areas' });
  const createSession = main.getByRole('button', { name: 'Create Session' });

  const openDashboard = async () => {
    await compliance.waitFor({ timeout: 15_000 });
    await settle(page);
  };

  await openDashboard();
  await expect(compliance).toContainText('75%');
  await expect(compliance).toContainText('6 of 8 graded members · 1 not applicable');
  await expect(upcoming).toContainText(`${full(RILEY)} · ${CPR}`);
  await expect(capacity).toContainText(SESSION);
  await expect(capacity).toContainText('3 open');
  await expect(createSession).toBeVisible();

  await recordShots(page, '05-officer-05-bookends', async (shot) => {
    // ── Chapter 1 ──
    await shot('hook', async () => {
      await centre(page, compliance);
      await page.waitForTimeout(3500);
      await centre(page, upcoming);
    });
    await shot('dashboard', async () => {
      await page.waitForTimeout(2500);
      await centre(page, capacity);
    });
    await shot('role', async () => {
      await centre(page, areas);
    });
    await shot('reach', async () => {
      await page.waitForTimeout(3000);
      await centre(page, createSession);
    });
    await shot(
      'parts',
      async () => {
        await centre(page, title);
      },
      // The close returns to the dashboard: reloaded here, under the held frame.
      async () => {
        await page.goto(DASHBOARD_URL);
        await openDashboard();
      }
    );

    // ── Chapter 5 ──
    await shot('built', async () => {
      await expect(requirements).toContainText(HOURS);
      await expect(requirements).toContainText('Ongoing');
      await page.waitForTimeout(1500);
      await centre(page, requirements);
    });
    await shot('paid', async () => {
      await expect(recent).toContainText(`${full(MORGAN)} · Pump Operations Refresher`);
      await centre(page, recent);
      await page.waitForTimeout(2200);
      await centre(page, trainingHours);
      await page.waitForTimeout(1600);
      await centre(page, intervention);
    });
    await shot('advice', async () => {
      await centre(page, compliance);
    });

    // ── Part 2, in quick cuts ──
    await shot(
      'matrix',
      async () => {
        await tap(page, main.getByRole('tab', { name: /^Compliance Matrix/ }));
        const queueNav = main.getByRole('navigation', {
          name: 'Compliance queue',
        });
        await queueNav.waitFor();
        await settle(page);
        await expect(
          main.getByText('9 tracked members · 3 requirements · 1 non-compliant, 1 at risk, 1 not applicable')
        ).toBeVisible();
        await expect(main.getByRole('heading', { level: 3, name: filed(KARA) })).toBeVisible();
        await centre(page, queueNav);
      },
      async () => {
        await page.goto('/training/admin?page=enhancements&tab=reports');
        await main.getByRole('heading', { name: 'Reports & Analytics' }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );
    await shot(
      'report',
      async () => {
        const card = main.getByRole('button', { name: /^Compliance Report/ });
        await centre(page, card);
        const [download] = await Promise.all([page.waitForEvent('download'), tap(page, card)]);
        expect(download.suggestedFilename()).toMatch(/^training_report_compliance_\d{4}-\d{2}-\d{2}\.csv$/);
        expect(state.exports).toEqual([{ report_type: 'compliance', format: 'csv' }]);
      },
      // The wizard's first two steps, as 14-cohorts-02-generate takes them.
      async () => {
        await page.goto('/training/admin?page=records&tab=cohorts');
        await main.getByText(PAST_COHORT.name).waitFor({ timeout: 15_000 });
        await settle(page);
        const next = main.getByRole('button', { name: 'Next', exact: true });
        await tap(page, main.getByRole('button', { name: 'New cohort' }).first());
        await choose(page, main.locator('#cohort-course'), RS_ID);
        await main.locator('#cohort-name').fill(COHORT_NAME);
        await tap(page, next);
        const start = main.locator('#cohort-start');
        await start.waitFor();
        await start.fill(START);
        for (const day of ['Tue', 'Thu']) {
          await tap(page, main.getByRole('button', { name: day, exact: true }));
        }
        await choose(page, main.locator('#cohort-policy'), 'next_business_day');
        await choose(page, main.locator('#cohort-location'), COHORT_ROOM);
        await tap(page, next);
        await main.getByText(/15 classes from/).waitFor({ timeout: 15_000 });
        expect(state.previews.at(-1)).toMatchObject({
          course_id: RS_ID,
          start_date: START,
          meeting_days: [1, 3],
          location_id: COHORT_ROOM,
        });
        await settle(page);
        await page.evaluate(() => window.scrollTo(0, 0));
      }
    );
    await shot(
      'cohort',
      async () => {
        await centre(page, main.getByText(/15 classes from/));
      },
      async () => {
        await page.goto(`/training/skills-testing/test/${SCORECARD.id}`);
        await main.getByRole('heading', { name: `${TRAUMA_ITEM.name} result` }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );
    await shot('scorecard', async () => {
      const verdict = main.getByText(/^Passed/).first();
      const accepted = main.getByText(/^Accepted .* by Alex Tester\./);
      await expect(verdict).toBeVisible();
      await expect(main.getByText('John Smith', { exact: true }).first()).toBeVisible();
      await expect(accepted).toBeVisible();
      await centre(page, verdict);
      await page.waitForTimeout(2500);
      await centre(page, main.getByText('Controls major bleeding within 60 seconds'));
      await page.waitForTimeout(2000);
      await centre(page, accepted);
    });
  });
});
