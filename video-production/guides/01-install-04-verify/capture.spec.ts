import { expect, test, type Page, type Request, type Route } from '@playwright/test';

import { mockApi } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Installing The Logbook, Chapters 6 and 7 — "Verifying Your Installation"
 * and "What's Next", on a landscape tablet. The fourth and last video of the
 * series: 01-install-01-quick-install covered the hardware, the installer and
 * its profiles; 01-install-02-manual-docker the settings file, preflight,
 * starting the stack, `docker compose ps` and the backend's log;
 * 01-install-03-platforms the Pi, cloud and Unraid notes. None of that is
 * repeated here.
 *
 * Most of it happens on a server, so most shots are command cards drawn with
 * page.setContent, with the same helper and styling as the earlier videos: a
 * plain card in the app's light palette with short facts or the exact text.
 * They are not a terminal: no prompt, no output, no logs beyond the exact
 * messages the code writes. Every fact on a card is cited above it. The two
 * app screens are the Welcome page a fresh install opens on and the sign-in
 * page it sends to once setup is finished, with every API read mocked.
 *
 * Followed as the repository has it, not as the script wrote it:
 * - The address is the public HTTPS one behind a reverse proxy (README.md:
 *   136-139), not `localhost:3000` or a LAN IP on port 3000. Port 3000 is the
 *   frontend's publish (docker-compose.yml:496-497), which the bundled proxy
 *   override removes (docker-compose.proxy.yml:38-39); the backend's 3001 is
 *   removed by the production override (docker-compose.prod.yml:104-108).
 * - `/docs` is not shown. The production override sets ENABLE_DOCS=false
 *   (docker-compose.prod.yml:47-49); the frontend's nginx and the bundled
 *   proxy answer 404 for it (frontend/nginx.conf:203-211, 246-248;
 *   infrastructure/nginx/docker.conf:131-134); and ENABLE_DOCS=true in
 *   production or staging is a CRITICAL finding (backend/app/core/config.py:
 *   834-839) that blocks startup (backend/main.py:1442-1447). The default is
 *   true only for development (config.py:1683-1687, docker-compose.yml:212).
 *   The installer itself prints that the API docs are not published
 *   (scripts/universal-install.sh:848).
 * - `/health` is reached through the public address or port 3000 (the
 *   frontend's nginx proxies it, frontend/nginx.conf:213-225), never on 3001.
 *   "healthy means database and Redis are working" is only half right: once
 *   started it returns just `status` and `ready`; a Redis outage is
 *   `degraded` with HTTP 200 unless REDIS_REQUIRED (backend/main.py:2680-2768,
 *   wiki/Deployment-Production.md:322-333).
 * - Port conflicts: 3002 is published whether or not the website is on
 *   (docker-compose.yml:500, .env.example:108-111); 3001 only without the
 *   production override; with the bundled proxy, 80 and 443
 *   (docker-compose.yml:533-535). MySQL and Redis are not published
 *   (docker-compose.yml:42-45, 94-97).
 * - The backend never logs "waiting for database". It logs
 *   "Database connection attempt N/40..." (backend/app/core/database.py:
 *   120-122), and "Database connected" when through (backend/main.py:1519).
 *   It keeps retrying rather than restarting; it restarts only once it gives
 *   up (database.py:202-204) or refuses its settings (main.py:1442-1447),
 *   under `restart: unless-stopped` (docker-compose.yml:125).
 * - The setup session: the 30-minute idle limit is right
 *   (backend/app/api/v1/onboarding.py:730, 756-759), but closing the browser
 *   does not end the run: finished steps are saved and a new session picks up
 *   from the first step (ExpiredSessionBanner.tsx:36-48,
 *   onboarding.py:1110-1120).
 * - GitHub: the Issues and Discussions URLs are README.md:419-420, shown as
 *   written there.
 *
 * Left out: the Swagger tour (off in production), `/health/detailed` (served
 * only in development, main.py:2771-2783), and the "jump ahead, it's
 * intuitive" aside. Addresses: https://logbook.example.org, the example
 * wiki/Deployment-Production.md:315 uses. No secret value appears anywhere.
 */

const SCREEN = { width: 1180, height: 820 };

/** wiki/Deployment-Production.md:315. */
const PUBLIC_URL = 'https://logbook.example.org';

/** An invented department, for the sign-in page. */
const DEPARTMENT = 'Riverbend Fire Department';

interface Row {
  /** A short label in the left column, when the row has one. */
  label?: string;
  text: string;
}

interface Card {
  /** The section the card belongs to, above its title. */
  kicker: string;
  title: string;
  rows?: Row[];
  /** Exact text for a monospace block, one entry per line. */
  code?: string[];
  /** A short line under the rows. */
  note?: string;
}

const esc = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Inline `code` spans in a row's text, written with backticks. */
const inline = (text: string) => esc(text).replace(/`([^`]+)`/g, '<code class="inline">$1</code>');

function cardHtml(card: Card): string {
  const rows = (card.rows ?? [])
    .map(
      (r) =>
        `<li>${r.label ? `<span class="label">${esc(r.label)}</span>` : '<span class="dot"></span>'}` +
        `<span class="text">${inline(r.text)}</span></li>`
    )
    .join('');
  const code = card.code ? `<pre class="code">${card.code.map(esc).join('\n')}</pre>` : '';
  const note = card.note ? `<p class="note">${inline(card.note)}</p>` : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(card.title)}</title>
<style>
  :root {
    --bg-from: #f1f5f9; --bg-via: #fef2f2; --bg-to: #f1f5f9;
    --surface: #ffffff; --surface-2: #f8fafc; --border: #e2e8f0;
    --text: #0f172a; --text-2: #334155; --muted: #475569; --accent: #991b1b;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { height: 100%; }
  body {
    font-family: Inter, 'DejaVu Sans', system-ui, sans-serif;
    background: linear-gradient(135deg, var(--bg-from), var(--bg-via), var(--bg-to));
    color: var(--text);
    display: flex; align-items: center; justify-content: center;
    padding: 40px;
  }
  .card {
    width: 100%; max-width: 1100px;
    background: var(--surface); border: 1px solid var(--border); border-radius: 16px;
    box-shadow: 0 10px 30px rgba(15, 23, 42, 0.08);
    padding: 44px 48px;
    animation: rise 0.45s ease-out both;
  }
  @keyframes rise { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: none; } }
  .kicker {
    color: var(--accent); font-size: 17px; font-weight: 700; letter-spacing: 0.08em;
    text-transform: uppercase; margin-bottom: 10px;
  }
  h1 { font-size: 42px; font-weight: 700; line-height: 1.15; margin-bottom: 26px; }
  ul { list-style: none; display: grid; gap: 14px; }
  li { display: flex; gap: 18px; align-items: baseline; font-size: 23px; line-height: 1.4; color: var(--text-2); }
  .label { flex: 0 0 190px; font-weight: 700; color: var(--text); }
  .dot { flex: 0 0 10px; height: 10px; border-radius: 50%; background: var(--accent); transform: translateY(-3px); }
  .text { flex: 1; }
  .code {
    margin-top: 24px; padding: 20px 24px;
    background: var(--surface-2); border: 1px solid var(--border); border-left: 5px solid var(--accent);
    border-radius: 10px;
    font-family: 'DejaVu Sans Mono', 'Liberation Mono', monospace; font-size: 16px; line-height: 1.6;
    color: var(--text); white-space: pre; overflow: hidden;
  }
  ul + .code { margin-top: 28px; }
  h1 + .code { margin-top: 0; }
  code.inline {
    font-family: 'DejaVu Sans Mono', 'Liberation Mono', monospace; font-size: 0.86em;
    background: var(--surface-2); border: 1px solid var(--border); border-radius: 6px; padding: 1px 7px;
    color: var(--text); white-space: nowrap;
  }
  .note { margin-top: 24px; font-size: 19px; color: var(--muted); }
</style>
</head>
<body>
  <main class="card">
    <p class="kicker">${esc(card.kicker)}</p>
    <h1>${esc(card.title)}</h1>
    ${rows ? `<ul>${rows}</ul>` : ''}
    ${code}
    ${note}
  </main>
</body>
</html>`;
}

