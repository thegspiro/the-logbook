import { centre, settle, tap } from '../../lib/recorder';
import { ADMINISTRATOR, HISTORIAN, historianGuide } from '../../lib/historian';

/**
 * The Historian's Guide, Episode 13 — "Share It With the Town".
 *
 * The historian's boxes and the administrator's switch for the department's
 * own website, then the widget for a website kept somewhere else. Recorded
 * over the "archive" stage. The website is shown as it ends up before the
 * switches are filmed, so they are turned off again behind the scenes.
 */
const PARTS = [
  'people',
  'honor_roll',
  'photos',
  'documents',
  'events',
  'apparatus',
  'stations',
  'articles',
  'timeline',
  'today',
];
const all = (on: boolean) => Object.fromEntries(PARTS.map((part) => [part, on]));
/** The website the department in the video already had. */
const TOWN = 'https://www.oakvillefd.example.org';

/** That website's front page, with whatever its editor pasted in. */
const town = (
  widget: string
) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Oakville Fire Department</title><style>
  *{box-sizing:border-box}body{margin:0;font:19px/1.55 Georgia,serif;color:#1f2937;background:#f7f5f0}header{background:#14365a;color:#fff;padding:26px 60px;display:flex;justify-content:space-between;align-items:center}
  header b{font-size:29px}nav{font:600 17px Inter,sans-serif;display:flex;gap:30px}main{display:grid;grid-template-columns:1fr 400px;gap:44px;padding:46px 60px}h1{font-size:41px;line-height:1.15;margin:0 0 16px}
  .bar{background:#fff;border:1px solid #d6d3cb;border-radius:8px;padding:11px 18px;margin:0 60px 0;position:relative;top:18px;font:16px Inter,sans-serif;color:#475569}aside{background:#fff;border:1px solid #d6d3cb;border-radius:10px;padding:14px}
  .n{border-top:1px solid #d6d3cb;padding:14px 0}</style></head><body><header><b>Oakville Fire Department</b><nav><span>Home</span><span>Safety</span><span>Join us</span><span>Contact</span></nav></header>
  <div class="bar">${TOWN}</div><main><section><h1>Neighbors helping neighbors since 1919</h1><p>Forty volunteers, two engines, and a coffee pot that is never empty. Come by on a Tuesday night and say hello.</p>
  <div class="n"><b>Pancake breakfast</b><br>First Sunday of the month at the station.</div><div class="n"><b>Smoke alarm checks</b><br>Free for anybody in town. Call and we will come over.</div></section><aside>${widget}</aside></main></body></html>`;

historianGuide('18-historian-13-share', 'share it with the town', '/history', async (on) => {
  const { page, shot, ring, beat, open, top, type, visit, inbox, record, behind, signInAs } = on;
  const main = page.getByRole('main');
  const website = main.getByRole('region', { name: 'Public website', exact: true });
  const makeLink = website.getByRole('button', { name: 'Make a widget link' });
  const code = website.getByRole('textbox', { name: /^Paste this into your website/ });

  // Everything the episode ends with, set up before it begins.
  await signInAs(ADMINISTRATOR);
  await open('/admin/public-portal');
  await page.getByRole('button', { name: 'Enable Portal' }).click();
  await page.getByRole('button', { name: 'Disable Portal' }).waitFor();
  await open('/settings?tab=forms');
  await page.getByRole('textbox', { name: 'Websites allowed to embed forms' }).fill(TOWN);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await settle(page);
  await behind((call) =>
    call('PUT', '/public-site/settings', {
      enabled: true,
      show_history: true,
      tagline: 'Neighbors helping neighbors since 1919',
    })
  );
  await signInAs(HISTORIAN);
  await behind((call) => call('PUT', '/history/public-settings', { ...all(true), widget_theme: 'light' }));
  await open('/history/settings');
  await makeLink.click();
  await code.waitFor();
  // The code names the department's own address; the filmed page loads the widget from here.
  const widget = (await code.inputValue()).replace(/src="https?:\/\/[^/"]+/, 'src="');
  await visit('/history');

  await shot(
    'hook',
    () => beat(1),
    async () => {
      await behind((call) => call('PUT', '/history/public-settings', all(false)));
      await signInAs(ADMINISTRATOR);
      await behind((call) => call('PUT', '/public-site/settings', { show_history: false }));
      await signInAs(HISTORIAN);
      await open('/history');
    }
  );
  const part = (name: string) => website.getByRole('checkbox', { name: new RegExp(`^${name}`) });
  await shot('yours', async () => {
    await beat(1);
    await tap(page, main.getByRole('link', { name: 'Titles, lists and clearance' }));
    await website.waitFor();
    await settle(page);
    await top(website);
    await beat(3);
    for (const name of ['People', 'Honor Roll', 'Events', 'Today in history']) {
      await tap(page, part(name));
      await settle(page);
    }
  });
  await shot(
    'public',
    async () => {
      await beat(3);
      await tap(page, part('Photos'));
      await settle(page);
      await ring(part('Photos').locator('xpath=ancestor::label'));
    },
    async () => {
      await signInAs(ADMINISTRATOR);
      await open('/admin/public-website');
      await top(page.getByRole('heading', { level: 1 }));
    }
  );
  await shot(
    'theirs',
    async () => {
      await beat(1);
      await tap(page, main.getByRole('button', { name: 'Edit the History page' }));
      const pages = main.locator('#public-site-form');
      await beat(1.5);
      await tap(page, pages.getByRole('switch', { name: 'Show the History pages' }));
      await ring(pages);
      await beat(1);
      await tap(page, page.getByRole('button', { name: 'Save changes' }));
      await settle(page);
    },
    () => visit('/history')
  );
  await shot(
    'who',
    () => beat(1),
    async () => {
      await page.route('**/demo-town', (route) => route.fulfill({ contentType: 'text/html', body: town(widget) }));
      await page.goto('/demo-town');
      await page.frameLocator('iframe').getByText('Mill Street lumber yard fire').waitFor();
      await page.waitForTimeout(400);
      await page.unroute('**/demo-town');
    }
  );
  await shot(
    'widget',
    async () => {
      await beat(3.5);
      await ring(page.locator('aside'));
    },
    async () => {
      await behind((call) => call('DELETE', '/history/public-settings/widget-link'));
      await open('/admin/public-portal');
      await top(page.getByRole('heading', { level: 1 }));
    }
  );
  await shot(
    'first',
    async () => {
      await beat(2.5);
      await ring(page.getByRole('button', { name: 'Disable Portal' }));
    },
    async () => {
      await signInAs(HISTORIAN);
      await open('/history/settings');
      await top(website.getByRole('heading', { name: /widget/ }), 120);
    }
  );
  await shot(
    'code',
    async () => {
      await beat(1);
      await tap(page, makeLink);
      await code.waitFor();
      await settle(page);
      await centre(page, code);
      await beat(1);
      await tap(page, website.getByRole('button', { name: 'Copy code' }));
      await website.getByRole('button', { name: 'Copied' }).waitFor();
    },
    () =>
      inbox('June Abernathy', {
        from: 'Ruth Amsel',
        subject: 'The photo from 1926',
        html: '<div style="font:19px/1.6 Georgia,serif;padding:26px 30px;color:#1f2937"><p>Hello,</p><p>I found your history page last night. The man on the back step of the engine is my uncle Walter. He never told us he was in the fire company!</p><p>We have a box of his things in the attic. Would you like to see it?</p><p>Ruth Amsel</p></div>',
      })
  );
  await shot(
    'mail',
    () => beat(1),
    async () => {
      await record('media', /^Engine 1 and its crew/);
      await main.getByRole('link', { name: 'Edit', exact: true }).click();
      await main.getByRole('textbox', { name: 'Description' }).waitFor();
      await settle(page);
    }
  );
  await shot('update', async () => {
    await beat(1.5);
    await type(
      main.getByRole('textbox', { name: 'Description' }),
      'Walter Amsel is on the back step, second from the left. Named by his niece Ruth.'
    );
  });
});
