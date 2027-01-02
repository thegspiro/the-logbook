import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import path from 'path';
import crypto from 'crypto';
import fs from 'fs';

// Unique build ID generated once per build. Injected into the app via
// `define` and written to `/version.json` so the running app can poll
// for new deployments and prompt users to reload.
const BUILD_ID = crypto.randomBytes(8).toString('hex');

// When that build was produced, in UTC. The build ID is random hex and says
// nothing about age, so on its own it cannot answer the question support
// actually asks a member reading it out: "how far behind are you?" Stamped
// once here so the running bundle carries its own release date, and written
// to /version.json as well so a deploy can be confirmed with one curl.
const BUILD_TIME = new Date().toISOString();
const RELEASE_VERSION: string = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, '../package.json'), 'utf8')
).version;

function versionJsonPlugin(): Plugin {
  return {
    name: 'version-json',
    apply: 'build',
    closeBundle() {
      const outDir = path.resolve(import.meta.dirname, 'dist');
      fs.writeFileSync(
        path.join(outDir, 'version.json'),
        JSON.stringify({ buildId: BUILD_ID, builtAt: BUILD_TIME, version: RELEASE_VERSION }) + '\n'
      );
    },
  };
}

/**
 * Inline the Web Push handlers into the generated service worker.
 *
 * Workbox's `importScripts` option emits a bare `importScripts("/push-sw.js?v=…")`
 * inside the generated worker's module factory — *before* `precacheAndRoute`,
 * `skipWaiting` and `clientsClaim`, which live in that same factory. So a failed
 * request for one optional file does not merely degrade push — it aborts the
 * factory, and the freshly downloaded worker installs with no precache, no
 * routes, and no claim on the page. The OLD worker keeps control and keeps
 * serving its OLD precached index.html, forever. The device is pinned to a stale
 * build and the only way out is clearing site data by hand.
 *
 * That is why the app "never updates in Brave until you clear the cache": Brave
 * runs importScripts requests issued from a service worker through its content
 * blocker, including first-party ones, and including when Shields are down for
 * the site (brave/brave-browser#35461, #53810). Chrome makes the same request
 * without inspecting it, which is why the identical build updates fine there.
 *
 * Inlining removes the request altogether — nothing left to block, to cache, or
 * to invalidate — while keeping the build on generateSW. `public/push-sw.js` is
 * still shipped so workers installed before this change keep importing it.
 */
