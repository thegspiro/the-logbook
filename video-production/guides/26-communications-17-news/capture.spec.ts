import { centre, choose, offCamera, settle, tap } from '../../lib/recorder';
import { CHIEF, WEBSITE, communicationsGuide } from '../../lib/communications';

/**
 * The Communications Guide, Episode 17 — "Post News to Your Website".
 *
 * A news post written for the town, given a day to appear, previewed, and read on the website,
 * then edited and taken down.
 */

communicationsGuide(
  '26-communications-17-news',
  'post news to your website',
  CHIEF,
  '/communications/messages',
  async ({ page, shot, open, top, ring, beat, type }) => {
    const dialog = page.getByRole('dialog');
    const news = page.getByRole('switch', { name: 'Show the News page' });

    await shot(
      'hook',
      () => beat(1),
      async () => {
        await open('/admin/public-website');
        await top(page.getByRole('heading', { name: 'News page', exact: true }));
      }
    );
    await shot('manage', async () => {
      await ring(news);
      await beat(4);
      await tap(page, page.getByRole('link', { name: 'Write and manage posts' }));
      await page.getByRole('heading', { name: 'Website News' }).waitFor();
      await settle(page);
    });
    await shot('write', async () => {
      await tap(page, page.getByRole('button', { name: 'New post' }));
      await dialog.waitFor();
      await type(dialog.getByLabel(/^Title/), 'Free smoke alarm checks on January 9');
      await beat(1);
      await type(
        dialog.getByLabel(/^Text/),
        'We will come to your home, test your alarms and leave new batteries.\n\nCall the station to pick a time. It is free.'
      );
    });
    await shot('later', async () => {
      const status = dialog.getByLabel('Status');
      await ring(status);
      await beat(4);
      await choose(page, status, 'published');
      const when = dialog.getByLabel(/^Appears on the website/);
      await when.waitFor();
      await ring(null);
      await centre(page, when);
      await beat(1.5);
      await when.fill(
        await page.evaluate(() => {
          const day = new Date(Date.now() + 7 * 86_400_000);
          return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}T09:00`;
        })
      );
      await ring(when);
      await beat(1);
      await tap(page, dialog.getByRole('button', { name: 'Save', exact: true }));
      await dialog.waitFor({ state: 'hidden' });
    });
    const { posts } = await page.evaluate(async () => {
      const answer = await fetch('/api/v1/public-site/posts');
      return (await answer.json()) as { posts: { id: string; title: string }[] };
    });
    const post = posts.find((one) => one.title.startsWith('Free smoke alarm'));
    await shot(
      'preview',
      async () => {
        await ring(page.getByRole('button', { name: /^Preview.*Free smoke alarm/ }));
        await beat(1.2);
        await offCamera(async () => {
          await page.goto(`/api/v1/public-site/post-preview/${post?.id ?? ''}`);
          await settle(page);
        });
      },
      async () => {
        await open('/admin/public-website/news');
        await page
          .getByRole('button', { name: /^Publish now/ })
          .first()
          .click();
        await page.waitForTimeout(800);
        await page.goto(`${WEBSITE}news`);
        await settle(page);
      }
    );
    await shot(
      'site',
      async () => {
        await beat(3);
        await offCamera(async () => {
          await page.goto(WEBSITE);
          await settle(page);
          await page
            .getByText('Free smoke alarm checks on January 9')
            .first()
            .evaluate((el) => el.scrollIntoView({ block: 'center' }));
        });
        await ring(page.getByText('Free smoke alarm checks on January 9').first());
      },
      () => open('/admin/public-website/news')
    );
    await shot(
      'fix',
      async () => {
        await ring(page.getByRole('button', { name: 'Edit' }).first());
        await beat(1.5);
        await ring(page.getByText(/^Address: /).first());
        await beat(6);
        await ring(page.getByRole('button', { name: 'Take back to draft' }).first());
      },
      () => open('/communications/messages')
    );
    await shot('both', async () => {
      await beat(5);
      await ring(page.getByRole('button', { name: 'New message' }));
    });
  },
  (call) => call('PUT', '/public-site/settings', { enabled: true, show_news: true })
);
