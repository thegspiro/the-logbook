import { test, type Route } from '@playwright/test';

import { TEST_DEPARTMENT, TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, bottomMost, prepare, recordShots, settle, tap, zoneDay } from '../../lib/recorder';

/**
 * Short 8BJ — "Can't Find It? Look Under More".
 *
 * The department's navigation is the top bar (Settings → General → Navigation
 * Layout → Top bar, served here as the branding's `navigation_layout`). On a
 * portrait tablet the bar has room for two groups; the rest sit under More,
 * each under its own heading, and More turns bold once a page inside it is
 * open. Then the same app on a phone with the left sidebar: the bottom bar's
 * More opens the drawer, which fades at its foot and shows a More pill.
 *
 * Two screens in one capture. The top bar's More only exists at `md` (768px)
 * and up, and the drawer's fade and pill only below it, so no single viewport
 * shows both; the viewport changes off camera between the two. The compositor
 * scales every frame into the one box shots.json names, so the phone is
 * exactly half the tablet each way and keeps its shape in that box.
 */

const TABLET = { width: 806, height: 1170 };
const PHONE = { width: 403, height: 585 };

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

test.use({ viewport: TABLET, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8bj-look-under-more', async ({ page }) => {
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  // An administrator, as the production note asks, so Admin is one of the
  // groups under More.
  await signIn(page, { permissions: TEST_USER.permissions });

  const state = { layout: 'top' as 'top' | 'left' };
  await page.route('**/api/v1/auth/branding', (route) =>
    json(route, { name: TEST_DEPARTMENT, logo: null, navigation_layout: state.layout })
  );
  // The dashboard's My Hours tile reads this month's shift hours; the
  // fixtures' catch-all `{}` has no current_month, and the read throws.
  const today = zoneDay();
  const month = (hours: number, shifts: number) => ({
    year: today.getUTCFullYear(),
    month: today.getUTCMonth() + 1,
    shifts,
    hours,
    calls: 2,
    pending_shifts: 0,
    pending_hours: 0,
  });
  await page.route('**/api/v1/scheduling/my-hours-history**', (route) =>
    json(route, {
      year: today.getUTCFullYear(),
      earliest_year: today.getUTCFullYear(),
      timezone: ZONE,
      months: [],
      current_month: month(24, 2),
      previous_month: month(36, 3),
    })
  );

  await page.goto('/dashboard');
  await settle(page);

  const topBar = page.getByRole('navigation', { name: 'Main navigation' });
  const topMore = topBar.getByRole('button', { name: 'More', exact: true });
  await topMore.waitFor();

  await recordShots(page, '8bj-look-under-more', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(600);
    });
    await shot('more', async () => {
      await tap(page, topMore);
      await topBar.getByRole('group', { name: 'Training' }).waitFor();
      await page.waitForTimeout(600);
    });
    await shot(
      'bold',
      async () => {
        await tap(page, topBar.getByRole('group', { name: 'Training' }).getByRole('link', { name: 'Course Library' }));
        // An administrator holds training.manage, so CourseLibraryRoute
        // replaces /training/courses with the hub's Course Library tab. Wait
        // for that destination: the standalone URL may already be gone.
        await page.waitForURL((url) => url.pathname === '/training/admin' && url.searchParams.get('tab') === 'courses');
        await settle(page);
      },
      async () => {
        // The officer's switch back to the left sidebar reaches the app as it
        // does from Settings, and the phone is a separate screen.
        state.layout = 'left';
        await page.evaluate(() =>
          window.dispatchEvent(new CustomEvent('branding-updated', { detail: { navigationLayout: 'left' } }))
        );
        await page.setViewportSize(PHONE);
        await page.evaluate(() => window.scrollTo(0, 0));
        await settle(page);
      }
    );
    await shot('phone', async () => {
      await tap(page, await bottomMost(page.getByRole('button', { name: /^More: open full navigation menu/ })));
      await page.getByRole('navigation', { name: 'Side navigation' }).waitFor();
      await page.waitForTimeout(900);
    });
    await shot('pill', async () => {
      const hint = page.getByTestId('side-nav-scroll-hint');
      await page.waitForTimeout(900);
      await tap(page, hint.locator('button'));
      await page.waitForTimeout(1200);
    });
  });
});
