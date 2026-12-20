import { expect, test, type Page } from '@playwright/test';

import { mockApi } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Installing The Logbook, Chapter 4 — "Manual Docker Setup", on a landscape
 * tablet. The second video of the series; the first
 * (01-install-01-quick-install) covered the hardware, the one-line installer
 * and its profiles, and is not repeated here.
 *
 * Almost all of it happens on a server, so most shots are command cards drawn
 * with page.setContent, with the same helper and styling as the first video:
 * a plain card in the app's light palette with short facts or the exact
 * command. They are not a terminal: no prompt, no output, no logs. Every fact
 * on a card is cited above it, from README.md, .env.example,
 * .env.example.full, the compose files, backend/app/preflight.py,
 * backend/main.py, wiki/Deployment-Docker.md, wiki/Configuration-Environment.md
 * and docs/TROUBLESHOOTING.md. The one app screen is the Welcome page a fresh
 * install shows at its public address, with every API read mocked.
 *
 * Followed as the repository has it, not as the script wrote it:
 * - `.env.example` has about 40 settings and `.env.example.full` nearly 200
 *   (wiki/Deployment-Docker.md:215-216: "About 40", "About 180"; 38 and 195
 *   uncommented assignments by count), not "about thirty" and "over a hundred".
 * - The secrets are generated with the six commands in .env.example's own
 *   STEP 2 (.env.example:10-15), which also cover the three passwords the
 *   script left to "a strong password". Each prints NAME=value, so nothing
 *   generated is shown or read out.
 * - `TZ` does not set "the containers' clock": the only service it reaches is
 *   mysql (docker-compose.yml:24, the one `TZ:` in either compose file).
 * - The production override does not turn TLS on for the database and Redis:
 *   it leaves DB_SSL and REDIS_SSL off and, with SECURITY_REQUIRE_TLS
 *   defaulting to true, refuses to start over the bundled plaintext services
 *   until `.env` records SECURITY_REQUIRE_TLS=false
 *   (docker-compose.prod.yml:57-72, backend/app/core/config.py:778,
 *   wiki/Deployment-Docker.md:190-192).
 * - The manual production steps are the wiki's (wiki/Deployment-Docker.md:
 *   182-198): the production lines in `.env`, COMPOSE_FILE pinned, then
 *   `docker compose up -d --build`. The script's plain `docker compose up -d`
 *   is kept only as the local trial.
 * - The backend runs its migrations itself when it starts (backend/main.py:1551,
 *   wiki/Deployment-Docker.md:205); "give it another thirty seconds" is left
 *   out, since its health check allows an hour (docker-compose.yml:459) and
 *   ClamAV takes a few minutes on first start (wiki/Deployment-Docker.md:279-281).
 * - The health URL check the wiki gives is left out: its host is this
 *   machine's loopback name, which no card here shows.
 * - The scrolling Compose output, the `ls`, the text editor and the failing
 *   preflight run are left out: nothing is shown that was not seen printed,
 *   and the narration says what each step does instead.
 *
 * The public address is https://logbook.example.org, the example
 * wiki/Deployment-Docker.md:188-189 uses itself. No secret value appears
 * anywhere; settings are named, never filled in.
 */

const SCREEN = { width: 1180, height: 820 };

/** wiki/Deployment-Docker.md:188-189. */
const PUBLIC_URL = 'https://logbook.example.org';

/** README.md:159, wiki/Deployment-Docker.md:159. */
const CLONE_URL = 'https://github.com/thegspiro/the-logbook.git';

/** docker-compose.prod.yml:9, .env.example:73, wiki/Configuration-Environment.md:13. */
const PROD_FILES = 'docker compose -f docker-compose.yml -f docker-compose.prod.yml';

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

// ── Why go manual ──

// The same services as the installer: wiki/Deployment-Docker.md:156-205
// ("Install Manually") against the installer's steps, :73-87. The order of
// the steps is this chapter's: docs/youtube-scripts/01-installing-the-logbook.md
// 212-433.
const INTRO: Card = {
  kicker: 'Installing The Logbook',
  title: 'Setting it up by hand',
  rows: [
    { label: '1', text: 'Clone the repository' },
    { label: '2', text: 'Write the settings file, `.env`' },
    { label: '3', text: 'Check the configuration before it starts' },
    { label: '4', text: 'Start the services' },
    { label: '5', text: 'Check they are running' },
  ],
};

