import type { FrameLocator, Locator, Page } from '@playwright/test';

import { holdStill } from './recorder';

/**
 * A phone beside a picture of what it is being held to, for guides about
 * scanning and tapping. The phone's screen is the real application, in a frame
 * at phone width; the picture on the left is drawn, because the half of the
 * action that happens at the shelf is not on any screen.
 *
 * The browser that films has no camera and no NFC reader, so both are stood in
 * for: the camera shows the drawn label, and a touch hands the page the tag's
 * serial number the way Chrome on Android does. Everything the application does
 * with what it read is its own.
 */

const STAGE = '/phone-stage';
/** The phone's own screen, drawn larger so its text reads in a video. */
const VIEW = { width: 360, height: 640, zoom: 1.16 };

export interface Label {
  name: string;
  code: string;
}

/** What the drawn page can be told to do; see `window.__stage` in `stageHtml`. */
type StageCall = 'scene' | 'home' | 'touch' | 'away' | 'signal';
interface PhoneWindow {
  __label: Label | null;
  __tag: (serial: string) => boolean;
}

/** Runs in every frame before the application does. */
function standIns(): void {
  const w = window as unknown as PhoneWindow & Record<string, unknown>;
  w.__label = null;
  // A phone draws no scrollbar; the browser that films does.
  if (window !== window.top)
    document.addEventListener('DOMContentLoaded', () =>
      document.head.insertAdjacentHTML('beforeend', '<style>::-webkit-scrollbar{display:none}</style>')
    );

  const readers = new Set<{ onreading: ((event: unknown) => void) | null }>();
  w.NDEFReader = class {
    onreading: ((event: unknown) => void) | null = null;
    onreadingerror = null;
    scan(options?: { signal?: AbortSignal }) {
      readers.add(this);
      options?.signal?.addEventListener('abort', () => readers.delete(this));
      return Promise.resolve();
    }
  };
  w.__tag = (serial: string) => {
    readers.forEach((r) => r.onreading?.({ serialNumber: serial, message: { records: [] } }));
    return readers.size > 0;
  };

  // The camera's picture: the label being held up, a little unsteady. Its code
  // is a decoy that decodes to nothing, so nobody can scan it off the video;
  // the detector below is the phone's own, and says what the label carries.
  const draw = (g: CanvasRenderingContext2D, at: number) => {
    const { width: W, height: H } = g.canvas;
    const label = w.__label;
    g.setTransform(1, 0, 0, 1, 0, 0);
    const wall = g.createLinearGradient(0, 0, 0, H);
    wall.addColorStop(0, '#6b7280');
    wall.addColorStop(1, '#374151');
    g.fillStyle = wall;
    g.fillRect(0, 0, W, H);
    g.fillStyle = '#9ca3af';
    g.fillRect(0, H * 0.86, W, 18);
    if (!label) return;
    g.translate(W / 2 + Math.sin(at / 430) * 4, H / 2 + Math.cos(at / 510) * 3);
    g.rotate(Math.sin(at / 900) * 0.012);
    g.fillStyle = '#fff';
    g.shadowColor = 'rgba(0,0,0,.45)';
    g.shadowBlur = 18;
    g.fillRect(-250, -120, 500, 240);
    g.shadowBlur = 0;
    let seed = 0x5eed1234;
    const noise = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 0x100000000;
    const cell = 200 / 25;
    g.fillStyle = '#000';
    for (let y = 0; y < 25; y += 1)
      for (let x = 0; x < 25; x += 1) {
        const fx = x > 17 ? x - 18 : x;
        const fy = y > 17 ? y - 18 : y;
        const corner = (x < 8 || x > 16) && (y < 8 || y > 16) && !(x > 16 && y > 16);
        const random = noise() < 0.5;
        const ring = fx >= 0 && fy >= 0 && fx < 7 && fy < 7 && (fx % 6 === 0 || fy % 6 === 0);
        const core = fx > 1 && fx < 5 && fy > 1 && fy < 5;
        if (corner ? ring || core : random) g.fillRect(-230 + x * cell, -100 + y * cell, cell + 0.5, cell + 0.5);
      }
    g.fillStyle = '#111827';
    g.font = '700 32px Inter, system-ui, sans-serif';
    const words = label.name.split(' ');
    const half = Math.ceil(words.length / 2);
    g.fillText(words.slice(0, half).join(' '), -8, -30, 245);
    g.fillText(words.slice(half).join(' '), -8, 10, 245);
    g.font = '500 24px ui-monospace, monospace';
    g.fillText(label.code, -8, 60, 245);
  };
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      enumerateDevices: () =>
        Promise.resolve([{ kind: 'videoinput', deviceId: 'rear', groupId: 'rear', label: 'Back camera' }]),
      getSupportedConstraints: () => ({ facingMode: true }),
      getUserMedia: () => {
        const canvas = document.createElement('canvas');
        canvas.width = 640;
        canvas.height = 480;
        const g = canvas.getContext('2d');
        const paint = (at: number) => {
          if (g) draw(g, at);
          requestAnimationFrame(paint);
        };
        paint(0);
        return Promise.resolve(canvas.captureStream(20));
      },
    },
  });
  w.BarcodeDetector = class {
    static getSupportedFormats = () => Promise.resolve(['qr_code', 'code_128']);
    detect = () =>
      Promise.resolve(w.__label ? [{ rawValue: w.__label.code, format: 'qr_code', boundingBox: { width: 1, height: 1 } }] : []);
  };
}

