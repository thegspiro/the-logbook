import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { CDPSession, Locator, Page } from '@playwright/test';

/**
 * Shared capture machinery for every short.
 *
 * A short's capture spec drives the real UI against the E2E suite's mocked API
 * and calls `recordShots`, which records the screen through CDP's screencast
 * and holds each shot for at least as long as its narration. The compositor
 * reads the frames and the shot start times this writes.
 */

/**
 * CSS viewport of the recorded phone screen, the default. A short that needs a
 * bigger screen sets its own viewport and names it under "screen" in its
 * shots.json, which the overlays read to size the frame around it.
 */
export const SCREEN = { width: 390, height: 640 };

/**
 * Device pixels per CSS pixel: the phone screen is 900px wide in the 9:16
 * frame. playwright.config.ts passes the same value to Chromium as
 * --force-device-scale-factor, without which the screencast delivers frames at
 * CSS size (390x640) and the result is a soft upscale.
 */
export const SCALE = 900 / 390;

/**
 * The zone every short renders in. Captures set it as the browser's zone, so a
 * time mocked as 6:00 PM here reads as 6:00 PM on screen.
 */
export const ZONE = 'America/Chicago';

/** The UTC instant of a wall-clock time in ZONE on the given calendar day. */
export function zoned(day: Date, hour: number, minute: number): Date {
  const wall = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hour, minute);
  // Read the zone's offset at that moment, then shift by it. Correct across
  // daylight saving, since the offset is taken for the day itself.
  const asZone = new Date(new Date(wall).toLocaleString('en-US', { timeZone: ZONE }));
  const asUtc = new Date(new Date(wall).toLocaleString('en-US', { timeZone: 'UTC' }));
  return new Date(wall + (asUtc.getTime() - asZone.getTime()));
}

/**
 * The instant every zoneDay() in this process counts from, read on first use.
 * A capture builds its fixture dates when the spec is imported and sets the
 * browser's clock later, inside its test; one reading makes both name the
 * same day even when a run crosses midnight in ZONE.
 */
let filmInstant: Date | null = null;