// ── Clone the repository ──

// README.md:159-160 and wiki/Deployment-Docker.md:159-160. Everything in the
// one folder: the compose files and .env sit at the repository root.
const CLONE: Card = {
  kicker: 'Clone the repository',
  title: 'Clone the repository',
  code: [`git clone ${CLONE_URL}`, 'cd the-logbook'],
  note: 'Everything The Logbook needs to run lives in this one folder.',
};

// ── The settings file ──

// The two templates and their contents: wiki/Deployment-Docker.md:215-216
// ("About 40 variables", "About 180 variables: adds storage, SSO, SMS, HIPAA
// and security tuning"); 38 and 195 uncommented assignments by count. The
// copy: README.md:161, .env.example:7, wiki/Deployment-Docker.md:161. "Do not
// copy .env.example.full wholesale": wiki/Deployment-Docker.md:218-220.
const TEMPLATES: Card = {
  kicker: 'The settings file',
  title: 'Two templates',
  rows: [
    { label: 'Short', text: '`.env.example`: about 40 settings, enough for most departments' },
    {
      label: 'Full',
      text: '`.env.example.full`: nearly 200, adding single sign-on, text messages, storage and security tuning',
    },
  ],
  code: ['cp .env.example .env'],
  note: 'Bring single settings across from the full template as you need them; never copy it whole.',
};

// .env.example's own STEP 2, lines 10-15, verbatim. The placeholders they
// replace: CHANGE_ME_GENERATE_WITH_STEP_2_ABOVE at .env.example:33-35, 42, 45
// and 60; "Never use these defaults in production", :31. The first three are
// also CLAUDE.md:2132-2134; wiki/Deployment-Docker.md:
// 166-171 gives openssl equivalents.
const SECRETS: Card = {
  kicker: 'The settings file',
  title: 'Generate the secrets',
  code: [
    `python3 -c "import secrets; print('SECRET_KEY=' + secrets.token_urlsafe(64))"`,
    `python3 -c "import secrets; print('ENCRYPTION_KEY=' + secrets.token_hex(32))"`,
    `python3 -c "import secrets; print('ENCRYPTION_SALT=' + secrets.token_hex(16))"`,
    `python3 -c "import secrets; print('MYSQL_ROOT_PASSWORD=' + secrets.token_urlsafe(32))"`,
    `python3 -c "import secrets; print('DB_PASSWORD=' + secrets.token_urlsafe(32))"`,
    `python3 -c "import secrets; print('REDIS_PASSWORD=' + secrets.token_urlsafe(32))"`,
  ],
  note: 'Each prints one line, `NAME=value`. Put it in `.env` in place of that setting’s `CHANGE_ME` placeholder.',
};

// SECRET_KEY is the JWT signing key (CLAUDE.md:2121). The encryption key and
// salt encrypt every stored file and sensitive field, and belong off the
// server (scripts/universal-install.sh:863-867). The passwords:
// .env.example:41-45 (MySQL root and the application user DB_USER) and :60
// (Redis); MYSQL_ROOT_PASSWORD and DB_PASSWORD reach mysql at
// docker-compose.yml:21-23.
const SECRET_NAMES: Card = {
  kicker: 'The settings file',
  title: 'What each secret is for',
  rows: [
    { label: 'Signing', text: '`SECRET_KEY` signs sign-in tokens' },
    { label: 'Encryption', text: '`ENCRYPTION_KEY` and `ENCRYPTION_SALT` encrypt stored files and sensitive fields' },
    { label: 'Database', text: '`MYSQL_ROOT_PASSWORD` for the root user, `DB_PASSWORD` for the app’s own user' },
    { label: 'Cache', text: '`REDIS_PASSWORD`' },
  ],
  note: 'Keep the encryption key and salt safe, somewhere other than this server and its backups.',
};