// ── Checking the install ──

// The chapters' parts: docs/youtube-scripts/01-installing-the-logbook.md
// 556-684.
const INTRO: Card = {
  kicker: 'Installing The Logbook',
  title: 'Check your installation',
  rows: [
    { label: '1', text: 'Open it' },
    { label: '2', text: 'The health check' },
    { label: '3', text: 'Three common problems' },
    { label: '4', text: 'What comes next' },
  ],
};

// ── Open it ──

// The public HTTPS address: README.md:136-139 ("Put an HTTPS reverse proxy in
// front of port 3000, then open the public HTTPS address to complete
// onboarding"); the address is FRONTEND_URL in .env
// (wiki/Deployment-Docker.md:188-189). Port 3000 is FRONTEND_PORT's default
// (docker-compose.yml:496-497, .env.example:105). The bundled proxy override
// unpublishes it (docker-compose.proxy.yml:38-39; the installer's own message,
// scripts/universal-install.sh:844-845). The backend port is not published in
// production (docker-compose.prod.yml:104-108; universal-install.sh:848).
const ADDRESS: Card = {
  kicker: 'Open it',
  title: 'Open the public address',
  rows: [
    { label: 'Open', text: PUBLIC_URL },
    { label: 'Set in .env', text: '`FRONTEND_URL`, as in the earlier videos' },
    { label: 'Port 3000', text: 'Where your reverse proxy forwards to; not for members' },
    { label: 'Bundled proxy', text: 'Port 3000 is not published at all' },
    { label: 'Port 3001', text: 'The application server: not published in production' },
  ],
};

