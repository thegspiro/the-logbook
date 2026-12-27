import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { json, signIn } from './helpers';

// An officer editing members one after another opens one, saves, and comes back
// to the list. It has to come back on the same page of the list, with the same
// rows on screen (owner request, 2026-12-26). The browser cannot do this alone:
// a link back to the list always opens at its top, and even the Back button
// finds only a loading skeleton to scroll.

const VIEWPORTS = [
  { name: 'iPhone 390x844', width: 390, height: 844 },
  { name: 'desktop 1440x900', width: 1440, height: 900 },
];

const ROSTER = Array.from({ length: 100 }, (_, i) => ({
  id: `member-${i}`,
  organization_id: 'org-1',
  username: `crew${i}`,
  email: `crew${i}@example.org`,
  first_name: 'Crew',
  last_name: `Member${String(i).padStart(2, '0')}`,
  rank: 'firefighter',
  membership_number: `M-${i}`,
  phone: '(555) 867-5309',
  status: 'active',
  hire_date: '2015-04-17',
  roles: [],
  positions: [],
}));

const memberLink = (page: Page, name: string) =>
  page.getByRole('link', { name, exact: true }).filter({ visible: true });

const topOf = (locator: Locator) => locator.evaluate((el) => Math.round(el.getBoundingClientRect().top));

const backToMembers = (page: Page) => page.getByRole('button', { name: 'Back to Members' });

const bottomPager = (page: Page) => page.getByRole('navigation', { name: 'Pagination', exact: true });

async function openRoster(page: Page, url = '/members') {
  await signIn(page, { memberRecord: true, permissions: ['members.view', 'members.manage'] });
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    (route) => void route.fulfill(json(ROSTER))
  );
  // Answers after the roster does, and makes every row taller when it arrives.
  await page.route('**/api/v1/users/contact-info-enabled**', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    await route.fulfill(json({ enabled: true, show_email: true, show_phone: true, show_mobile: true }));
  });
  await page.route(
    '**/api/v1/users/*/service-history**',
    (route) =>
      void route.fulfill(
        json({
          user_id: 'member-40',
          hire_date: null,
          periods: [],
          credited_days: 0,
          credited_years: 0,
          prior_days: 0,
          effective_service_start: null,
          is_recorded: true,
          is_estimated: false,
          default_rejoin_credit: 'full',
        })
      )
  );
  await page.goto(url);
  await expect(memberLink(page, 'Crew Member00')).toBeVisible();
  await expect(page.getByText('Privacy Notice:')).toBeVisible();
}

/** Go to page 2, put Member40 part-way down the window, and open them from there. */
async function openMemberFromPageTwo(page: Page): Promise<number> {
  await bottomPager(page).getByRole('button', { name: '2', exact: true }).click();
  const link = memberLink(page, 'Crew Member40');
  await link.evaluate((el) => window.scrollBy({ top: el.getBoundingClientRect().top - 300, behavior: 'instant' }));
  const top = await topOf(link);
  expect(top).toBeGreaterThan(200);
  expect(top).toBeLessThan(400);
  await link.click();
  await page.waitForURL(/\/members\/member-40$/);
  await expect(backToMembers(page)).toBeVisible();
  return top;
}

async function expectBackAtMember40(page: Page, top: number) {
  await expect(memberLink(page, 'Crew Member40')).toBeVisible();
  await expect
    .poll(async () => Math.abs((await topOf(memberLink(page, 'Crew Member40'))) - top))
    .toBeLessThanOrEqual(3);
  await expect(bottomPager(page).getByRole('button', { name: '2', exact: true })).toHaveAttribute(
    'aria-current',
    'page'
  );
}

test.describe('Members roster returns to where the viewer was', () => {
  for (const viewport of VIEWPORTS) {
    test(`by Back to Members — ${viewport.name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openRoster(page);
      const top = await openMemberFromPageTwo(page);

      await backToMembers(page).click();

      await page.waitForURL(/\/members$/);
      await expectBackAtMember40(page, top);
    });

    test(`by Back to Members, from a list a dashboard link opened — ${viewport.name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openRoster(page, '/members?status=active');
      const top = await openMemberFromPageTwo(page);

      await backToMembers(page).click();

      await page.waitForURL(/\/members\?status=active$/);
      await expect(page.getByLabel('Filter by status')).toHaveValue('active');
      await expectBackAtMember40(page, top);
    });

    test(`by the Back button — ${viewport.name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openRoster(page);
      const top = await openMemberFromPageTwo(page);

      await page.goBack();

      await expectBackAtMember40(page, top);
    });

    test(`changing page from below the list shows the top of the next page — ${viewport.name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openRoster(page);

      await bottomPager(page).getByRole('button', { name: 'Next page' }).click();

      await expect(memberLink(page, 'Crew Member25')).toBeInViewport();
      await expect(page.getByRole('navigation', { name: 'Pagination, above the list' })).toBeInViewport();
    });
  }
});

// First, Last and seven page items did not fit a phone, and ran off both edges.
for (const viewport of [{ name: 'Android 360x780', width: 360, height: 780 }, ...VIEWPORTS]) {
  test(`Members roster page controls stay on the screen — ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openRoster(page);
    await page.getByLabel('Per page:').first().selectOption('10');
    // A middle page draws the most: 1, a gap, three numbers, a gap, the last.
    for (let presses = 0; presses < 4; presses += 1) {
      await bottomPager(page).getByRole('button', { name: 'Next page' }).click();
    }
    await expect(memberLink(page, 'Crew Member40')).toBeVisible();

    for (const name of ['Pagination', 'Pagination, above the list']) {
      const edges = await page
        .getByRole('navigation', { name, exact: true })
        .getByRole('button')
        .evaluateAll((buttons) =>
          buttons
            .map((button) => button.getBoundingClientRect())
            .filter((box) => box.width > 0)
            .map((box) => [box.left, box.right, box.top + box.height / 2])
        );
      expect(Math.min(...edges.map(([left]) => left ?? 0)), `${name}: left edge`).toBeGreaterThanOrEqual(0);
      expect(Math.max(...edges.map(([, right]) => right ?? 0)), `${name}: right edge`).toBeLessThanOrEqual(
        viewport.width
      );
      const middles = edges.map(([, , middle]) => middle ?? 0);
      expect(Math.max(...middles) - Math.min(...middles), `${name}: on one row`).toBeLessThan(5);
    }
  });
}