// The values: wiki/Deployment-Docker.md:188-189. ALLOWED_ORIGINS is the CORS
// list and the Host-header allowlist: wiki/Deployment-Docker.md:110-112 and
// 136-140. FRONTEND_URL and its fallback: .env.example:88-95,
// backend/app/core/config.py:1168-1197 (resolve_frontend_url); production
// refuses with neither: config.py:736-745 (a CRITICAL item, which blocks
// startup per wiki/Configuration-Environment.md:39-43).
const ADDRESS: Card = {
  kicker: 'The settings file',
  title: 'The public address',
  code: [`ALLOWED_ORIGINS=${PUBLIC_URL}`, `FRONTEND_URL=${PUBLIC_URL}`],
  rows: [
    { label: 'Origins', text: 'The backend only answers requests addressed to a host listed here' },
    { label: 'Front end', text: 'Every emailed link is built from it: password resets, ballots, reminders' },
    { label: 'Fallback', text: 'Left at the template default, the first other origin is used' },
    { label: 'Neither', text: 'A production server refuses to start' },
  ],
};

// TZ: .env.example:127; it reaches only mysql, docker-compose.yml:24. The
// department's time zone is set in setup (frontend/src/modules/onboarding/pages/OrganizationSetup.tsx:48, 715)
// and later under Settings → General → Profile, "Name, logo, timezone"
// (frontend/src/pages/SettingsPage.tsx:100-105). No module switches in .env: .env.example:
// 130-133; the switches are Settings → Modules (SettingsPage.tsx:112-117,
// wiki/Configuration-Modules.md:19).
const IN_APP: Card = {
  kicker: 'The settings file',
  title: 'Set in the app instead',
  rows: [
    { label: 'Time zone', text: '`TZ` in `.env` reaches only the database container' },
    { label: 'Department', text: 'Dates use the time zone chosen in setup; later, Settings → General → Profile' },
    { label: 'Modules', text: 'No switches in `.env`; turn them on and off under Settings → Modules' },
  ],
};

// REDIS_REQUIRED: .env.example.full:72-76; default false,
// backend/app/core/config.py:274 and docker-compose.yml:258. True refuses to
// start: backend/main.py:1470-1478 ("refusing to start"); the success line,
// :1483; wiki/Configuration-Environment.md:217.
const CACHE: Card = {
  kicker: 'The settings file',
  title: 'Require the cache (optional)',
  code: ['REDIS_REQUIRED=true'],
  rows: [
    { label: 'Default', text: '`false`: the backend starts without the cache, with caching off' },
    { label: 'true', text: 'The backend refuses to start until the cache answers' },
    { label: 'First', text: 'Check the backend log shows `✓ Redis connected`' },
  ],
};

// ── Production settings ──

// wiki/Deployment-Docker.md:182-193, less the two address lines already set
// above. SECURITY_REQUIRE_TLS: the bundled services do not terminate TLS,
// :190-191; docker-compose.prod.yml:57-72 defaults it to true, and
// backend/app/core/config.py:778 makes the missing TLS CRITICAL when it is.
// COMPOSE_FILE pinned as the installer pins it: .env.example:71-74.
const PRODUCTION: Card = {
  kicker: 'Production settings',
  title: 'Add for production',
  code: [
    'ENVIRONMENT=production',
    'DEBUG=false',
    'ENABLE_DOCS=false',
    'SECURITY_REQUIRE_TLS=false',
    'COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml',
  ],
  rows: [
    { label: 'TLS', text: 'The bundled database and cache do not encrypt; this line records that choice' },
    { label: 'Compose', text: 'Every Compose command in this folder now uses the production override' },
  ],
};

// The development base: docker-compose.prod.yml:4-7 (uvicorn --reload, source
// bind-mount, backend port published) and docker-compose.yml:429-430 (3001),
// :464 (--reload). The override: no --reload, :83-84; ENABLE_DOCS false and
// SECURITY_ENFORCE_HTTPS true, :47-48; backend ports reset, :106, with the
// frontend's nginx forwarding /api (wiki/Deployment-Docker.md:202-203);
// TRUSTED_PROXY_IPS, :49-56; the nightly backup service, :108-112.
const OVERRIDE: Card = {
  kicker: 'Production settings',
  title: 'What the production override does',
  rows: [
    { label: 'Base file', text: 'A development setup: live reload, API docs, backend port 3001 published' },
    { label: 'Turns off', text: 'Live reload and the API docs' },
    { label: 'Enforces', text: 'HTTPS' },
    { label: 'Closes', text: 'The backend port; the front end forwards `/api` to it' },
    { label: 'Trusts', text: 'Your reverse proxy, for real client addresses' },
    { label: 'Adds', text: 'A nightly backup service' },
  ],
};

// ── Check it before you start it ──