/** The calendar day `offset` days from today in ZONE, as a UTC-midnight Date. */
export function zoneDay(offset = 0): Date {
  filmInstant ??= new Date();
  const key = filmInstant.toLocaleDateString('en-CA', { timeZone: ZONE });
  const day = new Date(`${key}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + offset);
  return day;
}

/** YYYY-MM-DD of a Date built by zoneDay(). */
export const dayKey = (day: Date): string => day.toISOString().slice(0, 10);

/** Pause after each narrated line before the next shot starts, in seconds. */
const GAP = 0.45;

export const VIDEO_ROOT = join(__dirname, '..');

/** Where one short's generated files go; everything under build/ is gitignored. */
export function buildDir(shortId: string): string {
  return join(VIDEO_ROOT, 'build', shortId);
}

/** Seconds the pointer takes to reach a control, and rests there before tap() goes on. */
const POINTER_GLIDE = 0.5;
const POINTER_REST = 0.62;

/**
 * The pointer, since a headless browser draws none: a large arrow that glides
 * to the control inside a yellow highlight, rests there so the viewer can find
 * it, then clicks. On a phone-width screen the highlight comes alone, as a
 * phone has no arrow. Yellow with a dark edge shows on white, on the red
 * buttons and in dark mode, and the label under it stays readable.
 *
 * `__videoTap` resolves once the pointer has rested, and page.evaluate waits
 * for that, so a capture that calls it directly gets the pause too. It runs on
 * the Web Animations API because a capture that installs Playwright's clock
 * replaces the page's timers and requestAnimationFrame.
 */
const TAP_SCRIPT = `
  (() => {
    const GLIDE = ${POINTER_GLIDE * 1000};
    const REST = ${POINTER_REST * 1000};
    const ARROW = '<svg width="36" height="36" viewBox="0 0 24 24" style="position:absolute;left:-4px;top:-3px;' +
      'overflow:visible;filter:drop-shadow(0 2px 4px rgba(0,0,0,.5))"><path d="M3 2v17.5l4.6-4.3 2.9 6.6 3.3-1.4-2.9-6.5h6.3z" ' +
      'fill="#111827" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    let at = null;
    let pointer = null;
    let halo = null;
    const spot = (p) => 'translate(' + p.x + 'px,' + p.y + 'px)';
    const animate = (el, frames, duration) => el.animate(frames, { duration, easing: 'ease-in-out', fill: 'forwards' });
    window.__videoTap = async (x, y) => {
      const phone = innerWidth < 600;
      const to = { x, y };
      // A page load or setContent takes the drawn pointer with it.
      if (!pointer || !pointer.isConnected) {
        at = phone ? to : { x: innerWidth / 2, y: innerHeight / 2 };
        pointer = document.createElement('div');
        pointer.dataset.videoTap = '1';
        pointer.setAttribute('aria-hidden', 'true');
        pointer.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none';
        halo = document.createElement('div');
        halo.style.cssText = 'position:absolute;box-sizing:border-box;left:-29px;top:-29px;width:58px;height:58px;border-radius:50%;' +
          'background:rgba(250,204,21,.2);border:4px solid #facc15;opacity:0;' +
          'box-shadow:0 0 0 2px rgba(17,24,39,.8),inset 0 0 0 1px rgba(17,24,39,.55)';
        pointer.appendChild(halo);
        if (!phone) pointer.insertAdjacentHTML('beforeend', ARROW);
        document.body.appendChild(pointer);
      }
      // A finger lands where it taps; only an arrow travels there.
      if (phone) at = to;
      animate(halo, { opacity: [0, 1], transform: ['scale(1.7)', 'scale(1)'] }, GLIDE);
      const glide = animate(pointer, { transform: [spot(at), spot(to)] }, GLIDE);
      glide.effect.updateTiming({ endDelay: REST });
      at = to;
      await glide.finished;
    };
    window.__videoRelease = () => {
      if (halo) animate(halo, { opacity: [1, 1, 0], transform: ['scale(1)', 'scale(.7)', 'scale(1.5)'] }, 450);
    };
  })();
`;

interface TapWindow {
  __videoTap: (x: number, y: number) => Promise<void>;
  __videoRelease: () => void;
}

/** Install the pointer and the QR guard. Call before the first navigation. */
export async function prepare(page: Page): Promise<void> {
  await page.addInitScript(TAP_SCRIPT);
  // A real QR code is never painted, even for the frames before decoyQr()
  // swaps it: the app's codes encode live links a viewer could scan. Not every
  // screen wraps its code in .qr-container, so the second selector catches any
  // qrcode.react SVG by the crispEdges path that library draws its modules with,
  // and the third a code drawn on a canvas, which only its label gives away.
  await page.addInitScript(() => {
    const hide = () => {
      const style = document.createElement('style');
      style.textContent =
        '.qr-container svg:not([data-decoy-qr]), svg:has(> path[shape-rendering="crispEdges"]):not([data-decoy-qr]),' +
        ' canvas[aria-label^="QR code"]' +
        ' { visibility: hidden !important; }';
      document.head.appendChild(style);
    };
    if (document.head) hide();
    else document.addEventListener('DOMContentLoaded', hide);
  });
}

/** Wait for network, fonts and entry animations so nothing is caught mid-fade. */
export async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
}

/** Tap a control the way a viewer should see it: the pointer arrives, rests, then presses. */
export async function tap(page: Page, target: Locator): Promise<void> {
  await target.waitFor({ state: 'visible', timeout: 8000 });
  // Leave a field just typed in before measuring. Otherwise the press itself
  // blurs it, a blur-time validation message comes or goes, the page shifts,
  // and the release lands beside the control, so nothing is clicked (the
  // store settings' PayPal box and second Save in 13-store-01).
  const blurred = await target.evaluate((el) => {
    const active = document.activeElement as HTMLElement | null;
    if (!active || active === el || el.contains(active) || !active.matches('input, textarea, select')) return false;
    active.blur();
    return true;
  });
  if (blurred) await page.waitForTimeout(250);
  // The click goes to raw coordinates (so the pointer and the press land on
  // the same spot), which, unlike locator.click(), does not scroll anything.
  // So scroll first when the target sits under the sticky header or bottom
  // tab bar, or when something else would take the press: an item below the
  // fold of a nested scroll area such as the navigation drawer, or under an
  // overlay. A smooth scroll also reads better on video than a jump.
  const covered = () =>
    target.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return !hit || !(el === hit || el.contains(hit));
    });
  let box = await target.boundingBox();
  const viewHeight = page.viewportSize()?.height ?? SCREEN.height;
  const underBars = (at: { y: number; height: number }) => at.y < 80 || at.y + at.height > viewHeight - 90;
  // A dialog covers the header and the tab bar, so only a covered control needs
  // a scroll there.
  const inDialog = await target.evaluate((el) => el.closest('[role="dialog"]') !== null);
  if (box && ((!inDialog && underBars(box)) || (await covered()))) {
    await scrollToMiddle(target);
    await page.waitForTimeout(750);
    box = await target.boundingBox();
  }
  // Wait for the target to stop moving: a smooth scroll started by focusing a
  // field or by centre() can still be running, and a press at the position
  // measured mid-scroll lands beside the control (8E's Add Candidate,
  // 11-build-01's Add Phase, 11-build-02's Link Existing).
  box = await holdStill(target);
  // A smooth scroll can be cut short (one still running from centre(), or a
  // re-render landing mid-way), leaving the target stopped below the fold:
  // 12-elections-05's first ballot choice at y=865 on a 640px screen. Scroll
  // once more before calling it covered.
  if (box && ((!inDialog && underBars(box)) || (await covered()))) {
    await scrollToMiddle(target);
    await page.waitForTimeout(750);
    box = await holdStill(target);
  }
  if (!box) throw new Error('tap target has no bounding box');
  if (await covered()) {
    // Name what took the press, so a failure says what to fix.
    const hit = await target.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const h = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return `at y=${Math.round(r.y)} under ${h ? h.outerHTML.slice(0, 200) : 'nothing (off screen)'}`;
    });
    throw new Error(`tap target is covered by another element, ${hit}`);
  }
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.evaluate(([px, py]) => (window as unknown as TapWindow).__videoTap(px ?? 0, py ?? 0), [x, y]);
  await page.waitForTimeout(380);
  // The pointer's pause is long enough for the page to move under it, and a
  // press at the old spot then lands beside the control with nothing to say
  // so (12-elections-05's Deny, missed one run in four). Measure again and
  // press where the target is now.
  let now = await target.boundingBox();
  if (now && (Math.abs(now.x - box.x) >= 0.5 || Math.abs(now.y - box.y) >= 0.5)) now = await holdStill(target);
  const px = now ? now.x + now.width / 2 : x;
  const py = now ? now.y + now.height / 2 : y;
  await page.mouse.click(px, py);
  await page.evaluate(() => (window as unknown as TapWindow).__videoRelease());
}

/**
 * Choose an option in a native <select>. A click would open the browser's own
 * popup, which the screencast never shows and which swallows the next tap, so
 * this shows the pointer on the control and sets the value directly.
 */
export async function choose(page: Page, select: Locator, value: string | { label: string }): Promise<void> {
  await select.waitFor({ state: 'visible', timeout: 8000 });
  let box = await select.boundingBox();
  const viewHeight = page.viewportSize()?.height ?? SCREEN.height;
  if (box && (box.y < 80 || box.y + box.height > viewHeight - 90)) {
    await scrollToMiddle(select);
    await page.waitForTimeout(750);
    box = await select.boundingBox();
  }
  if (!box) throw new Error('select has no bounding box');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.evaluate(([px, py]) => (window as unknown as TapWindow).__videoTap(px ?? 0, py ?? 0), [x, y]);
  await page.waitForTimeout(380);
  await select.selectOption(value);
  await page.evaluate(() => (window as unknown as TapWindow).__videoRelease());
}

/**
 * Swap the QR code inside `container` for a decoy that looks like one and
 * decodes to nothing, so a viewer cannot scan a link off the video.
 *
 * The decoy keeps the three corner finder squares, so it reads as a QR code,
 * and fills the rest from a fixed pseudo-random sequence: the format and
 * error-correction bits are noise, which no reader can decode. The sequence is
 * seeded, so every render shows the same pattern.
 */
export async function decoyQr(container: Locator): Promise<void> {
  // 'attached', not 'visible': prepare() keeps the real code hidden until it is swapped.
  await container.locator('svg, canvas').first().waitFor({ state: 'attached', timeout: 8000 });
  await container.evaluate((root) => {
    const code = root.querySelector('svg, canvas');
    if (!code) throw new Error('no QR code to replace');
    // A canvas's width attribute is in device pixels, so its drawn size is read instead.
    const size = code instanceof HTMLCanvasElement ? code.offsetWidth : (code.getAttribute('width') ?? '300');
    const modules = 33;
    const margin = 4;
    const total = modules + margin * 2;
    let seed = 0x5eed1234;
    const next = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    const inFinder = (x: number, y: number) =>
      (x < 8 && y < 8) || (x >= modules - 8 && y < 8) || (x < 8 && y >= modules - 8);
    const cells: string[] = [];
    const cell = (x: number, y: number) => cells.push(`M${x + margin} ${y + margin}h1v1h-1z`);
    for (const [ox, oy] of [
      [0, 0],
      [modules - 7, 0],
      [0, modules - 7],
    ] as const) {
      for (let y = 0; y < 7; y += 1) {
        for (let x = 0; x < 7; x += 1) {
          const ring = x === 0 || y === 0 || x === 6 || y === 6;
          const core = x >= 2 && x <= 4 && y >= 2 && y <= 4;
          if (ring || core) cell(ox + x, oy + y);
        }
      }
    }
    for (let y = 0; y < modules; y += 1) {
      for (let x = 0; x < modules; x += 1) {
        if (!inFinder(x, y) && next() < 0.5) cell(x, y);
      }
    }
    code.outerHTML =
      `<svg width="${size}" height="${size}" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" data-decoy-qr="1">` +
      `<rect width="${total}" height="${total}" fill="#ffffff"/><path fill="#000000" d="${cells.join('')}"/></svg>`;
  });
}

