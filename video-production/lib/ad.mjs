// Draws an ad, wide for YouTube and tall for phones: what each ad's render.mjs runs.
//
//   node render.mjs still wide|tall <s>…          one check-<format>-<s>.png for each moment
//   node render.mjs thumbnail                     thumbnail.png
//   node render.mjs frames wide|tall [workers]    every frame, as JPEGs
//
// The app screens are the ones filmed for overviews/overview-home-page. The picture
// is overviews/ad-30-seconds/stage.js; an ad with scenes of its own adds them.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const VIDEO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const STAGE = path.join(VIDEO, 'overviews', 'ad-30-seconds');
const FILMED = path.join(VIDEO, 'build', 'overviews', 'overview-home-page');
const FPS = 60;
const FORMATS = { wide: [1920, 1080], tall: [1080, 1920] };
const { LOGO } = createRequire(import.meta.url)('./brand.cjs');
const { chromium } = createRequire(path.join(VIDEO, '..', 'frontend', 'package.json'))('@playwright/test');

const read = (...parts) => fs.readFileSync(path.join(...parts), 'utf8');
/**
 * @param {object} options
 * @param {string} options.ad the ad's folder, with its shots.json; its name names the output folder
 * @param {number} options.thumbnailAt the beat the thumbnail is taken on
 * @param {string[]} [options.scripts] files that define more scenes, run before the stage
 * @param {string[]} [options.styles] and their styles
 */
export async function renderAd({ ad, thumbnailAt, scripts = [], styles = [] }, [command, format, ...args]) {
  const OUT = path.join(VIDEO, 'build', 'overviews', path.basename(ad));
  const script = JSON.parse(read(ad, 'shots.json'));

  function writeStage(format) {
    const [width, height] = FORMATS[format];
    const data = {
      script,
      marks: JSON.parse(read(FILMED, 'marks.json')),
      logo: LOGO,
      stills: '../overview-home-page/shots',
      width,
      height,
    };
    const file = path.join(OUT, `stage-${format}.html`);
    fs.writeFileSync(
      file,
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Ad</title><style>${[path.join(STAGE, 'stage.css'), ...styles].map((name) => read(name)).join('\n')}</style></head>
  <body><script>window.AD = ${JSON.stringify(data).replace(/</g, '\\u003c')};</script>
  ${[...scripts, path.join(STAGE, 'stage.js')].map((name) => `<script>${read(name)}</script>`).join('\n')}</body></html>`
    );
    return pathToFileURL(file).href;
  }

  async function withStage(format, work) {
    const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined });
    try {
      const [width, height] = FORMATS[format];
      const page = await browser.newPage({ viewport: { width, height } });
      page.on('pageerror', (error) => {
        throw error;
      });
      await page.goto(pathToFileURL(path.join(OUT, `stage-${format}.html`)).href);
      await page.evaluate(() => document.fonts.ready);
      await work(page);
    } finally {
      await browser.close();
    }
  }

  if ((command === 'still' || command === 'frames') && !FORMATS[format]) throw new Error('say wide or tall');
  fs.mkdirSync(OUT, { recursive: true });

  if (command === 'still') {
    writeStage(format);
    await withStage(format, async (page) => {
      for (const at of args) {
        await page.evaluate((t) => window.renderAt(t), Number(at));
        await page.screenshot({ path: path.join(OUT, `check-${format}-${at}.png`) });
      }
    });
  } else if (command === 'thumbnail') {
    writeStage('wide');
    await withStage('wide', async (page) => {
      await page.evaluate((t) => window.renderAt(t), (thumbnailAt * 60) / script.bpm);
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.evaluate(() => {
        document.documentElement.style.cssText = 'width:1920px;height:1080px;zoom:0.66667';
      });
      await page.screenshot({ path: path.join(OUT, 'thumbnail.png') });
    });
  } else if (command === 'frames') {
    writeStage(format);
    const folder = path.join(OUT, `frames-${format}`);
    const total = Math.round(((script.bars * 4 * 60) / script.bpm) * FPS);
    const workers = Number(args[0] ?? 4);
    fs.rmSync(folder, { recursive: true, force: true });
    fs.mkdirSync(folder, { recursive: true });
    // Taken in turn, so that no worker is left with all the slow scenes.
    let next = 0;
    await Promise.all(
      Array.from({ length: workers }, () =>
        withStage(format, async (page) => {
          while (next < total) {
            const n = next;
            next += 1;
            await page.evaluate((t) => window.renderAt(t), n / FPS);
            await page.screenshot({
              path: path.join(folder, `${String(n).padStart(5, '0')}.jpg`),
              type: 'jpeg',
              quality: 92,
            });
          }
        })
      )
    );
    console.log(`${total} frames`);
  } else {
    throw new Error('usage: node render.mjs still wide|tall <seconds>… | thumbnail | frames wide|tall [workers]');
  }
}
