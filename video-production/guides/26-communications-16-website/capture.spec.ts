import { settle, tap } from '../../lib/recorder';
import { CHIEF, WEBSITE, communicationsGuide } from '../../lib/communications';

/**
 * The Communications Guide, Episode 16 — "Your Public Website".
 *
 * The website set up from its settings page: a look, a welcome, the pages to show, a preview, and
 * the switch that publishes it.
 */

communicationsGuide(
  '26-communications-16-website',
  'your public website',
  CHIEF,
  '/admin/public-website',
  async ({ page, shot, open, top, ring, beat, type }) => {
    const headed = (name: string) => page.getByRole('heading', { name, exact: true });
    const show = (name: string) => page.getByRole('switch', { name: `Show the ${name} page` });

    await page.goto(WEBSITE);
    await settle(page);
    await shot(
      'hook',
      () => beat(1),
      () => open('/admin/public-website')
    );
    await shot('open', async () => {
      await beat(5);
      await ring(page.getByText('The website is set to not published'));
    });
    await shot('look', async () => {
      await top(headed('Look'));
      await tap(page, page.getByRole('radio', { name: /^Modern/ }));
      await type(page.getByLabel(/^Tagline/), 'Neighbors helping neighbors');
    });
    await shot('pages', async () => {
      await top(headed('About page'));
      await ring(show('About'));
      await beat(1);
      await top(headed('Events page'));
      await ring(show('Events'));
      await beat(0.8);
      await top(headed('News page'));
      await tap(page, show('News'));
      await ring(show('News'));
    });
    await shot('self', async () => {
      await beat(2.5);
      await top(headed('Events page'));
      await beat(1);
      await top(headed('Contact page'));
      await ring(page.getByRole('group', { name: 'Show on the website' }));
    });
    await shot('hidden', async () => {
      await top(headed('Events page'));
      await ring(headed('Events page').locator('xpath=ancestor::*[contains(@class,"card")][1]'));
    });
    await shot(
      'save',
      async () => {
        await tap(page, page.getByRole('button', { name: 'Save changes' }));
        await page.waitForTimeout(700);
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
        await page.waitForTimeout(900);
        await ring(page.getByRole('button', { name: /^Preview website/ }));
      },
      async () => {
        await page.goto(WEBSITE);
        await settle(page);
      }
    );
    await shot(
      'preview',
      async () => {
        await ring(page.locator('.preview-band'));
        await beat(4);
        await ring(null);
        await page.mouse.move(590, 500);
        await page.mouse.wheel(0, 400);
      },
      () => open('/admin/public-website')
    );
    await shot('publish', async () => {
      await tap(page, page.getByRole('switch', { name: 'Publish the website' }));
      const sure = page.getByRole('dialog');
      await page.waitForTimeout(600);
      if (!(await sure.isVisible())) await tap(page, page.getByRole('button', { name: 'Save changes' }));
      await sure.waitFor();
      await beat(1.5);
      await tap(page, sure.getByRole('button', { name: /^Publish/ }));
      await sure.waitFor({ state: 'hidden' });
    });
  }
);