/** Where the app appears to live on camera; `.invalid` can never resolve. */
export const SHOWN_ORIGIN = 'https://logbook.oakville-fire.invalid';

/**
 * Show the app as living at `shown` rather than at the dev server. Pages that
 * print their own address — a webhook callback, a feed link, an embed
 * snippet — build it from `window.location.origin`, which during a capture is
 * the dev server's. Every text node and form value carrying that origin is
 * rewritten as it appears. Call before the first navigation.
 */
export async function decoyOrigin(page: Page, shown = SHOWN_ORIGIN): Promise<void> {
  await page.addInitScript((to) => {
    const real = window.location.origin;
    const swap = (v: string) => v.split(real).join(to);
    for (const proto of [HTMLInputElement.prototype, HTMLTextAreaElement.prototype]) {
      const native = Object.getOwnPropertyDescriptor(proto, 'value');
      if (!native?.set || !native.get) continue;
      const { get, set } = native;
      Object.defineProperty(proto, 'value', {
        configurable: true,
        get() {
          return get.call(this);
        },
        set(v: unknown) {
          set.call(this, typeof v === 'string' ? swap(v) : v);
        },
      });
    }
    // React writes a read-only input's first value as its value attribute,
    // which never passes through the property setter above.
    const setAttribute = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (name: string, v: string) {
      setAttribute.call(this, name, name === 'value' && typeof v === 'string' ? swap(v) : v);
    };
    const scrub = () => {
      const body = document.body;
      if (!body) return;
      const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.nodeValue ?? '';
        if (text.includes(real)) node.nodeValue = swap(text);
      }
    };
    new MutationObserver(scrub).observe(document, { subtree: true, childList: true, characterData: true });
  }, shown);
}

