import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const frontendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(frontendRoot, 'dist');

async function readDistFile(file) {
  return readFile(path.join(dist, file), 'utf8');
}

async function assertDistAsset(relativePath, label) {
  assert(!relativePath.startsWith('/') && !relativePath.includes('..'), `${label} must be a local asset`);
  // A manifest `src` is a URL, and the icon srcs carry a `?v=` cache-busting
  // revision (PWA_ASSET_REVISION in vite.config.ts). Only the path part names
  // a file in dist/ — the query is what makes the browser treat it as a URL it
  // has not cached, and it must not be looked for on disk.
  const [file] = relativePath.split(/[?#]/);
  await access(path.join(dist, file));
}

const [indexHtml, manifestSource, serviceWorker] = await Promise.all([
  readDistFile('index.html'),
  readDistFile('manifest.webmanifest'),
  readDistFile('sw.js'),
]);
const manifest = JSON.parse(manifestSource);

assert.match(indexHtml, /<link rel="manifest" href="\/manifest\.webmanifest">/, 'index.html must link the manifest');
assert.equal(manifest.id, '/', 'the installed app must have a stable identity');
assert.equal(manifest.start_url, '/dashboard', 'the installed app must launch at the dashboard');
assert.equal(manifest.scope, '/', 'the service worker must cover every application route');
assert(
  ['standalone', 'fullscreen', 'minimal-ui'].includes(manifest.display),
  'the app must use an installable display mode'
);
assert(manifest.name && manifest.short_name, 'the manifest must provide long and short names');
assert(manifest.theme_color && manifest.background_color, 'the manifest must define launch colors');

const icons = Array.isArray(manifest.icons) ? manifest.icons : [];
assert(
  icons.some((icon) => icon.sizes === '192x192'),
  'the manifest must provide a 192px icon'
);
assert(
  icons.some((icon) => icon.sizes === '512x512'),
  'the manifest must provide a 512px icon'
);
assert(
  icons.some((icon) => icon.purpose?.split(/\s+/).includes('maskable')),
  'the manifest must provide a maskable icon'
);

for (const icon of icons) await assertDistAsset(icon.src, `icon ${icon.src}`);
for (const screenshot of manifest.screenshots ?? []) {
  await assertDistAsset(screenshot.src, `screenshot ${screenshot.src}`);
}

// Still deployed: workers installed before the handlers were inlined keep
// importing it until their next successful update.
await assertDistAsset('push-sw.js', 'push service worker');
// ...but never precached. Workbox fetches every precache entry during `install`
// and rejects the install if one fails, so a precached push-sw.js would take
// the whole worker down over a file the new worker does not even use — the
// exact failure inlining exists to remove.
assert.doesNotMatch(
  serviceWorker,
  /[{,]\s*(?:url:|["']url["']:)\s*["']\/?push-sw\.js["']/,
  'push-sw.js must be excluded from the precache manifest (workbox globIgnores)'
);
assert.match(serviceWorker, /NavigationRoute/, 'the service worker must provide an offline navigation fallback');
assert.match(serviceWorker, /index\.html/, 'the application shell must be precached');
assert.match(serviceWorker, /NetworkOnly/, 'sensitive API and version requests must remain network-only');
// Inlined, never importScripts'd: a blocked or stale request for the push
// worker would abort the generated worker's module factory before it precaches
// or claims the page, pinning the device to the previous build.
assert.doesNotMatch(
  serviceWorker,
  /importScripts\(["'][^"']*push-sw\.js/,
  'the push worker must be inlined into sw.js, not fetched with importScripts'
);
assert.match(serviceWorker, /addEventListener\('push'/, 'the push handler must be inlined into sw.js');
// Android keeps only a badge's transparency and paints the shape one colour, so
// a full-colour logo shows as a solid disc. A missing file shows the browser's
// own icon.
const badge = /badge: '\/([^']+)'/.exec(serviceWorker)?.[1];
assert(badge, 'the push handler must name a notification badge');
await assertDistAsset(badge, 'notification badge');
const pixels = await sharp(path.join(dist, badge)).ensureAlpha().raw().toBuffer();
let clear = 0;
for (let i = 0; i < pixels.length; i += 4) {
  const [red = 0, green = 0, blue = 0, alpha = 0] = pixels.subarray(i, i + 4);
  if (alpha === 0) clear += 1;
  if (alpha > 128) assert(Math.min(red, green, blue) > 250, 'the notification badge must be plain white');
}
assert(clear > 0, 'the notification badge must have a transparent background');
assert.match(
  serviceWorker,
  /addEventListener\('notificationclick'/,
  'the notification-click handler must be inlined into sw.js'
);
// Background Sync (src/sw/backgroundSyncWorker.ts), compiled and inlined by
// the same plugin. Without it queued work sends only while the app is open.
assert.match(serviceWorker, /addEventListener\(["']sync["']/, 'the background-sync handler must be inlined into sw.js');
assert.match(serviceWorker, /logbook-offline-sync/, 'the background-sync handler must answer the offline-sync tag');

console.log('PWA validation passed: manifest, install assets, app shell, and service worker are present.');