// The command and its exit codes: wiki/Configuration-Environment.md:12-21;
// backend/app/preflight.py:16-18 (0 starts, 1 does not, 2 malformed) and its
// returns at :67, :123, :134.
const PREFLIGHT: Card = {
  kicker: 'Check it before you start it',
  title: 'Will it boot?',
  code: [`${PROD_FILES} \\`, '  run --rm --build backend python -m app.preflight'],
  rows: [
    { label: 'Exit 0', text: 'The configuration starts' },
    { label: 'Exit 1', text: 'It does not; the blocking items are listed' },
    { label: 'Exit 2', text: 'A value is malformed' },
  ],
};

// wiki/Configuration-Environment.md:23-32. Blocking checks run only for
// production and staging: backend/app/preflight.py:9-11, and the production
// override fixes ENVIRONMENT=production, docker-compose.prod.yml:45.
const PREFLIGHT_DETAILS: Card = {
  kicker: 'Check it before you start it',
  title: 'Two details that matter',
  rows: [
    {
      label: '--build',
      text: 'Checks the version you are about to deploy; without it, `run` uses the image you already have',
    },
    { label: 'Same files', text: 'Name the Compose files the deployment uses' },
    { label: 'Why', text: 'The blocking checks run only for production; the base file is development' },
  ],
};

// ── Start the services ──

// With COMPOSE_FILE pinned: wiki/Deployment-Docker.md:196-197. The local trial
// without the production lines: README.md:164 and wiki/Deployment-Docker.md:
// 173-176 ("Local trial (development configuration)").
const START: Card = {
  kicker: 'Start the services',
  title: 'Start it',
  code: ['docker compose up -d --build'],
  rows: [
    { label: 'Production', text: 'With `COMPOSE_FILE` pinned, it builds and starts the production stack' },
    { label: 'Local trial', text: 'Without the production lines, it starts the development setup' },
    { label: 'Detached', text: '`-d` runs everything in the background' },
  ],
};

// docker-compose.yml: mysql and redis health checks, :52 and :103; the
// backend waits for both healthy, :444-448; the frontend for a healthy
// backend, :501-503. Migrations at backend start: backend/main.py:1551,
// wiki/Deployment-Docker.md:205. ClamAV has no dependency on it and a
// five-minute start period, :627-661; "a few minutes to become healthy on
// first start", wiki/Deployment-Docker.md:279-281.
const ORDER: Card = {
  kicker: 'Start the services',
  title: 'The start order',
  rows: [
    { label: '1', text: 'The database and the cache, each with a health check' },
    { label: '2', text: 'The backend, once both are healthy; it applies database migrations as it starts' },
    { label: '3', text: 'The front end, once the backend is healthy' },
    { label: 'Alongside', text: 'The malware scanner, which takes a few minutes on its first start' },
  ],
};

// ── Verify the services ──

// docker compose ps: README.md:165, wiki/Deployment-Docker.md:198. ClamAV's
// first start and the retryable 503: wiki/Deployment-Docker.md:279-281;
// signatures kept in clamav_data, docker-compose.yml:652-655.
const VERIFY: Card = {
  kicker: 'Verify the services',
  title: 'Check the containers',
  code: ['docker compose ps'],
  rows: [
    { label: 'Expect', text: 'Every service up, and healthy where it has a health check' },
    { label: 'Scanner', text: 'Can show starting for a few minutes while it downloads virus signatures' },
    { label: 'Until then', text: 'Uploads are refused, and can be retried' },
  ],
};

// The log command: docs/TROUBLESHOOTING.md:9548 (written there with the
// older docker-compose spelling). The expected lines:
// docs/TROUBLESHOOTING.md:8414-8417; the Redis line, backend/main.py:1483.
const LOGS: Card = {
  kicker: 'Verify the services',
  title: 'Read the backend log',
  code: ['docker compose logs --tail=100 backend'],
  rows: [
    { label: 'Ready', text: '`Application startup complete.`' },
    { label: 'Cache', text: '`✓ Redis connected`' },
  ],
};

// README.md:137-139; wiki/Deployment-Docker.md:202-204 ("Put HTTPS in front of
// port 3000"). FRONTEND_PORT=3000, .env.example:102.
const FINISH: Card = {
  kicker: 'Verify the services',
  title: 'Finish the install',
  rows: [
    { label: 'HTTPS', text: 'Put an HTTPS reverse proxy in front of port 3000' },
    { label: 'Open', text: PUBLIC_URL },
  ],
};