function inlinePushWorkerPlugin(): Plugin {
  return {
    name: 'inline-push-worker',
    apply: 'build',
    // Must run after vite-plugin-pwa has written dist/sw.js. That plugin is
    // `enforce: 'post'`, so this one has to be too, and has to be listed after
    // it. The assertions below turn a wrong order into a failed build rather
    // than a silently un-inlined worker.
    enforce: 'post',
    async closeBundle() {
      const outDir = path.resolve(import.meta.dirname, 'dist');
      const swPath = path.join(outDir, 'sw.js');
      const pushSource = fs.readFileSync(path.resolve(import.meta.dirname, 'public/push-sw.js'), 'utf8');
      const sw = fs.readFileSync(swPath, 'utf8');

      // The Background Sync listener is TypeScript sharing the offline queues'
      // storage modules with the app, so it is compiled here — one IIFE, no
      // imports left — and concatenated like the push handlers. A request for
      // a separate file would bring back the single point of failure that
      // inlining the push handlers removed. See src/sw/backgroundSync.ts.
      const { build } = await import('esbuild');
      const compiled = await build({
        entryPoints: [path.resolve(import.meta.dirname, 'src/sw/backgroundSyncWorker.ts')],
        bundle: true,
        write: false,
        format: 'iife',
        platform: 'browser',
        target: 'es2020',
        minify: true,
        logLevel: 'silent',
      });
      const syncSource = compiled.outputFiles[0]?.text ?? '';

      if (/importScripts\(["'][^"']*push-sw\.js/.test(sw)) {
        throw new Error(
          'inline-push-worker: dist/sw.js still importScripts push-sw.js — remove the workbox `importScripts` option.'
        );
      }

      // Prepended, not appended: the generated worker registers its own
      // listeners when its module factory runs, and these must be attached
      // whatever that factory does. Wrapped in a block so a future top-level
      // declaration in push-sw.js cannot collide with the minified worker.
      fs.writeFileSync(swPath, `{\n${pushSource}\n}\n${syncSource}\n${sw}`);

      const written = fs.readFileSync(swPath, 'utf8');
      for (const listener of ['push', 'notificationclick']) {
        if (!written.includes(`addEventListener('${listener}'`)) {
          throw new Error(`inline-push-worker: dist/sw.js is missing the '${listener}' handler after inlining.`);
        }
      }
      if (!/addEventListener\(["']sync["']/.test(written)) {
        throw new Error("inline-push-worker: dist/sw.js is missing the background 'sync' handler after inlining.");
      }
    },
  };
}

/**
 * Bumped whenever the bytes behind the PWA icon and launch-image URLs change
 * meaning. Those URLs are stable by design — the department's own logo is
 * rendered onto them at request time (see the `branded_app_asset` map in
 * frontend/nginx.conf) — but nginx has been serving every `*.png` with
 * `Cache-Control: immutable` for a year, so a browser that fetched the stock
 * icon before this existed would keep showing it at install time, and an
 * installed app never looks at its icon again. The query string makes them
 * URLs no cache has seen.
 *
 * index.html carries the same revision by hand on its apple-touch-icon and
 * launch-image links; src/pwaBrandingIntegrity.test.ts holds the two together.
 */
const PWA_ASSET_REVISION = '2';

/**
 * Serve the department-branded PWA assets during `npm run dev`.
 *
 * In a deployment nginx does this: it asks the backend for the department's
 * logo rendered into the requested geometry, and serves the file shipped in
 * public/ when there is no logo to render. The dev server has no nginx in
 * front of it, so without this the branding can only be seen by building a
 * container — and the mapping between these URLs and the backend's is exactly
 * the part that breaks silently.
 */
function brandedPwaAssetsPlugin(): Plugin {
  // Must stay in step with the `branded_app_asset` map in frontend/nginx.conf.
  const ICONS: Record<string, string> = {
    '/pwa-192x192.png': 'icon/192',
    '/pwa-512x512.png': 'icon/512',
    '/pwa-maskable-512x512.png': 'icon/maskable-512',
    '/apple-touch-icon.png': 'icon/apple-touch',
  };
  const SPLASH = /^\/apple-splash-(\d+)-(\d+)\.png$/;

  return {
    name: 'branded-pwa-assets',
    // `configureServer` only — `vite preview` deliberately keeps serving the
    // shipped assets, so the PWA e2e run needs no backend attached.
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url ?? '').split('?')[0] ?? '';
        const splash = SPLASH.exec(pathname);
        const asset = splash ? `splash/${splash[1] ?? ''}-${splash[2] ?? ''}` : ICONS[pathname];
        if (!asset) {
          next();
          return;
        }

        const backend = process.env.VITE_BACKEND_URL || 'http://localhost:3001';
        void fetch(`${backend}/api/public/v1/branding/${asset}.png`)
          .then(async (response) => {
            // 404 is the ordinary answer for a department with no logo, and
            // means "serve what shipped" — which is what next() does.
            if (!response.ok) {
              next();
              return;
            }
            res.setHeader('Content-Type', 'image/png');
            res.setHeader('Cache-Control', 'no-store');
            res.end(Buffer.from(await response.arrayBuffer()));
          })
          .catch(() => next());
      });
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig({
  define: {
    __BUILD_ID__: JSON.stringify(BUILD_ID),
    __BUILD_TIME__: JSON.stringify(BUILD_TIME),
  },
  plugins: [
    react(),
    versionJsonPlugin(),
    brandedPwaAssetsPlugin(),
    VitePWA({
      registerType: 'autoUpdate',
      // Registration lives in src/utils/serviceWorkerUpdate.ts instead of the
      // plugin's injected registerSW.js, because it must pass
      // `updateViaCache: 'none'` — otherwise importScripts (push-sw.js) is
      // fetched through the HTTP cache during SW update checks, and devices
      // holding a stale long-lived cache entry never pick up changes to it.
      injectRegister: null,
      includeAssets: ['favicon.svg', 'robots.txt', 'apple-touch-icon.png'],
      workbox: {
        // Web Push handlers are NOT pulled in with workbox's `importScripts`
        // option. That emits a request the whole worker depends on, and a
        // blocker or a bad cache entry on that one file leaves the new worker
        // unable to precache or claim the page — see inlinePushWorkerPlugin,
        // which concatenates the handlers into dist/sw.js instead.
        // Precache every generated JavaScript chunk. The entry chunk has static
        // imports outside the index/vendor naming convention (shared API,
        // stores, dialogs, and route registries), so filtering by filename can
        // cache index.html while still producing a blank offline launch when
        // one of those transitive imports misses the network. Content-hashed
        // chunks are safe to precache, and correctness on a cold offline start
        // takes priority over reducing the installation download.
        globPatterns: ['**/*.{css,html,js}'],
        // /push-sw.js is deployed for service workers installed before the
        // handlers were inlined, which still importScripts it. It must NOT be
        // precached: workbox fetches every precache entry during `install` and
        // rejects the install if any one of them fails, so leaving this file in
        // the manifest would reintroduce exactly the failure inlining removes —
        // one blocked request for a file the new worker does not even use,
        // taking the whole worker down with it. Nothing in the new worker
        // references it, so there is nothing to lose by excluding it.
        globIgnores: ['push-sw.js'],
        // Prevent the service worker from caching API responses
        // containing sensitive/PII data (HIPAA §164.312).
        //
        // /embed/ is answered from the network every time: its framing
        // policy is written per request by nginx, and the precached
        // index.html carries DENY, so serving that copy would block the
        // embed with nothing in the console naming why.
        //
        // /f/ and /forgot-password likewise: nginx writes the CAPTCHA
        // provider's origins into their policy, and the precached copy's
        // would block the challenge the server then insists on.
        //
        // /.well-known/ is the backend's (security.txt, OAuth discovery);
        // answering it with the app shell hides the real document from anyone
        // opening it in a browser where the app is installed.
        //
        // /go/ is the link shortener's redirect, also the backend's: the app
        // shell there would show a member "page not found" instead of sending
        // them to the link's destination.
        //
        // A PDF in public/ (the paper setup checklist) opens in its own tab,
        // which is a navigation; the app shell would answer it with "page not
        // found".
        navigateFallbackDenylist: [
          /^\/api/,
          /^\/embed\//,
          /^\/f\//,
          /^\/forgot-password/,
          /^\/\.well-known\//,
          /^\/go\//,
          /\.pdf$/,
        ],
        runtimeCaching: [
          {
            urlPattern: /^.*\/api\/.*/,
            handler: 'NetworkOnly',
          },
          // version.json must always be fetched from the network so the
          // app can detect new deployments even when served by the SW.
          {
            urlPattern: /\/version\.json$/,
            handler: 'NetworkOnly',
          },
          // Route chunks not covered by the precache above. Their filenames are
          // content-hashed, so a given URL's bytes never change and CacheFirst
          // is safe — a new build produces new filenames rather than new
          // contents at the same URL. This is what gives a visited page offline
          // access. LRU-capped so superseded chunks don't accumulate forever.
          {
            urlPattern: /\/assets\/.*\.(?:js|css)$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'app-chunks',
              expiration: {
                maxEntries: 300,
                maxAgeSeconds: 60 * 60 * 24 * 60, // 60 days
              },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
      manifest: {
        // `id` pins the app's identity across deploys. Without it the identity
        // is derived from start_url, so changing that URL later would register
        // as a *different* app and install a duplicate alongside the first.
        id: '/',
        name: 'The Logbook',
        short_name: 'Logbook',
        description: 'Volunteer Fire Department Intranet - Secure & Built with HIPAA Requirements in Mind',
        // Without an explicit start_url the spec defaults to the URL the app
        // was installed from — so a member who installed while viewing
        // /events/abc123 would get an app that always reopens that event.
        //
        // Deliberately NOT '/': that route is the onboarding Welcome splash,
        // which only reaches the dashboard by mounting, reading has_session and
        // redirecting. Launching there costs an extra hop through the
        // onboarding chunk, and a logged-out offline launch falls through
        // Welcome's branding-fetch catch to the "Get Started" screen, which
        // reads as though the department was never set up. /dashboard is behind
        // ProtectedRoute, so unauthenticated launches land on /login instead.
        start_url: '/dashboard',
        scope: '/',
        // The app is form-heavy and table-heavy; leaving orientation
        // unlocked lets members rotate to landscape to read wide tables.
        orientation: 'any',
        lang: 'en-US',
        dir: 'ltr',
        // Android colours an installed app's system gesture bar with this, and
        // it cannot change per theme — the value is baked in when the app is
        // installed. It matches the light-mode navigation bar (--nav-bg), an
        // owner decision (2026-11-16): dark and high-contrast show a white strip
        // under their dark bar, because no value can match all three themes.
        // Chrome does not draw an installed app edge-to-edge, so the bottom
        // bar's own safe-area padding cannot cover the strip instead.
        // The status bar is driven at runtime from the theme-color meta tags,
        // which ThemeContext keeps in step with the theme picked in the app.
        theme_color: '#ffffff',
        background_color: '#0f172a',
        display: 'standalone',
        // Each src is served by the backend with the department's own logo
        // rendered into it, falling back to the file of the same name in
        // public/ when no logo is configured — see frontend/nginx.conf.
        icons: [
          {
            src: `pwa-192x192.png?v=${PWA_ASSET_REVISION}`,
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: `pwa-512x512.png?v=${PWA_ASSET_REVISION}`,
            sizes: '512x512',
            type: 'image/png',
          },
          // A separate URL rather than the `any maskable` the same file used
          // to carry: Android crops a maskable icon to a circle of the
          // launcher's choosing, so this one is rendered smaller, inside the
          // guaranteed-visible safe zone, and on an opaque plate. Declaring
          // one file as both meant the icon was either cropped when masked or
          // needlessly small when not.
          {
            src: `pwa-maskable-512x512.png?v=${PWA_ASSET_REVISION}`,
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
        // Shown in Android's richer install dialog instead of the minimal
        // card. At least one `narrow` and one `wide` entry are required for
        // that richer treatment, and each declared size must match the file
        // exactly or the entry is dropped. Regenerate with
        // `npx playwright test --grep @screenshots`.
        screenshots: [
          {
            src: 'screenshots/narrow-dashboard.png',
            sizes: '390x844',
            type: 'image/png',
            form_factor: 'narrow',
            label: 'Your shifts, training and notifications at a glance',
          },
          {
            src: 'screenshots/narrow-training.png',
            sizes: '390x844',
            type: 'image/png',
            form_factor: 'narrow',
            label: 'Track certifications and log training from your phone',
          },
          {
            src: 'screenshots/wide-dashboard.png',
            sizes: '1280x800',
            type: 'image/png',
            form_factor: 'wide',
            label: 'The full department dashboard on a desktop',
          },
        ],
        shortcuts: [
          {
            name: 'My Schedule',
            short_name: 'Schedule',
            url: '/scheduling',
            description: 'View your upcoming shifts and schedule',
          },
          {
            name: 'Dashboard',
            short_name: 'Home',
            // '/' is the onboarding Welcome splash, not the dashboard.
            url: '/dashboard',
            description: 'Go to the main dashboard',
          },
          {
            name: 'Members',
            short_name: 'Members',
            url: '/members',
            description: 'View the member directory',
          },
        ],
      },
    }),
    inlinePushWorkerPlugin(),
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  server: {
    port: 3000,
    host: true,
    proxy: {
      '/api': {
        target: process.env.VITE_BACKEND_URL || 'http://localhost:3001',
        changeOrigin: true,
        ws: true,
      },
      '/docs': {
        target: process.env.VITE_BACKEND_URL || 'http://localhost:3001',
        changeOrigin: true,
      },
      // The onboarding service gate polls the backend's root /health endpoint
      // (see modules/onboarding/services/api-client.ts checkHealth). Without
      // this entry the dev server answers with index.html, the JSON parse
      // fails, and the gate reports "Unable to connect to backend" forever —
      // a fresh install can never get past the waiting screen in dev.
      '/health': {
        target: process.env.VITE_BACKEND_URL || 'http://localhost:3001',
        changeOrigin: true,
      },
      // The link shortener's redirect (/go/<code>) is answered by the backend.
      // Anchored and with the trailing slash: a proxy key is a prefix match, and
      // a bare '/go' also took /governance/* away from the app.
      '^/go/': {
        target: process.env.VITE_BACKEND_URL || 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false, // Disabled in production to prevent source code exposure
    rolldownOptions: {
      output: {
        // Rolldown's own grouping rather than the Rollup-compatible
        // `manualChunks`, which it runs as one group with no priorities. A
        // group also takes the dependencies of what it captures, so under
        // `manualChunks` the first group to reach a shared package kept it:
        // react-dom's portal entry landed in vendor-dnd, which every dialog
        // then had to download, and a single catch-all 'vendor' took the rich
        // text editor, zod and react-hook-form into the first page load of
        // every route, the sign-in page included. Priorities settle the
        // shared packages, and the catch-all now takes only what the entry
        // imports statically (`$initial`); a library only lazy pages use is
        // left to automatic splitting and arrives with those pages.
        codeSplitting: {
          groups: [
            // React core + react-dom + scheduler ONLY, by path segment, so a
            // package whose name merely contains "react" (react-hot-toast,
            // qrcode.react) is not swept in. Those depend on non-React
            // vendor libs (goober, csstype), and taking them here once made
            // vendor-react and vendor import each other, failing at runtime
            // with "Cannot read properties of undefined (reading
            // 'useLayoutEffect')". Highest priority, so every other group
            // imports this one rather than taking a copy of react-dom.
            {
              name: 'vendor-react',
              test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/,
              priority: 40,
            },
            { name: 'vendor-router', test: /[\\/]node_modules[\\/]react-router[\\/]/, priority: 30 },
            { name: 'vendor-ui', test: /[\\/]node_modules[\\/]lucide-react[\\/]/, priority: 30 },
            { name: 'vendor-state', test: /[\\/]node_modules[\\/]zustand[\\/]/, priority: 30 },
            // Scanner/barcode/QR libraries are large (html5-qrcode alone is
            // several hundred KB) and only used by lazy scanner/label/print
            // pages.
            {
              name: 'vendor-scanner',
              test: /[\\/]node_modules[\\/](html5-qrcode|jsbarcode|qrcode\.react)[\\/]/,
              priority: 20,
            },
            // Drag-and-drop is only used by kanban/builder pages.
            { name: 'vendor-dnd', test: /[\\/]node_modules[\\/]@dnd-kit[\\/]/, priority: 20 },
            // The rich text editor and its ProseMirror core: one chunk, for the
            // few pages with an editor.
            {
              name: 'vendor-editor',
              test: /[\\/]node_modules[\\/](@tiptap|prosemirror-[^\\/]+|linkifyjs|orderedmap|rope-sequence|w3c-keyname)[\\/]/,
              priority: 20,
            },
            {
              name: 'vendor',
              test: /[\\/]node_modules[\\/]/,
              tags: ['$initial'],
              priority: 10,
            },
          ],
        },
      },
    },
    chunkSizeWarningLimit: 600, // Warn for chunks > 600KB
    minify: 'esbuild', // Fast minification
  },
  preview: {
    port: 3000,
    host: true,
  },
});
