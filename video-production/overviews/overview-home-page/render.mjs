// Draws the overview and puts it together.
//
//   node render.mjs plan              write plan.json (length, captions, narration)
//   node render.mjs still <s>…        one check-<s>.png for each moment
//   node render.mjs thumbnail         thumbnail.png
//   node render.mjs frames [workers]  every frame, as JPEGs
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VIDEO = path.join(HERE, '..', '..');
const OUT = path.join(VIDEO, 'build', 'overviews', 'overview-home-page');
const FRAMES = path.join(OUT, 'frames');
const FPS = 30;
const require = createRequire(import.meta.url);
const { RED, BLUE, LOGO, BG_CSS, SPLIT_CSS, splitBar } = require('../../lib/brand.cjs');
const { chromium } = createRequire(path.join(VIDEO, '..', 'frontend', 'package.json'))('@playwright/test');

const json = (...parts) => JSON.parse(fs.readFileSync(path.join(...parts), 'utf8'));
const inline = (data) => JSON.stringify(data).replace(/</g, '\\u003c');

function writeStage() {
  const data = {
    shots: json(HERE, 'shots.json').shots,
    marks: json(OUT, 'marks.json'),
    timing: json(OUT, 'timing.json'),
    logo: LOGO,
    brand: { RED, BLUE },
  };
  const file = path.join(OUT, 'stage.html');
  fs.writeFileSync(
    file,
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Overview</title>
<style>${fs.readFileSync(path.join(HERE, 'stage.css'), 'utf8')}</style></head>
<body><div id="stage"></div><div id="band"><div id="caption"></div></div>
<script>window.OVERVIEW = ${inline(data)};</script>
<script>${fs.readFileSync(path.join(HERE, 'stage.js'), 'utf8')}</script></body></html>`
  );
  return pathToFileURL(file).href;
}

const launch = () =>
  chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined,
  });
async function openStage(browser, url) {
  const page = await browser.newPage({
    viewport: { width: 1920, height: 1080 },
  });
  page.on('pageerror', (error) => {
    throw error;
  });
  await page.goto(url);
  await page.evaluate(() => document.fonts.ready);
  return page;
}

async function film(url, first, last) {
  const browser = await launch();
  const page = await openStage(browser, url);
  let previous = '';
  let file = '';
  for (let n = first; n < last; n += 1) {
    // A held moment is one frame repeated, so only what changed is drawn again.
    const state = await page.evaluate((t) => {
      window.renderAt(t);
      return (
        document.getElementById('stage').innerHTML.replace(/src="[^"]*"/g, '') +
        document.getElementById('caption').textContent
      );
    }, n / FPS);
    const key = crypto.createHash('sha1').update(state).digest('hex');
    const target = path.join(FRAMES, `${String(n).padStart(5, '0')}.jpg`);
    if (key === previous) fs.linkSync(file, target);
    else await page.screenshot({ path: target, type: 'jpeg', quality: 94 });
    previous = key;
    file = target;
  }
  await browser.close();
}

const [command, ...args] = process.argv.slice(2);
const url = writeStage();
if (command === 'frames') {
  const { duration } = json(OUT, 'plan.json');
  const total = Math.round(duration * FPS);
  const workers = Number(args[0] ?? 4);
  fs.rmSync(FRAMES, { recursive: true, force: true });
  fs.mkdirSync(FRAMES, { recursive: true });
  await Promise.all(
    Array.from({ length: workers }, (_, n) =>
      film(url, Math.floor((total * n) / workers), Math.floor((total * (n + 1)) / workers))
    )
  );
  console.log(`${total} frames`);
} else if (command === 'thumbnail') {
  const browser = await launch();
  const page = await browser.newPage({
    viewport: { width: 1280, height: 720 },
  });
  // Loaded from disk beside the stills it shows.
  const file = path.join(OUT, 'thumbnail.html');
  fs.writeFileSync(
    file,
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Thumbnail</title><style>
      ${BG_CSS} ${SPLIT_CSS}
      * { box-sizing: border-box; font-family: Inter, 'DejaVu Sans', sans-serif; }
      body { margin: 0; width: 1280px; height: 720px; overflow: hidden; color: #fff; }
      .logo { position: absolute; left: 64px; top: 44px; height: 210px; }
      h1 { position: absolute; left: 64px; top: 262px; margin: 0; font-size: 104px; line-height: 1.04; font-weight: 800; letter-spacing: -0.03em; }
      .phone { position: absolute; left: 790px; top: 36px; width: 430px; height: 900px; padding: 14px; border-radius: 56px; background: #0b1120; border: 3px solid #94a3b8; box-shadow: 0 20px 70px rgb(0 0 0 / 0.6); }
      .phone img { width: 396px; border-radius: 42px; display: block; }
    </style></head><body><div class="bg"></div><img class="logo" alt="" src="${LOGO}">
    <h1>Your whole<br>department.<br>One place.</h1>
    <div class="phone"><img alt="" src="shots/phone-2.jpg"></div>${splitBar(14)}</body></html>`
  );
  await page.goto(pathToFileURL(file).href);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(OUT, 'thumbnail.png') });
  await browser.close();
} else if (command === 'plan' || command === 'still') {
  const browser = await launch();
  const page = await openStage(browser, url);
  const plan = await page.evaluate(() => window.PLAN);
  fs.writeFileSync(path.join(OUT, 'plan.json'), JSON.stringify(plan, null, 1));
  console.log(`${plan.duration.toFixed(1)} s`, plan.scenes.map((s) => `${s.id}@${s.start.toFixed(1)}`).join(' '));
  for (const at of args) {
    await page.evaluate((t) => window.renderAt(t), Number(at));
    await page.screenshot({ path: path.join(OUT, `check-${at}.png`) });
  }
  await browser.close();
} else {
  throw new Error('usage: node render.mjs plan | still <seconds>… | thumbnail | frames [workers]');
}
