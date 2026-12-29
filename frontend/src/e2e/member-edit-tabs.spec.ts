import { test, expect, type Page } from '@playwright/test';
import { signIn, TEST_USER } from './helpers';

/**
 * Edit Member shows one section of the record at a time. Its Save bar covers
 * all of them, so it has to stay in view, and tappable, on whichever tab is
 * open once something has changed.
 */

const VIEWPORTS = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'tablet', width: 820, height: 1180 },
  { name: 'laptop', width: 1366, height: 768 },
];

const TABS = ['Personal', 'Contact', 'Membership', 'Staffing', 'Account', 'Voting'];

const open = async (page: Page, query = '') => {
  await signIn(page, {
    memberRecord: true,
    permissions: [...TEST_USER.permissions, 'members.manage', 'elections.manage'],
  });
  await page.goto(`/members/admin/edit/1${query}`);
  await expect(page.getByRole('heading', { level: 1, name: /^Edit Member:/ })).toBeVisible();
};

for (const { name, width, height } of VIEWPORTS) {
  test.describe(`edit member on a ${name}`, () => {
    test.use({ viewport: { width, height } });

    test('fits every tab across the screen, one section at a time', async ({ page }) => {
      await open(page);
      for (const tab of TABS) {
        await page.getByRole('tab', { name: tab, exact: true }).click();
        await expect(page.getByRole('tabpanel', { name: tab, exact: true })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Personal Information' })).toBeVisible({
          visible: tab === 'Personal',
        });
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth
        );
        expect(overflow, `${tab} is ${overflow}px wider than the screen`).toBeLessThanOrEqual(0);
      }
    });

    test('keeps an edit while other tabs are open, with Save in view', async ({ page }) => {
      await open(page);
      await page.getByLabel(/^Middle Name/).fill('Jordan');
      await page.getByRole('tab', { name: 'Contact', exact: true }).click();

      await expect(page.getByText('Not saved yet: Personal.')).toBeVisible();
      const save = page.getByRole('button', { name: 'Save Changes' });
      await expect(save).toBeInViewport({ ratio: 1 });
      // Fails while the button is under anything else, the phone's bottom bar included.
      await save.click({ trial: true });

      await page.getByRole('tab', { name: 'Personal', exact: true }).click();
      await expect(page.getByLabel(/^Middle Name/)).toHaveValue('Jordan');
    });

    test('leaves a refused field in view, not scrolled past to the message above', async ({ page }) => {
      await open(page, '?tab=contact');
      await page.getByRole('button', { name: /Add .*contact/i }).click();
      await page.locator('#contact-0-name').fill('Sam Tester');
      await page.locator('#contact-0-relationship').fill('Spouse');
      await page.getByRole('button', { name: 'Save Changes' }).click();

      const refused = page.locator('#contact-0-phone');
      await expect(refused).toBeFocused();
      await expect(refused).toBeInViewport({ ratio: 1 });
    });

    test('opens on the tab in its address, and Back leaves the member', async ({ page }) => {
      await open(page, '?tab=membership');
      await expect(page.getByRole('heading', { name: 'Department Information' })).toBeVisible();
      await page.getByRole('tab', { name: 'Account', exact: true }).click();
      await expect(page).toHaveURL(/tab=account/);
      await page.goBack();
      await expect(page).not.toHaveURL(/members\/admin\/edit/);
    });
  });
}
