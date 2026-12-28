/**
 * Generates the maskable app icon, the notification badge, the iOS launch images and the social-preview
 * image from the full-size logo. The 1024x1024 source lives outside public/ so
 * Vite does not copy its ~1.7MB into every build — nothing serves it, and the
 * derived assets (logo-128, logo-256, og-image, the maskable icon, splashes)
 * are what the app actually loads.
 *
 * iOS does not derive a launch screen from the web app manifest — an installed
 * PWA shows a blank white screen on every cold start unless a matching
 * `apple-touch-startup-image` is supplied for that exact device geometry. Each
 * entry below therefore has to match a real device's CSS size and DPR; there is
 * no scaling fallback.
 *
 * Run with `npm run generate:pwa-assets` after changing the logo. Requires
 * sharp, which is a devDependency only — the generated PNGs are committed so a
 * normal install/build never needs it.
 */
import sharp from 'sharp';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.resolve(__dirname, '../public');
const SOURCE = path.resolve(__dirname, '../assets/logo-source.png');

/** Matches manifest background_color, so the splash blends into first paint. */
const BACKGROUND = { r: 15, g: 23, b: 42, alpha: 1 }; // #0f172a

/**
 * Diameter of a maskable icon's guaranteed-visible circle, as a fraction of the
 * icon's width. A launcher may crop a maskable icon to a circle, a squircle or
 * a rounded square of its choosing, and only that circle survives all of them;
 * the inscribed square is what a rectangular mark can occupy without losing a
 * corner on any of them. Kept in step with MASKABLE_SAFE_FRACTION in
 * backend/app/utils/app_icons.py, which renders the same geometry from a
 * department's own logo.
 */
const MASKABLE_SAFE_FRACTION = 0.8 / Math.SQRT2;

/**
 * CSS width/height and device pixel ratio per device family. Devices that share
 * a geometry share an image, so this covers considerably more models than rows.
 */
const SPLASH_TARGETS = [
  { w: 320, h: 568, dpr: 2 }, // iPhone SE (1st gen), 5s
  { w: 375, h: 667, dpr: 2 }, // iPhone SE (2nd/3rd gen), 8, 7, 6s
  { w: 375, h: 812, dpr: 3 }, // iPhone 13 mini, 12 mini, 11 Pro, XS, X
  { w: 390, h: 844, dpr: 3 }, // iPhone 14, 13, 13 Pro, 12, 12 Pro
  { w: 393, h: 852, dpr: 3 }, // iPhone 16, 15, 15 Pro, 14 Pro
  { w: 402, h: 874, dpr: 3 }, // iPhone 16 Pro
  { w: 414, h: 736, dpr: 3 }, // iPhone 8 Plus, 7 Plus, 6s Plus
  { w: 414, h: 896, dpr: 2 }, // iPhone 11, XR
  { w: 414, h: 896, dpr: 3 }, // iPhone 11 Pro Max, XS Max
  { w: 420, h: 912, dpr: 3 }, // iPhone Air
  { w: 428, h: 926, dpr: 3 }, // iPhone 14 Plus, 13 Pro Max, 12 Pro Max
  { w: 430, h: 932, dpr: 3 }, // iPhone 16 Plus, 15 Pro Max, 14 Pro Max
  { w: 440, h: 956, dpr: 3 }, // iPhone 16 Pro Max
  { w: 466, h: 678, dpr: 3 }, // iPhone Duo, outer screen
  { w: 626, h: 890, dpr: 3 }, // iPhone Duo, inner screen
  { w: 744, h: 1133, dpr: 2 }, // iPad mini 8.3" (6th gen, A17 Pro)
  { w: 768, h: 1024, dpr: 2 }, // iPad (9.7"), iPad mini
  { w: 810, h: 1080, dpr: 2 }, // iPad 10.2"
  { w: 820, h: 1180, dpr: 2 }, // iPad Air 10.9"
  { w: 834, h: 1112, dpr: 2 }, // iPad Air 10.5" (3rd gen), iPad Pro 10.5"
  { w: 834, h: 1194, dpr: 2 }, // iPad Pro 11" (1st to 4th gen)
  { w: 834, h: 1210, dpr: 2 }, // iPad Pro 11" (M4, M5)
  { w: 1024, h: 1366, dpr: 2 }, // iPad Pro 12.9"
  { w: 1032, h: 1376, dpr: 2 }, // iPad Pro 13" (M4, M5)
];