/** The dev server the captures run against; playwright.config.ts reads it too. */
export const DEV_SERVER = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3000';

/**
 * The dev server's address, if any visible text or form value carries it.
 * Matched against the configured server rather than the page's own origin: a
 * capture that serves a page at a reserved example domain (8AF's room sign)
 * shows that domain on purpose.
 */
async function devOriginOnScreen(page: Page): Promise<string | null> {
  const { origin, host } = new URL(DEV_SERVER);
  return page.evaluate(
    (own) => {
      const texts = [document.body?.innerText ?? ''];
      for (const el of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')) {
        if (el.getClientRects().length > 0) texts.push(el.value);
      }
      for (const text of texts) {
        const hit = own.find((o) => text.includes(o));
        if (hit) return hit;
      }
      return null;
    },
    [origin, host]
  );
}

/**
 * The visible match lowest on screen. The layout renders some controls twice
 * (the phone's bottom tab bar and a hidden desktop copy), and the tab bar is
 * the one a viewer sees.
 */
export async function bottomMost(loc: Locator): Promise<Locator> {
  let best: Locator | undefined;
  let bestY = -1;
  for (const l of await loc.all()) {
    if (!(await l.isVisible())) continue;
    const b = await l.boundingBox();
    if (b && b.y > bestY) {
      bestY = b.y;
      best = l;
    }
  }
  if (!best) throw new Error('no visible match');
  return best;
}

