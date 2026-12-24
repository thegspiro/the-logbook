// Renders the pictures YouTube shows around the guides: a thumbnail per guide
// and a cover per playlist (one playlist per guide series), as 1280x720 PNGs.
//
// Usage: node cards.cjs [<guide-id> ...]
//   With guide ids, renders those guides' thumbnails only (make-short.sh does
//   this after each guide). With none, renders every guide's thumbnail and
//   every playlist cover.
//
// Writes build/cards/thumbnails/<id>.png and build/cards/playlists/<n>-<slug>.png.
// Short titles, the shot a thumbnail shows, and each playlist's name and
// description come from ../youtube-cards.json.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { REPO, LOGO, esc, page, dataUrl, BG_CSS, SPLIT_CSS, PILL_CSS, splitBar, FIT_SCRIPT, fit } = require('./brand.cjs');

const HERE = path.join(__dirname, '..');
const GUIDES = path.join(HERE, 'guides');
// VIDEO_CARDS_OUT moves the output, so the tests do not write into build/.
const OUT = process.env.VIDEO_CARDS_OUT || path.join(HERE, 'build', 'cards');
const CONFIG = JSON.parse(fs.readFileSync(path.join(HERE, 'youtube-cards.json'), 'utf8'));
// Shown where a guide has not been rendered yet, so it has no stills of its own.
const FALLBACK_SCREEN = path.join(REPO, 'frontend', 'public', 'screenshots', 'wide-dashboard.png');
const W = 1280;
const H = 720;

// A guide's series is the number its id starts with: "07-secretary-09-weekly"
// and "6-member-07-profile" are series 7 and 6. The "series" text in shots.json
// is not used for this, because guides in one series spell it differently.
const seriesOf = (id) => String(Number(id.split('-')[0]));
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function guide(id) {
  const file = path.join(GUIDES, id, 'shots.json');
  if (!fs.existsSync(file)) throw new Error(`no guide named ${id} (looked for ${file})`);
  const spec = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (spec.kind !== 'guide') throw new Error(`${id} is not a guide; thumbnails are made for guides only`);
  const playlist = CONFIG.playlists[seriesOf(id)];
  if (!playlist) throw new Error(`${id} is in series ${seriesOf(id)}, which has no entry under "playlists" in youtube-cards.json`);
  return { id, spec, playlist, card: CONFIG.thumbnails[id] ?? {} };
}

// The recording's still for the chosen shot (or its first), from the guide's
// last render. Stills are named "<n>-<shot id>.png" in shot order.
function screenFor({ id, spec, card }) {
  const dir = path.join(HERE, 'build', id, 'stills');
  const want = card.shot ?? spec.shots[0]?.id;
  const still = fs.existsSync(dir) ? fs.readdirSync(dir).find((f) => f.replace(/^\d+-/, '') === `${want}.png`) : undefined;
  if (still) return path.join(dir, still);
  console.warn(`cards: ${id} has no still for shot "${want}" (render the guide first); using the dashboard screenshot`);
  return FALLBACK_SCREEN;
}

// "Chapter 8" reads as "Ch 8" in the tag; a chapter that is not numbered
// ("Communications", "August 14 inserts") is left out rather than shortened.
function tagFor({ spec, playlist }) {
  const m = /^Chapters? (.+)$/.exec(spec.chapter ?? '');
  return m ? `${playlist.tag} · Ch ${m[1]}` : playlist.tag;
}

function thumbnail(g) {
  const title = g.card.title ?? g.spec.title;
  // A phone stands upright and runs off the bottom edge; the wide box would
  // crop it down to its header.
  const phone = (g.spec.screen?.width ?? W) < 600;
  const box = phone ? 'right:130px;top:50px;width:400px;height:780px' : 'right:-60px;top:70px;width:720px;height:500px';
  return page(W, H, `<div class="bg"></div>
    <div style="position:absolute;${box};transform:rotate(-4deg);border-radius:22px;overflow:hidden;box-shadow:0 30px 80px rgba(0,0,0,.6);border:6px solid #fff;background:#fff">
      <img src="${dataUrl(screenFor(g))}" style="width:100%;height:100%;object-fit:cover;object-position:left top"></div>
    <div style="position:absolute;left:0;top:0;bottom:0;width:760px;background:linear-gradient(90deg,#0b1120 55%,rgba(11,17,32,0))"></div>
    <div style="position:absolute;left:60px;top:50px;display:flex;align-items:center;gap:16px">
      <img src="${LOGO}" style="width:96px;height:96px"><div style="color:#fff;font-weight:800;font-size:40px">The Logbook</div></div>
    <div style="position:absolute;left:60px;top:200px;width:560px">
      <div class="pill" style="font-size:26px;padding:8px 20px">${esc(tagFor(g))}</div>
      <div ${fit(92, 52, 3, 1)} style="color:#fff;font-weight:900;margin-top:22px;letter-spacing:-.03em;text-shadow:0 4px 20px rgba(0,0,0,.6)">${esc(title)}</div></div>
    ${splitBar(14)}<script>${FIT_SCRIPT}</script>`, BG_CSS + SPLIT_CSS + PILL_CSS);
}

function cover(playlist, count) {
  return page(W, H, `<div class="bg"></div>
    <img src="${LOGO}" style="position:absolute;right:40px;top:110px;width:500px;height:500px">
    <div style="position:absolute;left:70px;top:70px;color:#fff;font-weight:700;font-size:30px;letter-spacing:.12em;text-transform:uppercase;opacity:.85">The Logbook · Video Series</div>
    <div style="position:absolute;left:70px;top:140px;bottom:40px;width:680px;display:flex;flex-direction:column;justify-content:center">
      <div ${fit(104, 60, 3, 0.98)} style="color:#fff;font-weight:900;letter-spacing:-.03em">${esc(playlist.name)}</div>
      <div style="margin-top:28px;color:#fff;font-weight:600;font-size:34px;line-height:1.25;opacity:.9">${esc(playlist.description)}</div>
      <div class="pill" style="align-self:flex-start;margin-top:30px;font-size:26px;padding:10px 22px">${count} ${count === 1 ? 'video' : 'videos'}</div></div>
    ${splitBar(14)}<script>${FIT_SCRIPT}</script>`, BG_CSS + SPLIT_CSS + PILL_CSS);
}

(async () => {
  const ids = process.argv.slice(2);
  const all = fs.readdirSync(GUIDES).filter((d) => fs.existsSync(path.join(GUIDES, d, 'shots.json'))).sort();
  const jobs = [];
  for (const id of ids.length ? ids : all) {
    jobs.push([path.join(OUT, 'thumbnails', `${id}.png`), thumbnail(guide(id))]);
  }
  if (!ids.length) {
    for (const [series, playlist] of Object.entries(CONFIG.playlists)) {
      const count = all.filter((id) => seriesOf(id) === series).length;
      if (!count) throw new Error(`playlist ${series} (${playlist.name}) has no guides`);
      jobs.push([path.join(OUT, 'playlists', `${series.padStart(2, '0')}-${slug(playlist.name)}.png`), cover(playlist, count)]);
    }
  }

  const browser = await chromium.launch(
    process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {}
  );
  try {
    for (const [file, html] of jobs) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tab = await browser.newPage({ viewport: { width: W, height: H } });
      await tab.setContent(html);
      await tab.evaluate(() => document.fonts.ready);
      await tab.evaluate(() => window.fitText?.());
      await tab.screenshot({ path: file });
      await tab.close();
      console.log(path.relative(HERE, file));
    }
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(`cards: ${err.message}`);
  process.exit(1);
});