const stageHtml = (start: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Phone</title><style>
  *{box-sizing:border-box}body{margin:0;width:1180px;height:820px;overflow:hidden;position:relative;font:18px Inter,system-ui,sans-serif;color:#0f172a;background:linear-gradient(160deg,#f1f5f9,#cbd5e1)}
  #scene{position:absolute;left:0;top:0;width:720px;height:820px}#scene>div{position:absolute;left:0;right:0;top:36px;transition:opacity .35s}
  #body{position:absolute;left:728px;top:11px;width:${VIEW.width * VIEW.zoom + 24}px;height:798px;border-radius:46px;background:#0b1220;box-shadow:0 18px 50px rgba(15,23,42,.45)}
  #glass{position:absolute;left:12px;top:12px;width:${VIEW.width * VIEW.zoom}px;height:774px;border-radius:36px;overflow:hidden;background:#fff}
  #bar{height:32px;padding:0 26px;display:flex;align-items:center;justify-content:space-between;font-size:15px;font-weight:700;background:#fff}
  #bar span{display:flex;gap:3px;align-items:flex-end}#bar i{width:5px;background:#0f172a;border-radius:1px}#bar.off i{background:#cbd5e1}#bar.off span::after{content:'No signal';color:#b91c1c;margin-left:6px;line-height:1}
  iframe{display:block;border:0;width:${VIEW.width}px;height:${VIEW.height}px;transform:scale(${VIEW.zoom});transform-origin:0 0;background:#fff}
  #home{position:absolute;inset:0;background:linear-gradient(170deg,#1e3a8a,#7f1d1d);color:#fff;text-align:center;padding-top:110px;transition:opacity .3s}
  #home b{display:block;font-size:76px;font-weight:300;letter-spacing:-.02em}#home p{margin:90px 22px 0;background:rgba(255,255,255,.94);color:#0f172a;border-radius:20px;padding:18px;text-align:left;font-weight:600;transition:opacity .25s}
  #home small{display:block;font-weight:400;color:#475569;margin-top:3px}
  #tip{position:absolute;width:92px;height:166px;border-radius:20px;background:#0b1220;border:5px solid #0b1220;box-shadow:0 12px 26px rgba(15,23,42,.45);left:560px;top:560px;opacity:0;transition:left .38s ease-in-out,top .38s ease-in-out,opacity .25s}
  #tip i{position:absolute;inset:0;border-radius:14px;background:linear-gradient(170deg,#fff,#dbeafe)}
  .wave{position:absolute;width:60px;height:60px;margin:-30px;border-radius:50%;border:5px solid #b91c1c;animation:w .7s ease-out forwards}@keyframes w{to{transform:scale(3);opacity:0}}
  .h{position:absolute;left:48px;top:44px;width:640px;font-size:34px;font-weight:800;letter-spacing:-.02em}
  .board{position:absolute;left:48px;width:624px;height:16px;border-radius:4px;background:#64748b;box-shadow:0 6px 10px rgba(15,23,42,.2)}
  .thing{position:absolute;border-radius:14px;background:#fff;border:2px solid #94a3b8;box-shadow:0 6px 14px rgba(15,23,42,.14);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;font-weight:700;font-size:17px;text-align:center;padding:10px;transition:border-color .2s,background .2s}
  .thing.on{border-color:#166534;background:#dcfce7}.nfc{width:52px;height:52px;border-radius:50%;background:#1d4ed8;color:#fff;display:grid;place-items:center;font-size:15px;font-weight:800;box-shadow:0 0 0 4px #dbeafe}
  .label{display:flex;align-items:center;gap:8px;background:#fff;border:2px solid #0f172a;border-radius:6px;padding:6px 9px;font-size:15px;font-weight:700;text-align:left}.label small{display:block;font:13px ui-monospace,monospace;font-weight:400}
  .hot{box-shadow:0 0 0 6px #f59e0b!important}
</style></head><body><div id="scene"></div>
  <div id="body"><div id="glass"><div id="bar">9:41<span><i style="height:6px"></i><i style="height:9px"></i><i style="height:12px"></i><i style="height:15px"></i></span></div><iframe id="phone" title="Phone" src="${start}"></iframe><div id="home" style="opacity:0;pointer-events:none"><b>9:41</b>Tuesday<p style="opacity:0"></p></div></div></div>
  <div id="tip"><i></i></div>
<script>
  const at=(id)=>document.getElementById(id);
  window.__stage={
    scene(html){const old=at('scene').firstElementChild;const d=document.createElement('div');d.innerHTML=html;d.style.opacity=old?0:1;at('scene').append(d);
      if(old){requestAnimationFrame(()=>requestAnimationFrame(()=>{d.style.opacity=1;old.style.opacity=0}));setTimeout(()=>old.remove(),400)}},
    home(on,notice){at('home').style.opacity=on?1:0;const p=at('home').querySelector('p');p.style.opacity=notice?1:0;if(notice)p.innerHTML=notice},
    touch(selector){const b=document.querySelector(selector).getBoundingClientRect();const x=b.x+b.width/2,y=b.y+b.height/2,t=at('tip');
      t.style.opacity=1;t.style.left=(x-30)+'px';t.style.top=(y-14)+'px';
      setTimeout(()=>{const v=document.createElement('div');v.className='wave';v.style.left=x+'px';v.style.top=y+'px';document.body.append(v);setTimeout(()=>v.remove(),750)},430)},
    away(){at('tip').style.opacity=0},
    signal(on){at('bar').classList.toggle('off',!on)},
  };
</script></body></html>`;

export interface Phone {
  /** The application on the phone. */
  app: FrameLocator;
  /** Load a page of the application. Off camera. */
  go: (path: string) => Promise<void>;
  /** Draw what the phone is being held to. */
  scene: (html: string) => Promise<void>;
  /** Mark one thing in the drawing. */
  mark: (selector: string, name: 'on' | 'hot', on?: boolean) => Promise<void>;
  /** Point the camera at a label, or away from every label. */
  aim: (label: Label | null) => Promise<void>;
  /** Touch the phone to a tag in the drawing; the page on it reads `serial`. */
  touch: (selector: string, serial: string | null) => Promise<void>;
  /** Take the drawn hand-held phone away. */
  lower: () => Promise<void>;
  /** Cover the application with the phone's home screen, or uncover it. */
  home: (on: boolean, notice?: string) => Promise<void>;
  /** Take the phone's signal away, or give it back. */
  signal: (on: boolean) => Promise<void>;
  /** Scroll the application so `target` sits `gap` pixels below its top. */
  scrollTo: (target: Locator, gap?: number) => Promise<void>;
}

/** Put a phone on camera, open on `start`. Call before the first shot. */
export async function phone(page: Page, start: string): Promise<Phone> {
  await page.addInitScript(standIns);
  await page.route(`**${STAGE}`, (route) => route.fulfill({ contentType: 'text/html', body: stageHtml(start) }));
  await page.goto(STAGE);
  const app = page.frameLocator('#phone');
  const frame = () => {
    const found = page.frames().find((f) => f.parentFrame() === page.mainFrame());
    if (!found) throw new Error('the phone has no screen');
    return found;
  };
  const stage = (name: StageCall, ...args: unknown[]) =>
    page.evaluate(
      ([n, a]) => (window as unknown as { __stage: Record<string, (...x: unknown[]) => void> }).__stage[n]?.(...a),
      [name, args] as const
    );
  const ready = async () => {
    await page.waitForLoadState('networkidle');
    await frame().evaluate(() => document.fonts.ready);
    await page.waitForTimeout(700);
  };
  await ready();
  return {
    app,
    go: async (path) => {
      await frame().goto(path);
      await ready();
    },
    scene: async (html) => {
      await stage('scene', html);
      await page.waitForTimeout(450);
    },
    mark: (selector, name, on = true) =>
      page.locator(selector).evaluate((el, [n, o]) => void el.classList.toggle(n, o), [name, on] as const),
    aim: (label) =>
      frame().evaluate((to) => {
        (window as unknown as PhoneWindow).__label = to;
      }, label),
    touch: async (selector, serial) => {
      await stage('touch', selector);
      await page.waitForTimeout(450);
      if (serial === null) return;
      const heard = await frame().evaluate((s) => (window as unknown as PhoneWindow).__tag(s), serial);
      if (!heard) throw new Error(`the page was not listening when ${selector} was touched`);
      await page.waitForTimeout(350);
    },
    lower: () => stage('away'),
    home: async (on, notice) => {
      await stage('home', on, notice);
      await page.waitForTimeout(350);
    },
    signal: async (on) => {
      await page.context().setOffline(!on);
      await stage('signal', on);
    },
    scrollTo: async (target, gap = 70) => {
      await target.evaluate((el, px) => window.scrollBy({ top: el.getBoundingClientRect().top - px, behavior: 'smooth' }), gap);
      await page.waitForTimeout(500);
      await holdStill(target);
    },
  };
}
