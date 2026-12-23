import { request, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';

import { DEV_SERVER, SCALE, decoyOrigin, holdStill, prepare, recordShots, settle, type Shot } from './recorder';
import { RECORDING, department, type Department } from './replay';

/**
 * A guide filmed from recorded API answers (see replay.ts): a landscape
 * tablet, one member signed in, and the camera moves such guides share. Each
 * series wraps this with its own department, its member and its emails.
 */

const SCREEN = { width: 1180, height: 820 };

/** One API call as the signed-in member; answers with the parsed body. */
export type Call = <T = unknown>(method: string, path: string, data?: unknown) => Promise<T>;

/** One email the demo department's application sent. */
export interface Mail {
  from: string;
  subject: string;
  html: string;
  /** The name of a file sent with it. */
  attachment?: string;
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function inboxPage(whose: string, mails: Mail[]): string {
  const rows = mails
    .map(
      (mail, i) =>
        `<button data-n="${i}" class="${i === 0 ? 'on' : ''}"><b>${escapeHtml(mail.from)}</b><span>${escapeHtml(mail.subject)}</span></button>`
    )
    .join('');
  const frames = mails
    .map(
      (mail, i) =>
        `<section data-n="${i}" ${i === 0 ? '' : 'hidden'}><h1>${escapeHtml(mail.subject)}</h1>` +
        (mail.attachment ? `<p class="file">\u{1F4CE} ${escapeHtml(mail.attachment)}</p>` : '') +
        `<iframe sandbox srcdoc="${escapeHtml(mail.html)}"></iframe></section>`
    )
    .join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Inbox</title><style>
    *{box-sizing:border-box}body{margin:0;height:100vh;display:grid;grid-template:64px 1fr/340px 1fr;font:16px Inter,system-ui,sans-serif;color:#0f172a;background:#e2e8f0}
    header{grid-column:1/3;display:flex;align-items:center;gap:14px;padding:0 24px;background:#1e293b;color:#fff;font-weight:600;font-size:19px}
    nav{background:#fff;border-right:1px solid #cbd5e1}nav button{display:block;width:100%;text-align:left;font:inherit;padding:16px 20px;border:0;border-bottom:1px solid #e2e8f0;background:#fff;cursor:pointer}
    nav button.on{background:#dbeafe;box-shadow:inset 4px 0 #1d4ed8}nav b,nav span{display:block}nav span{margin-top:5px;color:#334155}
    main{padding:20px 24px;min-width:0}section{height:100%;display:flex;flex-direction:column}section[hidden]{display:none}h1{font-size:22px;margin:0 0 14px}p.file{align-self:flex-start;margin:0 0 14px;padding:8px 14px;border:1px solid #94a3b8;border-radius:8px;background:#fff}iframe{flex:1;width:100%;border:0;border-radius:10px;background:#fff}
    </style></head><body><header>Inbox<span style="font-weight:400;opacity:.8">${escapeHtml(whose)}</span></header><nav>${rows}</nav><main>${frames}</main>
    <script>document.querySelectorAll('nav button').forEach(function(b){b.onclick=function(){document.querySelectorAll('[data-n]').forEach(function(e){var on=e.dataset.n===b.dataset.n;if(e.tagName==='SECTION')e.hidden=!on;else e.className=on?'on':''})}})</script>
    </body></html>`;
}

export interface OnCamera<Key extends string> extends Department {
  page: Page;
  shot: Shot;
  /** Load a page and leave it settled, with the side menu folded. Off camera. */
  open: (path: string) => Promise<void>;
  /** Scroll so `target` sits `gap` pixels below the top of the screen. */
  top: (target: Locator, gap?: number) => Promise<void>;
  /** Type at a speed a viewer can follow. */
  type: (target: Locator, text: string) => Promise<void>;
  /** Hold for `seconds`, so the next action lands on its words. */
  beat: (seconds: number) => Promise<void>;
  /**
   * Show somebody's inbox holding these emails, newest first, with the first
   * one open. The emails are the ones the application sent for the demo
   * department; the inbox around them is a plain stand-in. Off camera.
   */
  inbox: (whose: string, ...keys: Key[]) => Promise<void>;
  /** Show a drawn page that is not the application, such as a phone. Off camera. */
  scene: (html: string) => Promise<void>;
  /**
   * Something somebody else does between two shots, done through the API while
   * recording. A replay skips it: the answers already hold what it changed.
   */
  meanwhile: (username: string, act: (call: Call) => Promise<unknown>) => Promise<void>;
  /** Draw one ring around everything being named, until the next ring; with nothing named, take it away. */
  ring: (...targets: Locator[]) => Promise<void>;
}

/** One flat, land-coloured map tile. */
const PLAIN_TILE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGP49P4ZVsQwtCQAdtOxwQkDBIUAAAAASUVORK5CYII=',
  'base64'
);

export interface RecordedGuide<Key extends string> {
  id: string;
  title: string;
  /** Who is signed in when it opens. */
  who: string;
  start: string | { inbox: [string, ...Key[]] };
  mail: Record<Key, Mail>;
  film: (on: OnCamera<Key>) => Promise<void>;
  /** Puts the department in the state the episode opens on. Runs only when recording. */
  before?: ((call: Call) => Promise<unknown>) | undefined;
}

export function recordedGuide<Key extends string>({
  id,
  title,
  who,
  start,
  mail,
  film,
  before,
}: RecordedGuide<Key>): void {
  test.use({
    viewport: SCREEN,
    deviceScaleFactor: SCALE,
    timezoneId: 'America/New_York',
    locale: 'en-US',
    colorScheme: 'light',
    serviceWorkers: 'block',
  });
  test(title, async ({ page }) => {
    test.setTimeout(900_000);
    await prepare(page);
    await decoyOrigin(page);
    // The street map behind the ZIP codes comes from OpenStreetMap, which a
    // render must not depend on; a plain sheet stands in for its tiles.
    await page.route('https://tile.openstreetmap.org/**', (route) =>
      route.fulfill({ contentType: 'image/png', body: PLAIN_TILE })
    );
    const answers = await department(page, id, who);

    const open = async (path: string) => {
      await page.goto(path);
      await settle(page);
      const fold = page.getByRole('button', { name: 'Collapse navigation' });
      if (await fold.isVisible()) {
        await fold.click();
        await page.mouse.move(0, 0);
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        await page.waitForTimeout(500);
      }
    };
    const scene = async (html: string) => {
      await page.route('**/demo-scene', (route) => route.fulfill({ contentType: 'text/html', body: html }));
      await page.goto('/demo-scene');
      await page.waitForTimeout(500);
      await page.unroute('**/demo-scene');
    };
    const inbox = (whose: string, ...keys: Key[]) =>
      scene(
        inboxPage(
          whose,
          keys.map((key) => mail[key])
        )
      );
    const top = async (target: Locator, gap = 90) => {
      await target.evaluate((el, px) => {
        window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - px, behavior: 'smooth' });
      }, gap);
      // A long page can take seconds to get there, and a shot must not end mid-scroll.
      // Holding still is not enough on a busy page, which may not have begun to move.
      await page
        .waitForFunction(
          ([el, px]) => {
            const end = document.documentElement.scrollHeight - window.innerHeight;
            const off = Math.abs((el as Element).getBoundingClientRect().top - (px as number));
            return off < 3 || window.scrollY >= end - 2 || window.scrollY <= 0;
          },
          [await target.elementHandle(), gap] as const,
          { timeout: 4000 }
        )
        .catch(() => target.evaluate((el, px) => window.scrollBy(0, el.getBoundingClientRect().top - px), gap));
      await holdStill(target);
    };
    const ring = async (...targets: Locator[]) => {
      await page.evaluate(() => document.querySelectorAll('[data-video-ring]').forEach((r) => r.remove()));
      if (targets.length === 0) return;
      const boxes = await Promise.all(
        targets.map(async (target) => {
          const found = await target.boundingBox();
          if (!found) throw new Error('nothing to draw a ring around');
          return found;
        })
      );
      const x = Math.min(...boxes.map((b) => b.x));
      const y = Math.min(...boxes.map((b) => b.y));
      const box = {
        x,
        y,
        width: Math.max(...boxes.map((b) => b.x + b.width)) - x,
        height: Math.max(...boxes.map((b) => b.y + b.height)) - y,
      };
      await page.evaluate((b) => {
        const r = document.createElement('div');
        r.dataset.videoRing = '1';
        // In page coordinates, so it stays put on what it marks when the page scrolls.
        r.style.cssText =
          `position:absolute;left:${b.x + window.scrollX - 6}px;top:${b.y + window.scrollY - 6}px;width:${b.width + 12}px;` +
          `height:${b.height + 12}px;border:4px solid #f59e0b;border-radius:14px;z-index:2147483646;pointer-events:none;` +
          'box-shadow:0 0 0 3px rgba(255,255,255,.7);opacity:0;transition:opacity .25s';
        document.body.appendChild(r);
        requestAnimationFrame(() => (r.style.opacity = '1'));
      }, box);
      await page.waitForTimeout(300);
    };

    /** The API as whoever `context` is signed in as. */
    const callAs =
      (context: APIRequestContext): Call =>
      async <T,>(method: string, path: string, data?: unknown) => {
        const { cookies } = await context.storageState();
        const csrf = cookies.find((c) => c.name === 'csrf_token')?.value ?? '';
        const answer = await context.fetch(`${DEV_SERVER}/api/v1${path}`, {
          method,
          headers: { 'X-CSRF-Token': csrf },
          ...(data === undefined ? {} : { data }),
        });
        if (!answer.ok()) throw new Error(`${method} ${path}: ${answer.status()} ${await answer.text()}`);
        // A deletion answers with no body.
        const body = await answer.text();
        return (body ? JSON.parse(body) : undefined) as T;
      };
    const meanwhile = async (username: string, act: (call: Call) => Promise<unknown>) => {
      if (!RECORDING) return;
      const context = await request.newContext();
      try {
        const call = callAs(context);
        await call('POST', '/auth/login', { username, password: process.env.SCREENSHOT_ADMIN_PASSWORD ?? '' });
        await act(call);
      } finally {
        await context.dispose();
      }
    };

    if (before && RECORDING) await before(callAs(page.request));
    if (typeof start === 'string') await open(start);
    else await inbox(...start.inbox);
    await recordShots(page, id, (shot) =>
      film({
        ...answers,
        page,
        open,
        inbox,
        scene,
        meanwhile,
        top,
        ring,
        beat: (seconds) => page.waitForTimeout(process.env.VIDEO_DRY_RUN === '1' ? 50 : seconds * 1000),
        type: async (target, text) => {
          await target.click();
          await target.fill('');
          await target.pressSequentially(text, { delay: process.env.VIDEO_DRY_RUN === '1' ? 0 : 35 });
        },
        // A ring belongs to the shot that drew it.
        shot: (shotId, act, then) =>
          shot(shotId, async () => {
            await ring();
            await act();
          }, then),
      })
    );
    answers.done();
  });
}