// ── The health check ──

// ENABLE_DOCS: "false" in docker-compose.prod.yml:47-49. /docs, /redoc and
// /openapi.json answer 404 at the frontend's nginx (frontend/nginx.conf:
// 203-211, 246-248) and the bundled proxy (infrastructure/nginx/docker.conf:
// 131-134). ENABLE_DOCS on in production or staging is CRITICAL
// (backend/app/core/config.py:834-839), and a CRITICAL finding blocks startup
// there (backend/main.py:1442-1447). The default, true, is for development
// (config.py:1683-1687; docker-compose.yml:212), where the docs are on the
// published backend port (wiki/Deployment-Docker.md:179-180).
const DOCS: Card = {
  kicker: 'The health check',
  title: 'API documentation is off',
  rows: [
    { label: 'Production', text: 'The override sets `ENABLE_DOCS` to `false`' },
    { label: 'Web server', text: 'Answers 404 for `/docs`, `/redoc` and `/openapi.json`' },
    { label: 'Switched on', text: 'A production server refuses to start' },
    { label: 'Development', text: 'On by default, for a local trial only' },
  ],
};

// The command: wiki/Deployment-Production.md:315. On the server itself:
// wiki/Deployment-Docker.md:199 (port 3000; the backend answers a localhost
// Host header as well as ALLOWED_ORIGINS, :111-112). The frontend's nginx
// passes /health to the backend: frontend/nginx.conf:213-225,
// wiki/Deployment-Docker.md:202-203.
const HEALTH: Card = {
  kicker: 'The health check',
  title: 'Ask for /health',
  code: [`curl -s ${PUBLIC_URL}/health`],
  rows: [
    { label: 'Or', text: 'On the server itself, the same path on port 3000' },
    { label: 'Answered by', text: 'The application server, through the web server' },
  ],
};

// The body once started: backend/main.py:2748-2751 (status, ready); the
// example answer, wiki/Deployment-Production.md:315. The states:
// main.py:2694-2746 — a startup or schema error is unhealthy (:2700-2704), a
// database error is unhealthy (:2717-2720) and, once started, so is a
// database that is not connected (:2742-2746); Redis down is degraded unless
// REDIS_REQUIRED (:2733-2746; default false, config.py:274). HTTP 503 only for
// unhealthy (:2766). Also wiki/Deployment-Production.md:322-325.
const HEALTH_FIELDS: Card = {
  kicker: 'The health check',
  title: 'What it answers',
  code: ['{"status":"healthy","ready":true}'],
  rows: [
    { label: 'healthy', text: 'HTTP 200' },
    { label: 'degraded', text: 'HTTP 200: the cache is down, and the app runs without it' },
    { label: 'unhealthy', text: 'HTTP 503: a startup failure, or the database unreachable' },
    { label: 'ready', text: '`true` once startup has finished and nothing is unhealthy' },
  ],
};

// Startup-only fields: backend/main.py:2753-2764 (version, startup, checks
// with database and redis). Nothing more once started, by design:
// main.py:2753-2755, wiki/Deployment-Production.md:328-330. "Point an uptime
// monitor at it and alert on anything but 200": :326-327.
const HEALTH_STARTUP: Card = {
  kicker: 'The health check',
  title: 'While it starts',
  rows: [
    { label: 'Also reports', text: '`version`, `startup` (the phase) and `checks` for database and cache' },
    { label: 'Once started', text: 'Only `status` and `ready`, even when a service fails' },
    { label: 'Monitor it', text: 'Point an uptime monitor at it; alert on anything but 200' },
  ],
};

