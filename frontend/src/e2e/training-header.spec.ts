import { test, expect, type Page } from '@playwright/test';
import { json, signIn } from './helpers';

/**
 * Every Training page keeps the Training header: the strip of Training
 * sections, one <h1>, and the strip in the same place as on My Training. The
 * unit tests prove each page draws it; this proves it in a browser, under the
 * real routes, for a member and for a training officer, whose grants decide
 * which sections the strip offers.
 *
 * Owner decisions, 2026-12-07: a section's pages carry no
 * trail through Training Administration; the waiver pages sit in the page
 * column; a missing record keeps the header; the full-screen skills test runner
 * stays headerless but names itself for screen readers. Print pages are out of
 * scope. 2026-12-26: Training Administration and Compliance Settings draw the
 * shorter admin header and not the strip, whose pages stay in the side menu.
 */

const MEMBER = ['training.view'];
const OFFICER = [...MEMBER, 'training.manage', 'settings.manage', 'compliance.manage'];

const SECTION_PAGES = [
  '/training/my-training',
  '/training/submit',
  '/training/record-crew',
  '/training/courses',
  '/training/programs',
  '/training/knowledge-tests',
  '/training/skills-testing',
  '/training/skills-testing/test/new',
  '/attendance-waivers',
  '/attendance-waivers/w1',
];

const OFFICER_PAGES = ['/training/cohorts', '/training/log-shift', '/training/skills-testing/templates/new'];

/** Records that do not exist, answered the way the API answers them. */
const MISSING = [
  { path: '/training/cohorts/c1', api: /\/api\/v1\/training\/cohorts\/c1(\?|$)/ },
  { path: '/training/knowledge-tests/attempts/a1', api: /\/api\/v1\/training\/knowledge-tests\/attempts\/a1(\?|$)/ },
  { path: '/training/my-skill-tests/t1', api: /\/api\/v1\/training\/skills-testing\/tests\/t1(\?|$)/ },
  { path: '/training/skills-testing/test/t1', api: /\/api\/v1\/training\/skills-testing\/tests\/t1(\?|$)/ },
];

const strip = (page: Page) => page.getByRole('navigation', { name: 'Training sections' });

/** Where the strip sits on My Training, which every other page is held to. */
async function referenceBox(page: Page) {
  await page.goto('/training/my-training');
  await expect(strip(page)).toBeVisible();
  const box = await strip(page).boundingBox();
  expect(box).not.toBeNull();
  return box ?? { x: 0, width: 0 };
}

async function expectTrainingHeader(page: Page, reference: { x: number; width: number }) {
  await expect(strip(page)).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  const box = await strip(page).boundingBox();
  expect(Math.abs((box?.x ?? -1) - reference.x)).toBeLessThanOrEqual(1);
  expect(Math.abs((box?.width ?? -1) - reference.width)).toBeLessThanOrEqual(1);
}

test.describe('Training header — training officer', () => {
  for (const path of [...SECTION_PAGES, ...OFFICER_PAGES]) {
    test(`${path} draws the strip in the page column, with one heading`, async ({ page }) => {
      await signIn(page, { permissions: OFFICER });
      const reference = await referenceBox(page);
      await page.goto(path);
      await expectTrainingHeader(page, reference);
    });
  }

  test('a section page carries no trail through Training Administration', async ({ page }) => {
    await signIn(page, { permissions: OFFICER });
    for (const path of ['/training/programs', '/training/skills-testing']) {
      await page.goto(path);
      await expect(strip(page)).toBeVisible();
      await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toHaveCount(0);
    }
  });

  for (const [path, title] of [
    ['/training/admin', 'Training Administration'],
    ['/training/admin?page=records&tab=submissions', 'Training Administration'],
    ['/training/compliance-config', 'Compliance Settings'],
  ] as const) {
    test(`${path} draws the admin header without the strip`, async ({ page }) => {
      await signIn(page, { permissions: OFFICER });
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
      await expect(page.getByTestId('admin-hub-hint')).toBeVisible();
      await expect(strip(page)).toHaveCount(0);
    });
  }

  for (const { path, link, tab } of [
    { path: '/training/courses', link: 'Manage courses', tab: 'courses' },
    { path: '/training/programs', link: 'Manage programs', tab: 'pipelines' },
  ]) {
    test(`${path} stays put for an officer, and ${link} opens its admin page`, async ({ page }) => {
      await signIn(page, { permissions: OFFICER });
      await page.goto(path);
      await page.getByRole('link', { name: link }).click();
      await expect(page).toHaveURL(new RegExp(`/training/admin\\?page=curriculum&tab=${tab}`));
    });
  }

  test('Member Visibility opens in Training Administration', async ({ page }) => {
    await signIn(page, { permissions: OFFICER });
    await page.goto('/training/member-visibility');
    await expect(page).toHaveURL(/\/training\/admin\?page=settings&tab=member-visibility/);
  });

  test('someone who can only change visibility gets the settings on their own page', async ({ page }) => {
    await signIn(page, { permissions: [...MEMBER, 'training.configure'] });
    await page.goto('/training/member-visibility');
    await expect(page.getByRole('heading', { level: 1, name: 'Training Visibility' })).toBeVisible();
    await expect(page.getByText('Training Hours Summary')).toBeVisible();
  });

  for (const { path, api } of MISSING) {
    test(`${path} keeps the header when the record does not exist`, async ({ page }) => {
      await signIn(page, { permissions: OFFICER });
      await page.route(api, (route) => route.fulfill(json({ detail: 'Not found' }, 404)));
      const reference = await referenceBox(page);
      await page.goto(path);
      await expectTrainingHeader(page, reference);
      // Never the record's raw id as a crumb, which a URL-generated trail made.
      await expect(page.getByRole('navigation', { name: 'Breadcrumb' }).getByText(/^(c1|a1|t1|C1|A1|T1)$/)).toHaveCount(
        0
      );
    });
  }

  test('the skills test runner names itself for screen readers', async ({ page }) => {
    await signIn(page, { permissions: OFFICER });
    await page.goto('/training/skills-testing/test/t1/active');
    await expect(page.getByRole('button', { name: 'Leave this test' })).toBeVisible();
    // Full-screen by design: no strip, but a heading to navigate by.
    await expect(strip(page)).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  });
});

test.describe('Training header — member', () => {
  for (const path of SECTION_PAGES) {
    test(`${path} draws the strip in the page column, with one heading`, async ({ page }) => {
      await signIn(page, { permissions: MEMBER });
      const reference = await referenceBox(page);
      await page.goto(path);
      await expectTrainingHeader(page, reference);
    });
  }

  test('an administration page is refused, not drawn with a strip the member cannot use', async ({ page }) => {
    await signIn(page, { permissions: MEMBER });
    await page.goto('/training/admin');
    await expect(page.getByText('Access Denied')).toBeVisible();
    await expect(strip(page)).toHaveCount(0);
  });
});
