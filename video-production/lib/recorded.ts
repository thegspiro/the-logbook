import { test, type Locator, type Page } from '@playwright/test';

import { DEV_SERVER, SCALE, decoyOrigin, holdStill, prepare, recordShots, settle, type Shot } from './recorder';
import { RECORDING, department, type Department } from './replay';

/**
 * What a guide filmed from recorded API answers (see replay.ts) starts from: a
 * landscape tablet, one member of an invented department signed in, and the
 * few movements such a guide is made of. A series wraps this with its own
 * member and emails, as inventory.ts does.
 */

const SCREEN = { width: 1180, height: 820 };

/** The phone a guide is filmed on when it says so. Name it under "screen" in shots.json too. */
export const PHONE = { width: 390, height: 760 };

/** One API call as the signed-in member; answers with the parsed body. */
export type Call = <T = unknown>(method: string, path: string, data?: unknown) => Promise<T>;

/** An email the application sent for the demo department, kept as it went out. */
export interface Email {
  from: string;
  subject: string;
  html: string;
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function inboxPage(whose: string, mail: Email[]): string {
  const rows = mail
    .map(
      (email, i) =>
        `<button data-n="${i}" class="${i === 0 ? 'on' : ''}"><b>${escapeHtml(email.from)}</b><span>${escapeHtml(email.subject)}</span></button>`
    )
    .join('');
  const frames = mail
    .map(
      (email, i) =>
        `<section data-n="${i}" ${i === 0 ? '' : 'hidden'}><h1>${escapeHtml(email.subject)}</h1>` +
        `<iframe sandbox srcdoc="${escapeHtml(email.html)}"></iframe></section>`
    )
    .join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Inbox</title><style>
    *{box-sizing:border-box}body{margin:0;height:100vh;display:grid;grid-template:64px 1fr/340px 1fr;font:16px Inter,system-ui,sans-serif;color:#0f172a;background:#e2e8f0}
    header{grid-column:1/3;display:flex;align-items:center;gap:14px;padding:0 24px;background:#1e293b;color:#fff;font-weight:600;font-size:19px}
    nav{background:#fff;border-right:1px solid #cbd5e1}nav button{display:block;width:100%;text-align:left;font:inherit;padding:16px 20px;border:0;border-bottom:1px solid #e2e8f0;background:#fff;cursor:pointer}
    nav button.on{background:#dbeafe;box-shadow:inset 4px 0 #1d4ed8}nav b,nav span{display:block}nav span{margin-top:5px;color:#334155}
    main{padding:20px 24px;min-width:0}section{height:100%;display:flex;flex-direction:column}section[hidden]{display:none}h1{font-size:22px;margin:0 0 14px}iframe{flex:1;width:100%;border:0;border-radius:10px;background:#fff}
    </style></head><body><header>Inbox<span style="font-weight:400;opacity:.8">${escapeHtml(whose)}</span></header><nav>${rows}</nav><main>${frames}</main>
    <script>document.querySelectorAll('nav button').forEach(function(b){b.onclick=function(){document.querySelectorAll('[data-n]').forEach(function(e){var on=e.dataset.n===b.dataset.n;if(e.tagName==='SECTION')e.hidden=!on;else e.className=on?'on':''})}})</script>
    </body></html>`;
}

export interface Recorded extends Department {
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
  inbox: (whose: string, ...mail: Email[]) => Promise<void>;
  /**
   * Do work through the API that the video skips over, such as adding the
   * questions nobody wants to watch being typed. Runs only when recording.
   * Off camera; load the page again to show it.
   */
  behind: (work: (call: Call) => Promise<unknown>) => Promise<void>;
  /**
   * Let the page's own stopwatches run on by `seconds` without the viewer
   * waiting for them. Off camera.
   */
  later: (seconds: number) => Promise<void>;
  /** Draw a ring around what is being named, until the next ring or `clear`. */
  ring: (target: Locator | null) => Promise<void>;
}

export function recordedGuide(
  id: string,
  title: string,
  /** Who is signed in. */
  username: string,
  /** The page the first shot opens on. */
  start: string,
  film: (on: Recorded) => Promise<void>,
  /** Puts the department in the state the episode opens on. Runs only when recording. */
  before?: (call: Call) => Promise<unknown>,
  screen: { width: number; height: number } = SCREEN
): void {
  test.use({
    viewport: screen,
    // A phone draws its scrollbars over the page and has a finger for a pointer.
    ...(screen.width < 600 ? { isMobile: true, hasTouch: true } : {}),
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
    const answers = await department(page, id, username);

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
    const inbox = async (whose: string, ...mail: Email[]) => {
      await page.route('**/demo-inbox', (route) => route.fulfill({ contentType: 'text/html', body: inboxPage(whose, mail) }));
      await page.goto('/demo-inbox');
      await page.waitForTimeout(500);
      await page.unroute('**/demo-inbox');
    };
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
    const ring = async (target: Locator | null) => {
      await page.evaluate(() => document.querySelectorAll('[data-video-ring]').forEach((r) => r.remove()));
      if (!target) return;
      // A long smooth scroll inside a dialog can still be going, and the ring
      // would be drawn where the target was, around whatever stops there.
      const at = () => target.evaluate((el) => el.getBoundingClientRect().y);
      for (let was = NaN, now = await at(), n = 0; was !== now && n < 30; n++) {
        await page.waitForTimeout(100);
        [was, now] = [now, await at()];
      }
      await target.evaluate((el) => {
        const b = el.getBoundingClientRect();
        const r = document.createElement('div');
        r.dataset.videoRing = '1';
        // In page coordinates, so it stays put on what it marks when the page scrolls.
        r.style.cssText =
          `position:absolute;left:${b.x + window.scrollX - 6}px;top:${b.y + window.scrollY - 6}px;width:${b.width + 12}px;` +
          `height:${b.height + 12}px;border:4px solid #f59e0b;border-radius:14px;z-index:2147483646;pointer-events:none;` +
          'box-shadow:0 0 0 3px rgba(255,255,255,.7);opacity:0;transition:opacity .25s';
        document.body.appendChild(r);
        requestAnimationFrame(() => (r.style.opacity = '1'));
        // What it marks can close, be redrawn or go behind a dialog, and the ring would be left around nothing.
        const watch = setInterval(() => {
          const dialog = [...document.querySelectorAll('[role="dialog"]')].at(-1);
          if (el.isConnected && r.isConnected && (!dialog || dialog.contains(el))) return;
          r.remove();
          clearInterval(watch);
        }, 50);
      });
      await page.waitForTimeout(300);
    };

    const call: Call = async <T,>(method: string, path: string, data?: unknown) => {
      const csrf = (await page.context().cookies()).find((c) => c.name === 'csrf_token')?.value ?? '';
      const answer = await page.request.fetch(`${DEV_SERVER}/api/v1${path}`, {
        method,
        headers: { 'X-CSRF-Token': csrf },
        ...(data === undefined ? {} : { data }),
      });
      if (!answer.ok()) throw new Error(`${method} ${path}: ${answer.status()} ${await answer.text()}`);
      return (answer.status() === 204 ? undefined : await answer.json()) as T;
    };
    if (before && RECORDING) await before(call);
    await open(start);
    await recordShots(page, id, (shot) =>
      film({
        ...answers,
        page,
        open,
        inbox,
        top,
        ring,
        behind: async (work) => {
          if (RECORDING) await work(call);
          answers.changed();
        },
        later: (seconds) => page.clock.runFor(seconds * 1000),
        beat: (seconds) => page.waitForTimeout(process.env.VIDEO_DRY_RUN === '1' ? 50 : seconds * 1000),
        type: async (target, text) => {
          await target.click();
          await target.fill('');
          await target.pressSequentially(text, { delay: process.env.VIDEO_DRY_RUN === '1' ? 0 : 35 });
        },
        // A ring belongs to the shot that drew it.
        shot: (shotId, act, then) =>
          shot(shotId, async () => {
            await ring(null);
            await act();
          }, then),
      })
    );
    answers.done();
  });
}