// The container healthcheck accepts 200 or 503: docker-compose.yml:449-455.
// So `docker compose ps` can show the backend healthy while /health reports
// unhealthy: wiki/Deployment-Production.md:330-333.
const HEALTH_DOCKER: Card = {
  kicker: 'The health check',
  title: 'Healthy in Docker is not enough',
  rows: [
    { label: 'Docker asks', text: 'Does the process answer? 200 and 503 both count' },
    { label: 'So', text: '`docker compose ps` can say healthy while `/health` says unhealthy' },
    { label: 'Trust', text: '`/health`' },
  ],
};

// ── Common problems ──

// Port 3000 and 3002: docker-compose.yml:496-500; the variables and defaults,
// .env.example:105 and :108-111 ("It answers 404 until the website is
// switched on in Administration", so the port is published regardless).
const PORTS: Card = {
  kicker: 'Common problems · 1 of 3',
  title: 'A port is already in use',
  rows: [
    { label: '3000', text: 'The web interface: `FRONTEND_PORT`' },
    { label: '3002', text: 'The public website, published even while it is off: `PUBLIC_SITE_PORT`' },
    { label: 'Fix', text: 'Change the port in `.env`, then point your proxy at the new one' },
  ],
  code: ['docker compose up -d'],
};

// 3001: docker-compose.yml:429-430 (BACKEND_PORT), removed by
// docker-compose.prod.yml:104-108. The bundled proxy's 80 and 443:
// docker-compose.yml:533-535 (NGINX_HTTP_PORT, NGINX_HTTPS_PORT), started by
// docker-compose.proxy.yml:35-36. MySQL and Redis unpublished:
// docker-compose.yml:42-45 and :94-97.
const PORTS_MORE: Card = {
  kicker: 'Common problems · 1 of 3',
  title: 'The other ports',
  rows: [
    { label: '3001', text: 'The application server: only without the production override (`BACKEND_PORT`)' },
    { label: '80 and 443', text: 'Only with the bundled proxy (`NGINX_HTTP_PORT`, `NGINX_HTTPS_PORT`)' },
    { label: 'Database, cache', text: 'Not published, so they cannot clash' },
  ],
};

// The log command: wiki/Deployment-Production.md:318 (the same one
// 01-install-02 showed). The messages: "Connecting to database..."
// backend/main.py:1517; "Database connection attempt {n}/{retries}..."
// backend/app/core/database.py:120-122. 40 retries, 2 s doubling to a 15 s
// cap: docker-compose.yml:249-251, config.py:188-196 ("supports ~10min cold
// MySQL init"); docs/TROUBLESHOOTING.md:6592-6612 calls this normal on a
// first start.
const WAITING: Card = {
  kicker: 'Common problems · 2 of 3',
  title: 'Stuck, or restarting',
  code: ['docker compose logs --tail=100 backend'],
  rows: [
    { label: 'Logs', text: '`Database connection attempt 1/40...`, counting up' },
    { label: 'For', text: 'About ten minutes, while the database gets ready' },
    { label: 'First start', text: 'Normal: the database takes longest the first time' },
  ],
};

// "Database connected": backend/main.py:1519. All attempts failed:
// "Database connection failed after 40 attempts", database.py:202-204, then
// a ConnectionError (:212-217) ends startup and `restart: unless-stopped`
// (docker-compose.yml:125) restarts it. The database service is `mysql`
// (docker-compose.yml:3). Refused settings: "SECURITY FAILURE: Cannot start
// in production with insecure defaults." backend/main.py:1442-1447, with the
// settings named above it (:1438-1440).
const GAVE_UP: Card = {
  kicker: 'Common problems · 2 of 3',
  title: 'What the log tells you',
  rows: [
    { label: 'Through', text: '`Database connected`' },
    { label: 'Gave up', text: '`Database connection failed after 40 attempts`' },
    { label: 'Refused', text: '`SECURITY FAILURE: Cannot start in production with insecure defaults.`' },
  ],
  code: ['docker compose logs --tail=100 mysql'],
  note: 'After a give-up, read the database container’s log next.',
};

