// What every rendered card shares: the colours, the background, the logo and
// the HTML page they are drawn on. overlays.cjs (inside a video) and cards.cjs
// (thumbnails and playlist covers on YouTube) both draw from it, so a video's
// own title card and its thumbnail cannot drift apart.
const fs = require('fs');
const path = require('path');

const REPO = path.join(__dirname, '..', '..');
const dataUrl = (file) => 'data:image/png;base64,' + fs.readFileSync(file).toString('base64');

// The app's primary fill (red-800): white on it clears AAA.
const RED = '#991b1b';
// blue-800, the app's info fill; with RED it repeats the shield's split.
const BLUE = '#1e40af';

// logo-256 has an opaque white square behind the shield, which is why the
// header bar frames it in a white tile. The source has a transparent
// background, so the full-size cards show the shield itself.
const LOGO_TILE = dataUrl(path.join(REPO, 'frontend', 'public', 'logo-256.png'));
const LOGO = dataUrl(path.join(REPO, 'frontend', 'assets', 'logo-source.png'));

// shots.json and youtube-cards.json are ours, but they are still text going into HTML.
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const BG_CSS = `.bg{position:absolute;inset:0;background:radial-gradient(120% 80% at 20% 0%,#7f1d1d 0%,#1f2937 55%,#0b1120 100%)}`;
const SPLIT_CSS = `.split{position:absolute;left:0;right:0;bottom:0;background:linear-gradient(90deg,${RED} 0 50%,${BLUE} 50% 100%)}`;
const PILL_CSS = `.pill{display:inline-block;background:${RED};color:#fff;font-weight:800;letter-spacing:.08em;text-transform:uppercase;border-radius:999px}`;
const splitBar = (h) => `<div class="split" style="height:${h}px"></div>`;

const page = (W, H, body, css = '') => `<!doctype html><html><head><meta charset="utf-8"><style>
  html,body{margin:0;width:${W}px;height:${H}px;background:transparent;overflow:hidden}
  *{box-sizing:border-box;font-family:Inter,'DejaVu Sans',sans-serif}
  ${css}</style></head><body>${body}</body></html>`;

// Steps an element's font size down until it fits in `lines` lines. Line
// breaks depend on the font, so the page calls it once the fonts are in.
const FIT_SCRIPT = `window.fitText = () => {
  for (const el of document.querySelectorAll('[data-fit]')) {
    const [max, min, lines, lh] = el.dataset.fit.split(',').map(Number);
    el.style.lineHeight = String(lh);
    for (let size = max; size >= min; size -= 2) {
      el.style.fontSize = size + 'px';
      // A single long word does not wrap, so it has to fit across as well.
      if (el.offsetHeight <= Math.ceil(size * lh * lines) + 2 && el.scrollWidth <= el.clientWidth) break;
    }
  }
};`;
// `max`/`min` font sizes in px, at most `lines` lines at line-height `lh`,
// and no word wider than its box: one long word never wraps, so it would run
// over the picture beside it.
// The size is set by the script, so the element's own style holds no font size.
const fit = (max, min, lines, lh) => `data-fit="${max},${min},${lines},${lh}"`;

module.exports = { REPO, RED, BLUE, LOGO, LOGO_TILE, esc, page, dataUrl, BG_CSS, SPLIT_CSS, PILL_CSS, splitBar, FIT_SCRIPT, fit };