/**
 * Start a smooth scroll that brings `target` to the middle of the screen, as a
 * viewer could: `scrollIntoView` alone also moves boxes that only clip their
 * overflow, and a dialog's panel then slid up inside its own frame with blank
 * space under its footer (8FC, 8GK).
 */
async function scrollToMiddle(target: Locator): Promise<void> {
  await target.evaluate((el) => {
    for (let box = el.parentElement; box && box !== document.body; box = box.parentElement) {
      const { overflowX, overflowY } = getComputedStyle(box);
      if (overflowX === 'hidden' && overflowY === 'hidden') box.style.overflow = 'clip';
    }
    // A viewer's scroll starts with a touch or a wheel turn. The training event
    // form keeps a focused field in view until it sees one, so without it a
    // scroll away from a list just chosen from snaps back.
    window.dispatchEvent(new WheelEvent('wheel'));
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
}

/** Smooth-scroll an element to the middle of the screen. */
export async function centre(page: Page, target: Locator): Promise<void> {
  await scrollToMiddle(target);
  await page.waitForTimeout(800);
  await holdStill(target);
}

/** Resolve after the page has drawn two more frames, or after two seconds. */
async function nextFrames(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        const stop = setTimeout(done, 2000);
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            clearTimeout(stop);
            done();
          })
        );
      })
  );
}

/**
 * Wait until `target` has not moved across four readings, each at least 80 ms
 * and two rendered frames after the last. A long smooth scroll can pause for a
 * frame or two mid-way, so two matching readings were not enough: 11-build-02's
 * press on Link Existing was measured in such a pause and landed on Save draft
 * once the scroll went on.
 *
 * The readings wait for frames, not only for the clock, because a smooth
 * scroll moves only when a frame is drawn. On a tall page of blurred cards at
 * this scale, on a loaded machine, Chromium drew about three frames a second:
 * four readings 80 ms apart then all fell between two frames, read a scroll
 * that had not started yet as finished, and the tap found its target still off
 * screen (07-secretary-08's officer chip and section tab).
 */
export async function holdStill(target: Locator): Promise<Awaited<ReturnType<Locator['boundingBox']>>> {
  let box = await target.boundingBox();
  for (let i = 0, still = 0; i < 50 && box && still < 4; i += 1) {
    await target.page().waitForTimeout(80);
    await nextFrames(target.page());
    const again = await target.boundingBox();
    still = again && Math.abs(again.x - box.x) < 0.5 && Math.abs(again.y - box.y) < 0.5 ? still + 1 : 0;
    box = again;
  }
  return box;
}

/**
 * `then`, when given, runs off camera once the shot has held for its
 * narration: the place for a reload or a sign-in as someone else, so the next
 * screen never appears under this shot's caption.
 */
export type Shot = (id: string, act: () => Promise<void>, then?: () => Promise<void>) => Promise<void>;