// The command: docs/DEPLOYMENT.md:724-726 ("Fix Docker permissions ... Log
// out and back in"); the installer runs the same when it installs Docker
// (scripts/universal-install.sh:370, 383, 405) and prints "You may need to log
// out and back in for Docker group changes" (:869-871).
const DOCKER_GROUP: Card = {
  kicker: 'Common problems · 3 of 3',
  title: 'Permission denied',
  code: ['sudo usermod -aG docker $USER'],
  rows: [
    { label: 'Then', text: 'Log out and back in: the group applies to a new login' },
    { label: 'Installer', text: 'Adds you when it installs Docker; log out and in all the same' },
  ],
};

// ── What's next ──

// The session id is tab-scoped sessionStorage
// (frontend/src/modules/onboarding/services/api-client.ts:132, 172), so a
// second tab sends none and is given a new session
// (backend/app/api/v1/onboarding.py:1130-1160). 30 idle minutes, sliding:
// onboarding.py:730, 756-759; 24-hour ceiling: :737. Closing the browser or 30
// idle minutes ends it; finished steps are saved; start from the first step:
// frontend/src/modules/onboarding/components/ExpiredSessionBanner.tsx:36-48.
const SETUP_SESSION: Card = {
  kicker: 'What’s next',
  title: 'Before you begin setup',
  rows: [
    { label: 'One tab', text: 'A second tab starts a separate session' },
    { label: 'Ends', text: 'When the browser closes, or after 30 minutes idle' },
    { label: 'Saved', text: 'Finished steps; start again from the first step to carry on' },
  ],
};

// docs/TROUBLESHOOTING.md:5 ("the troubleshooting guide for The Logbook —
// every module, plus deployment, build, migration and CI issues"), its
// Container & Docker Diagnostics section at :9294 (README.md:366-368). The
// GitHub links: README.md:419-420.
const HELP: Card = {
  kicker: 'What’s next',
  title: 'Getting help',
  rows: [
    { label: 'Guide', text: '`docs/TROUBLESHOOTING.md`: every module, deployment, builds and migrations' },
    { label: 'Docker', text: 'Its Container & Docker Diagnostics section' },
    { label: 'Questions', text: 'github.com/thegspiro/the-logbook/discussions' },
    { label: 'Bugs', text: 'github.com/thegspiro/the-logbook/issues' },
  ],
};

// The next series' first video: video-production/guides/
// 02-setup-01-organization (Welcome, "What setup will ask for", Organization
// Setup and the System Owner account).
const OUTRO: Card = {
  kicker: 'Installing The Logbook',
  title: 'Up next',
  rows: [
    { label: 'Open', text: 'Your public HTTPS address' },
    { label: 'Check', text: '`/health`: healthy, and ready' },
    { label: 'Read', text: 'The application server’s log when something is wrong' },
    { label: 'Next', text: 'First-Time Setup: your organization and administrator' },
  ],
};

interface State {
  /** Whether /auth/branding answers with a department, as after setup has begun. */
  branded: boolean;
  unexpected: string[];
  unmocked: Set<string>;
}

const state: State = {
  branded: false,
  unexpected: [],
  unmocked: new Set(),
};

/** A write this capture does not make: recorded, refused, and failed at the end. */
const refuse = (route: Route, request: Request, path: string) => {
  state.unexpected.push(`${request.method()} ${path}`);
  return json(route, { detail: 'Not in this guide' }, 404);
};

async function mockInstall(page: Page) {
  // The E2E fixtures first, serving empty collections.
  await mockApi(page, { empty: true });
  // Every request that reaches here was answered by no route of this guide's:
  // a read is recorded and a write refused, and either fails the run.
  await page.route('**/api/v1/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, '');
    if (request.method() === 'GET') {
      state.unmocked.add(`GET ${path}`);
      return route.fallback();
    }
    return refuse(route, request, path);
  });
  // The public API sits outside /api/v1 and the fixtures serve none of it.
  await page.route('**/api/public/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET') state.unmocked.add(`GET ${path}`);
    else state.unexpected.push(`${request.method()} ${path}`);
    return json(route, { detail: 'Not in this guide' }, 404);
  });
  // The routes below are registered later, so they win where they overlap.
  // A fresh install has no department, so Welcome stays up; once one exists,
  // Welcome sends the visitor to sign-in (Welcome.tsx:18-29). The shape is
  // backend/app/api/v1/endpoints/auth.py:303-318.
  await page.route('**/api/v1/auth/branding', (route) =>
    json(route, { name: state.branded ? DEPARTMENT : null, logo: null, navigation_layout: 'left' })
  );
  // The sign-in page sends an unfinished setup back to the wizard
  // (LoginPage.tsx:113-131), so it renders only once setup is complete.
  await page.route('**/api/v1/onboarding/status', (route) =>
    json(route, {
      needs_onboarding: false,
      is_completed: true,
      current_step: 12,
      total_steps: 12,
      steps_completed: {},
      organization_name: DEPARTMENT,
    })
  );
  // No outside sign-in provider: the form alone (LoginPage.tsx:184-191).
  await page.route('**/api/v1/auth/oauth-config', (route) =>
    json(route, { googleEnabled: false, microsoftEnabled: false, authentikEnabled: false })
  );
}