async function makeSplash({ w, h, dpr }) {
  const pxW = w * dpr;
  const pxH = h * dpr;
  // Keep the mark comfortably inside the shortest edge so it never collides
  // with a notch, a home indicator, or the rounded display corners.
  const logoSize = Math.round(Math.min(pxW, pxH) * 0.38);
  const logo = await sharp(SOURCE)
    .resize(logoSize, logoSize, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .toBuffer();

  const name = `apple-splash-${pxW}-${pxH}.png`;
  await sharp({ create: { width: pxW, height: pxH, channels: 4, background: BACKGROUND } })
    .composite([{ input: logo, gravity: 'centre' }])
    .png({ compressionLevel: 9, palette: true })
    .toFile(path.join(PUBLIC, name));
  return { name, w, h, dpr, pxW, pxH };
}

/**
 * The stock maskable icon. Served when no department logo is configured, so it
 * has to be composed the same way the backend composes a branded one: inside
 * the safe zone, on an opaque plate, because a launcher that masks a
 * transparent icon fills the rest with a colour of its own choosing.
 */
async function makeMaskableIcon() {
  const canvas = 512;
  const logoSize = Math.round(canvas * MASKABLE_SAFE_FRACTION);
  const logo = await sharp(SOURCE)
    .resize(logoSize, logoSize, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .toBuffer();

  await sharp({
    create: { width: canvas, height: canvas, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } },
  })
    .composite([{ input: logo, gravity: 'centre' }])
    .png({ compressionLevel: 9 })
    .toFile(path.join(PUBLIC, 'pwa-maskable-512x512.png'));
}

/**
 * The small mark Android puts in the status bar beside a push notification. It
 * keeps only the image's transparency and paints the shape one colour, so the
 * full-colour logo came out as a solid disc. An open book, not the logo, which
 * is unreadable at 24px. Named outside the `pwa-` prefix because nginx answers
 * that one with the department's own logo.
 */
async function makeNotificationBadge() {
  const book = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 24 24" fill="#fff">
    <path d="M11.2 6.1C9 4.4 6 3.8 2 4v14.6c3.9-.2 6.9.4 9.2 2z"/>
    <path d="M12.8 6.1C15 4.4 18 3.8 22 4v14.6c-3.9-.2-6.9.4-9.2 2z"/>
  </svg>`;
  await sharp(Buffer.from(book)).png({ compressionLevel: 9 }).toFile(path.join(PUBLIC, 'notification-badge.png'));
}

async function makeSocialImage() {
  // 1200x630 is the Open Graph standard; the 1024x1024 source is ~1.7MB, far
  // too heavy for a link unfurl that chat clients fetch eagerly.
  const logo = await sharp(SOURCE)
    .resize(520, 520, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .toBuffer();
  await sharp({ create: { width: 1200, height: 630, channels: 4, background: BACKGROUND } })
    .composite([{ input: logo, gravity: 'centre' }])
    .png({ compressionLevel: 9, palette: true })
    .toFile(path.join(PUBLIC, 'og-image.png'));
}

const made = [];
for (const target of SPLASH_TARGETS) {
  made.push(await makeSplash(target));
}
await makeMaskableIcon();
await makeNotificationBadge();
await makeSocialImage();

// Emit the <link> tags so index.html can be kept in sync by hand without
// re-deriving the media queries, which are unforgiving. Printed in the
// attribute-per-line form Prettier produces for index.html: the media query
// alone exceeds the 120-column width set in frontend/.prettierrc.json, so a
// single-line tag pasted in is reformatted the next time anyone runs Prettier
// over the file, and the paste shows up as a diff nobody made.
// Must match PWA_ASSET_REVISION in vite.config.ts and the `?v=` already in
// index.html — see the comment above those links for why the query is there.
const PWA_ASSET_REVISION = '2';

console.log('\n--- apple-touch-startup-image links ---');
for (const m of made) {
  console.log(
    [
      '    <link',
      '      rel="apple-touch-startup-image"',
      `      media="(device-width: ${m.w}px) and (device-height: ${m.h}px) and (-webkit-device-pixel-ratio: ${m.dpr}) and (orientation: portrait)"`,
      `      href="/${m.name}?v=${PWA_ASSET_REVISION}"`,
      '    />',
    ].join('\n')
  );
}
console.log(
  `\ngenerated ${made.length} splash images + pwa-maskable-512x512.png + notification-badge.png + og-image.png`
);