const screencastOptions = (view: { width: number; height: number }) => ({
  format: 'jpeg' as const,
  quality: 95,
  maxWidth: Math.round(view.width * SCALE),
  maxHeight: Math.round(view.height * SCALE),
  everyNthFrame: 1,
});

let screencast: { cdp: CDPSession; options: ReturnType<typeof screencastOptions>; paused: boolean } | null = null;

/**
 * Perform `act` with the recording paused, so the screen holds its last frame.
 * For a cut to another person's phone: signing in as someone else reloads the
 * app, and the reload's blank boot screen is not something the viewer should
 * see. The time still passes, so do it while a shot holds for its narration.
 */
export async function offCamera(act: () => Promise<void>): Promise<void> {
  await whilePaused(act);
}

/**
 * `offCamera`, with `resuming` called just before the recording restarts. The
 * first new frame can arrive before the restart is acknowledged, so anything
 * that decides how frames are timed has to be settled by then.
 */
async function whilePaused(act: () => Promise<void>, resuming?: () => void): Promise<void> {
  if (!screencast) throw new Error('offCamera is for use inside recordShots');
  if (screencast.paused) {
    await act();
    resuming?.();
    return;
  }
  const recording = screencast;
  const { cdp, options } = recording;
  await cdp.send('Page.stopScreencast');
  recording.paused = true;
  try {
    await act();
  } finally {
    recording.paused = false;
    resuming?.();
    await cdp.send('Page.startScreencast', options);
  }
}

/**
 * How long each shot's narration runs, by shot id. A dry run (VIDEO_DRY_RUN=1)
 * waits for none, so it takes the ids from shots.json and works before any
 * narration has been made.
 */
function shotDurations(shortId: string): Record<string, number> {
  if (process.env.VIDEO_DRY_RUN !== '1') {
    return JSON.parse(readFileSync(join(buildDir(shortId), 'audio', 'durations.json'), 'utf8')) as Record<
      string,
      number
    >;
  }
  const source = ['guides', 'shorts']
    .map((kind) => join(VIDEO_ROOT, kind, shortId, 'shots.json'))
    .find((path) => existsSync(path));
  if (!source) throw new Error(`no shots.json for "${shortId}"`);
  const { shots } = JSON.parse(readFileSync(source, 'utf8')) as { shots: { id: string }[] };
  return Object.fromEntries(shots.map(({ id }) => [id, 0]));
}

/**
 * Take every page.goto and page.reload off camera until the returned function
 * is called. A load paints a blank white page before the app draws, and on a
 * busy machine that filmed as a second or more of white in the video.
 */
function loadOffCamera(page: Page): () => void {
  const goto = page.goto.bind(page);
  const reload = page.reload.bind(page);
  const load = async <T>(act: () => Promise<T>): Promise<T> => {
    let result: { value: T } | null = null;
    await offCamera(async () => {
      result = { value: await act() };
      await settle(page);
    });
    if (!result) throw new Error('the page load did not run');
    return (result as { value: T }).value;
  };
  page.goto = (...args) => load(() => goto(...args));
  page.reload = (...args) => load(() => reload(...args));
  return () => {
    page.goto = goto;
    page.reload = reload;
  };
}

/**
 * Record the screen while `run` performs the shots. The page should already be
 * on its first screen, settled.
 *
 * Each `shot(id, act)` starts a shot, performs it, then holds until the shot's
 * narration (from audio/durations.json) plus a short gap has elapsed. Shot ids
 * must match shots.json.
 *
 * A shot fails if the screen shows the dev server's address, at the end of
 * its action or of its hold: an app-origin URL on camera must be a decoy (see
 * `decoyOrigin`). `allowOrigin` is for a video whose subject is that address.
 */