/** Put a card on screen and wait for its entry animation to finish. */
async function showCard(page: Page, card: Card) {
  await page.setContent(cardHtml(card));
  await page.evaluate(() => document.fonts.ready);
  await expect(page.getByRole('heading', { name: card.title, level: 1, exact: true })).toBeVisible();
  // A command cut off at the card's edge would show the viewer a wrong one.
  const clipped = await page
    .locator('pre.code')
    .evaluateAll((blocks) => blocks.filter((b) => b.scrollWidth > b.clientWidth).map((b) => b.textContent ?? ''));
  expect(clipped).toEqual([]);
  // A card taller than the screen would hide its last rows.
  const overflow = await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight);
  expect(overflow).toBe(false);
  await page.waitForTimeout(600);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 01-install-04-verify', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/')) console.log('REQ', r.method(), r.url().replace(/^.*?\/api\//, '/api/'));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await mockInstall(page);

  const main = page.getByRole('main');
  const getStarted = main.getByRole('button', { name: 'Get Started', exact: true });

  // Off camera: load the app once, so the cards share its origin, then put
  // the first card up over it.
  await page.goto('/');
  await getStarted.waitFor({ timeout: 15_000 });
  const devOrigin = new URL(page.url()).origin;
  await showCard(page, INTRO);

  await recordShots(page, '01-install-04-verify', async (shot) => {
    // ── Checking the install ──

    await shot('intro', async () => {
      await page.waitForTimeout(1500);
    });

    // ── Open it ──

    await shot(
      'address',
      () => showCard(page, ADDRESS),
      // Off camera, once the narration is done: the app loads under the
      // finished card, so the next shot opens on the Welcome page itself.
      async () => {
        await page.goto('/');
        await main.getByRole('heading', { name: 'Welcome to The Logbook', level: 1 }).waitFor({ timeout: 15_000 });
        await expect(getStarted).toBeVisible();
        await settle(page);
        // The title and paragraph fade in over a second (Welcome.tsx:41-58).
        await page.waitForTimeout(1500);
      }
    );

    await shot(
      'welcome',
      async () => {
        await expect(page).toHaveURL(/\/$/);
        await page.waitForTimeout(2000);
        await centre(page, getStarted);
        await getStarted.hover();
        await expect(page.locator('body')).not.toContainText(devOrigin);
      },
      // Off camera: setup is finished, so the same address sends the visitor
      // to sign-in (Welcome.tsx:23-29), which stays up because onboarding
      // reports complete (LoginPage.tsx:113-131).
      async () => {
        state.branded = true;
        await page.goto('/');
        await expect(page).toHaveURL(/\/login$/, { timeout: 15_000 });
        await main.getByRole('heading', { name: `Sign in to ${DEPARTMENT}`, level: 1, exact: true }).waitFor({
          timeout: 15_000,
        });
        await settle(page);
      }
    );

    await shot('sign-in', async () => {
      await page.waitForTimeout(1500);
      await expect(page.locator('body')).not.toContainText(devOrigin);
    });

    // ── The health check ──

    await shot('docs', () => showCard(page, DOCS));
    await shot('health', () => showCard(page, HEALTH));
    await shot('health-fields', () => showCard(page, HEALTH_FIELDS));
    await shot('health-startup', () => showCard(page, HEALTH_STARTUP));
    await shot('health-docker', () => showCard(page, HEALTH_DOCKER));

    // ── Common problems ──

    await shot('ports', () => showCard(page, PORTS));
    await shot('ports-more', () => showCard(page, PORTS_MORE));
    await shot('waiting', () => showCard(page, WAITING));
    await shot('gave-up', () => showCard(page, GAVE_UP));
    await shot('docker-group', () => showCard(page, DOCKER_GROUP));

    // ── What's next ──

    await shot('setup-session', () => showCard(page, SETUP_SESSION));
    await shot('help', () => showCard(page, HELP));
    await shot('outro', () => showCard(page, OUTRO));
  });

  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