const OUTRO: Card = {
  kicker: 'Installing The Logbook',
  title: 'Up next',
  rows: [
    { label: 'Clone', text: 'The repository, and copy `.env.example` to `.env`' },
    { label: 'Fill in', text: 'Your own secrets and your public address' },
    { label: 'Check', text: 'With the preflight command, before starting' },
    { label: 'Start', text: 'With the production override pinned' },
    { label: 'Next', text: 'Notes for a Raspberry Pi, the cloud, and Unraid' },
  ],
};

interface State {
  unexpected: string[];
  unmocked: Set<string>;
}

const state: State = {
  unexpected: [],
  unmocked: new Set(),
};

async function mockFreshInstall(page: Page) {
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
    state.unexpected.push(`${request.method()} ${path}`);
    return json(route, { detail: 'Not in this guide' }, 404);
  });
  // The public API sits outside /api/v1 and the fixtures serve none of it, so
  // any request there is recorded too and answered here, not by the dev proxy.
  await page.route('**/api/public/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET') state.unmocked.add(`GET ${path}`);
    else state.unexpected.push(`${request.method()} ${path}`);
    return json(route, { detail: 'Not in this guide' }, 404);
  });
  // The side navigation asks whether the Hours Board is switched on.
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  // The routes below are registered later, so they win where they overlap.
  // A fresh install: no department yet, so Welcome stays up instead of
  // sending the visitor to sign-in (Welcome.tsx checkOnboardingStatus).
  await page.route('**/api/v1/auth/branding', (route) => json(route, { name: null, logo: null }));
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

test('capture 01-install-02-manual-docker', async ({ page }) => {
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
  await mockFreshInstall(page);

  // Off camera: load the app once, so the cards share its origin, then put
  // the first card up over it.
  await page.goto('/');
  await page.getByRole('main').getByRole('button', { name: 'Get Started', exact: true }).waitFor({ timeout: 15_000 });
  const devOrigin = new URL(page.url()).origin;
  await showCard(page, INTRO);

  await recordShots(page, '01-install-02-manual-docker', async (shot) => {
    // ── Why go manual ──

    await shot('intro', async () => {
      await page.waitForTimeout(1500);
    });

    // ── Clone the repository ──

    await shot('clone', () => showCard(page, CLONE));

    // ── The settings file ──

    await shot('templates', () => showCard(page, TEMPLATES));
    await shot('secrets', () => showCard(page, SECRETS));
    await shot('secret-names', () => showCard(page, SECRET_NAMES));
    await shot('address', () => showCard(page, ADDRESS));
    await shot('in-app', () => showCard(page, IN_APP));
    await shot('cache', () => showCard(page, CACHE));

    // ── Production settings ──

    await shot('production', () => showCard(page, PRODUCTION));
    await shot('override', () => showCard(page, OVERRIDE));

    // ── Check it before you start it ──

    await shot('preflight', () => showCard(page, PREFLIGHT));
    await shot('preflight-details', () => showCard(page, PREFLIGHT_DETAILS));

    // ── Start the services ──

    await shot('start', () => showCard(page, START));
    await shot('order', () => showCard(page, ORDER));

    // ── Verify the services ──

    await shot('verify', () => showCard(page, VERIFY));
    await shot('logs', () => showCard(page, LOGS));

    const main = page.getByRole('main');
    const getStarted = main.getByRole('button', { name: 'Get Started', exact: true });

    await shot(
      'finish',
      () => showCard(page, FINISH),
      // Off camera, once the narration is done: the app loads under the
      // finished card, so the next shot opens on the Welcome page itself.
      async () => {
        await page.goto('/');
        await main.getByRole('heading', { name: 'Welcome to The Logbook', level: 1 }).waitFor({ timeout: 15_000 });
        await expect(getStarted).toBeVisible();
        await settle(page);
        // The title and paragraph fade in over a second (Welcome.tsx).
        await page.waitForTimeout(1500);
      }
    );

    await shot('welcome', async () => {
      await expect(page).toHaveURL(/\/$/);
      await page.waitForTimeout(1500);
      await centre(page, getStarted);
      await getStarted.hover();
      await expect(page.locator('body')).not.toContainText(devOrigin);
    });

    await shot('outro', () => showCard(page, OUTRO));
  });

  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