export async function recordShots(
  page: Page,
  shortId: string,
  run: (shot: Shot) => Promise<void>,
  { allowOrigin = false }: { allowOrigin?: boolean } = {}
): Promise<void> {
  const out = buildDir(shortId);
  const framesDir = join(out, 'frames');
  const stillsDir = join(out, 'stills');
  // Stills are taken into a fresh directory and replace the previous set only
  // once the capture finishes. A still is named by its shot's position, so
  // writing over the old set would leave a moved shot's old still beside its
  // new one; and a capture that stops part-way must not cost the stills of the
  // render that is still current, which the thumbnail is drawn from.
  const nextStillsDir = join(out, 'stills.next');
  rmSync(framesDir, { recursive: true, force: true });
  mkdirSync(framesDir, { recursive: true });
  rmSync(nextStillsDir, { recursive: true, force: true });
  mkdirSync(nextStillsDir, { recursive: true });
  const durations = shotDurations(shortId);

  // Frames arrive only when the screen changes; each carries its own
  // timestamp, which the compositor turns into frame durations.
  const view = page.viewportSize() ?? SCREEN;
  const cdp = await page.context().newCDPSession(page);
  const frames: { file: string; t: number }[] = [];
  // Seconds spent off camera between shots. Taken out of every time written,
  // so loading the next shot's page is a cut and not a silent, frozen screen.
  let skipped = 0;
  cdp.on('Page.screencastFrame', (f) => {
    const file = `frames/${String(frames.length).padStart(5, '0')}.jpg`;
    writeFileSync(join(out, file), Buffer.from(f.data, 'base64'));
    // Never earlier than the frame before: one taken just ahead of a cut can arrive after it.
    const t = (f.metadata.timestamp ?? Date.now() / 1000) - skipped;
    frames.push({ file, t: Math.max(t, frames.at(-1)?.t ?? t) });
    // A frame can arrive as a failed capture tears the page down; acknowledging
    // it then rejects, and that rejection would bury the real failure.
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => undefined);
  });
  const options = screencastOptions(view);
  await cdp.send('Page.startScreencast', options);
  screencast = { cdp, options, paused: false };
  const restoreLoads = loadOffCamera(page);
  await page.waitForTimeout(300);

  const marks: Record<string, number> = {};
  let index = 0;
  const shot: Shot = async (id, act, then) => {
    if (!(id in durations)) throw new Error(`shot "${id}" has no narration; check shots.json`);
    // `marks.end` records when the capture stopped; a shot of that name would
    // be overwritten by it and its narration placed after the last shot.
    if (id === 'end') throw new Error('a shot cannot be named "end"; that mark is the end of the capture');
    const t0 = Date.now();
    marks[id] = t0 / 1000 - skipped;
    const refuseOrigin = async (when: string) => {
      if (allowOrigin) return;
      const shown = await devOriginOnScreen(page);
      if (shown) throw new Error(`shot "${id}" shows the dev server's address ${shown} ${when}; use decoyOrigin`);
    };
    await act();
    await refuseOrigin('after its action');
    index += 1;
    // A still per shot, for reviewing a capture without playing the video.
    // Taken off camera: while Chromium renders the still at CSS scale, the
    // screencast sends frames at that size too, and the compositor drew each
    // one as the page shrunk into a corner on black.
    await offCamera(async () => {
      await page.screenshot({ path: join(nextStillsDir, `${index}-${id}.png`), scale: 'css' });
    });
    const hold = (durations[id] ?? 0) + GAP - (Date.now() - t0) / 1000;
    if (hold > 0) await page.waitForTimeout(hold * 1000);
    await refuseOrigin('by the end of its hold');
    if (then) {
      const from = Date.now();
      await whilePaused(then, () => {
        skipped += (Date.now() - from) / 1000;
      });
    }
  };

  try {
    await run(shot);
  } catch (err) {
    // With no earlier set to protect, the partial stills are still worth keeping.
    if (existsSync(stillsDir)) rmSync(nextStillsDir, { recursive: true, force: true });
    else renameSync(nextStillsDir, stillsDir);
    throw err;
  } finally {
    restoreLoads();
    screencast = null;
  }
  rmSync(stillsDir, { recursive: true, force: true });
  renameSync(nextStillsDir, stillsDir);
  marks.end = Date.now() / 1000 - skipped;
  await cdp.send('Page.stopScreencast');
  writeFileSync(join(out, 'frames.json'), JSON.stringify({ screen: view, frames, marks }, null, 2));
}
