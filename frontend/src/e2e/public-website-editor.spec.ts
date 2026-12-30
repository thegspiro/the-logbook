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

    test('shows the page with changes that are not saved', async ({ page }) => {
      const sent: string[] = [];
      await open(page, '?tab=pages&page=about', 'About page');
      await page.route('**/api/v1/public-site/draft-page', async (route) => {
        const body = route.request().postDataJSON() as { settings: { about_text: string } };
        sent.push(body.settings.about_text);
        await route.fulfill({
          contentType: 'text/html',
          body: `<!doctype html><style>
              .menu { display: none }
              @media (max-width: 600px) { .menu { display: block } .links { display: none } }
            </style>
            <nav class="links"><a href="#events">Events</a></nav>
            <details class="menu"><summary>Menu</summary><a href="#events">Events</a></details>
            <main style="height: 2000px"><h1>About us</h1><p>${body.settings.about_text}</p></main>`,
        });
      });
      await page.getByLabel(/^About text/).fill('Founded in 1931.');

      const button = page.getByRole('button', { name: 'See the page with your changes' });
      const inDialog = width < 1100;
      await expect(button).toBeVisible({ visible: inDialog });
      if (inDialog) await button.click();

      const picture = page.getByRole('region', { name: 'Picture of the About page' });
      // While it is redrawn there are two frames, the next one out of sight until it has loaded.
      await expect(picture.frameLocator('iframe:not(.invisible)').getByText('Founded in 1931.')).toBeVisible();
      // The picture is hidden from a screen reader, which reads its words beside it.
      await expect(picture.getByRole('heading', { name: 'About us', level: 3 })).toBeAttached();
      await expect(picture.getByRole('paragraph').filter({ hasText: 'Founded in 1931.' })).toBeAttached();
      // Of a menu that is in the page once for each width, only the one on show.
      await picture.page().getByRole('button', { name: 'Phone', exact: true }).click();
      await expect(picture.getByText('Menu', { exact: true })).toBeAttached();
      await expect(picture.getByText('Events', { exact: true })).toHaveCount(0);
      await picture.page().getByRole('button', { name: 'Computer', exact: true }).click();
      await expect(picture.getByText('Events', { exact: true })).toHaveCount(1);
      await expect(picture.getByText('Menu', { exact: true })).toHaveCount(0);
      // The whole page can be reached, not only its first screen.
      await expect
        .poll(() =>
          picture.locator('iframe:not(.invisible)').evaluate((frame) => (frame as HTMLIFrameElement).offsetHeight)
        )
        .toBeGreaterThanOrEqual(2000);
      const fits = await picture.evaluate((box) => box.scrollWidth <= box.clientWidth);
      expect(fits).toBe(true);
      expect(sent).toContain('Founded in 1931.');
    });

    test('places a form in the text, where its controls can be pressed', async ({ page }) => {
      await open(page, '?tab=pages&page=contact', 'Contact page');
      await page.getByLabel(/^Contact text/).fill('Write to us.');
      await page.getByRole('button', { name: 'Insert a form, photo or button' }).click();
      await page.getByRole('combobox', { name: 'Form' }).selectOption({ label: 'Request a visit or program' });
      await page.getByRole('button', { name: 'Insert', exact: true }).click();

      const card = page.getByRole('group', { name: 'Form: Request a visit or program' });
      await expect(card.getByText('Visitors fill it in right on the page.')).toBeVisible();
      await card.getByRole('button', { name: /^Move up/ }).click();
      await expect(card.getByRole('button', { name: /^Move up/ })).toBeDisabled();
      await expect(page.getByLabel('Contact text, after Form: Request a visit or program')).toHaveValue('Write to us.');

      const saved = page.waitForRequest(
        (request) => request.method() === 'PUT' && request.url().includes('/public-site/settings')
      );
      await page.getByRole('button', { name: 'Save changes' }).click();
      const body = (await saved).postDataJSON() as { contact_text: string };
      expect(body.contact_text).toBe('[[form 3f0c1a52-8f0e-4c53-9d0b-6d9a5b8b7f11]]\n\nWrite to us.');

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });

    test('places a photo in the text, with its description', async ({ page }) => {
      const id = '3f0c1a52-8f0e-4c53-9d0b-6d9a5b8b7f12';
      const png = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        'base64'
      );
      await open(page, '?tab=pages&page=contact', 'Contact page');
      await page.route('**/api/v1/public-site/text-photos', (route) => route.fulfill({ status: 201, json: { id } }));
      await page.route(`**/api/v1/public-site/photo-images/${id}`, (route) =>
        route.fulfill({ contentType: 'image/png', body: png })
      );
      await page.getByLabel(/^Contact text/).fill('Write to us.');
      await page.getByRole('button', { name: 'Insert a form, photo or button' }).click();
      await page.getByRole('radio', { name: /^Photo/ }).check();
      await page.locator('input[type=file]').setInputFiles({ name: 'engine.png', mimeType: 'image/png', buffer: png });
      await page.getByLabel(/^Describe the photo/).fill('Engine 2 in the bay');
      await page.getByRole('button', { name: 'Insert', exact: true }).click();

      const card = page.getByRole('group', { name: 'Photo: Engine 2 in the bay' });
      await expect(card.getByText('Shown whole, in its place in the text.')).toBeVisible();
      await expect
        .poll(() => card.locator('img').evaluate((image) => (image as HTMLImageElement).naturalWidth))
        .toBe(1);

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(overflow).toBeLessThanOrEqual(0);

      const saved = page.waitForRequest(
        (request) => request.method() === 'PUT' && request.url().includes('/public-site/settings')
      );
      await page.getByRole('button', { name: 'Save changes' }).click();
      const body = (await saved).postDataJSON() as { contact_text: string };
      expect(body.contact_text).toBe(`Write to us.\n\n[[photo ${id} Engine 2 in the bay]]`);
    });

    test('pictures the pages, each under a switch and a way in that can be pressed', async ({ page }) => {
      await open(page, '', 'The website is set to published');
      const about = page.getByRole('listitem').filter({ hasText: 'About' });
      await about.scrollIntoViewIfNeeded();
      await expect(
        about.frameLocator('iframe:not(.invisible)').getByRole('heading', { name: 'The page' })
      ).toBeVisible();

      const toggle = about.getByRole('switch', { name: 'Show the About page' });
      await toggle.click();
      await expect(toggle).not.toBeChecked();
      await expect(about.getByText('Not on the website')).toBeVisible();
      await expect(page).not.toHaveURL(/page=about/);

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
