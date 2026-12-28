import { test, expect, type Page } from '@playwright/test';
import { signIn } from './helpers';

/**
 * The Public Website editor shows one page of the website at a time, with a
 * Save bar that stays in view once something has changed, however long the
 * open screen is.
 */

const VIEWPORTS = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'tablet', width: 820, height: 1180 },
  { name: 'laptop', width: 1366, height: 768 },
];

const open = async (page: Page, address: string, heading: string) => {
  await signIn(page, { permissions: ['settings.manage'] });
  await page.goto(`/admin/public-website${address}`);
  await expect(page.getByRole('heading', { name: heading })).toBeVisible();
};

for (const { name, width, height } of VIEWPORTS) {
  test.describe(`public website editor on a ${name}`, () => {
    test.use({ viewport: { width, height } });

    test('keeps Save in view and clear of the bottom bar on a screen longer than the window', async ({ page }) => {
      await open(page, '?tab=pages&page=support', 'Support page');
      const saveButton = page.getByRole('button', { name: 'Save changes' });
      await page.getByLabel(/^Support text/).fill('Every gift buys equipment.');

      await expect(page.getByText(/^Not saved yet: Support\./)).toBeVisible();
      await expect(saveButton).toBeInViewport({ ratio: 1 });
      // Fails while the button is under anything else, the phone's bottom bar included.
      await saveButton.click({ trial: true });

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });

    test('goes from the list of pages to one of them and back', async ({ page }) => {
      await open(page, '', 'The website is set to published');
      await page.getByRole('button', { name: 'Edit the About page' }).click();

      await expect(page.getByRole('heading', { name: 'About page' })).toBeInViewport();
      await expect(page.getByLabel(/^About text/)).toBeVisible();
      await expect(page.getByLabel(/^Support text/)).toHaveCount(0);

      await page.goBack();
      await expect(page.getByRole('switch', { name: 'Publish the website' })).toBeVisible();
    });
  });
}
