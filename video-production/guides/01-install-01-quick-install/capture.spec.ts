import { expect, test, type Page } from '@playwright/test';

import { mockApi } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Installing The Logbook, Chapters 1 to 3 — "Introduction", "Prerequisites"
 * and "One-Line Install" (with its "Choosing a Profile" section), on a
 * landscape tablet. The first video of the series.
 *
 * Almost all of it happens on a server, not in the app, so most shots are
 * command cards drawn with page.setContent: a plain card in the app's light
 * palette with short facts or the exact command. They are not a terminal: no
 * prompt, no output, no logs. Every fact on a card is cited above it, from
 * the installer itself (scripts/universal-install.sh), README.md, the
 * compose files, docs/DEPLOYMENT.md and the wiki. The one app screen is the
 * Welcome page a fresh install shows at its public address, with every API
 * read mocked.
 *
 * Followed as the repository has it, not as the script wrote it:
 * - There is no 1–2 GB tier. Every install runs ClamAV, which needs 1.5–3 GB
 *   on its own; the documented floor is 4 GB (wiki/Deployment-Docker.md:16,
 *   wiki/Installation.md:37, README.md:144).
 * - A Raspberry Pi needs 4 GB or more as well, and 32-bit ARM fails because
 *   the ClamAV image is not published for it, not because of the database
 *   (wiki/Deployment-Docker.md:374-376).
 * - The installer installs Docker and Git itself when they are missing
 *   (scripts/universal-install.sh:422-450, 452-478), so "you need exactly two
 *   things" is softened to what it checks for.
 * - `--profile minimal` does not reduce any memory limit: it writes
 *   MYSQL_BUFFER_POOL_SIZE 128M, REDIS_MAXMEMORY 64mb and BACKEND_WORKERS 1
 *   to .env (scripts/universal-install.sh:549-555), which only
 *   docker-compose.arm.yml reads (two of them, lines 22 and 24), and the
 *   installer never applies docker-compose.minimal.yml
 *   (wiki/Deployment-Docker.md:98-102, README.md:146-147). The script's
 *   "Redis gets 96 instead of 128" is the minimal override's container limit
 *   (docker-compose.minimal.yml:59), which this installer does not use.
 * - The installer does not set up HTTPS; the install is finished behind a
 *   reverse proxy on port 3000 (README.md:137-140).
 * - The scrolling install output, its log lines and the fast-forwarded image
 *   pulls are left out: nothing is shown that the installer was not seen to
 *   print, and the narration says what each step does instead.
 *
 * The public address on every card is https://logbook.example.org, the
 * example the installer and README use themselves. The download URL is the
 * one in README.md:134 and in the installer's own usage comment
 * (scripts/universal-install.sh:9-10). No secret value appears anywhere;
 * settings are named, never filled in.
 */

const SCREEN = { width: 1180, height: 820 };

/** The installer's own example address (scripts/universal-install.sh:11, 904). */
const PUBLIC_URL = 'https://logbook.example.org';

/** README.md:134; the installer's usage comment, scripts/universal-install.sh:9-10. */
const INSTALLER_URL = 'https://raw.githubusercontent.com/thegspiro/the-logbook/main/scripts/universal-install.sh';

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

// ── Introduction ──

// The modules: README.md's Core Modules table (22-30: documents, scheduling,
// members) and Modules sections (34 events, 46 training, 84 elections);
// "free and open source" is the MIT licence in LICENSE:1. The intranet for
// fire departments and emergency services: README.md:8. Own hardware or a
// cloud VM: README.md:173-190 (Raspberry Pi; AWS / Azure / GCP).
const INTRO: Card = {
  kicker: 'Installing The Logbook',
  title: 'One intranet for your department',
  rows: [
    { text: 'Events, training records, scheduling, members, elections and documents' },
    { text: 'Built for fire departments and emergency services' },
    { text: 'Free and open source, under the MIT licence' },
    { text: 'Runs on a server you choose: a machine you own or a cloud VM' },
  ],
};

// wiki/Installation.md:3-6: "a React frontend served by nginx, a FastAPI
// backend, MySQL 8.0, Redis 7, the ClamAV malware scanner and, in production,
// a nightly backup sidecar". The images: docker-compose.yml:4 (mysql:8.0),
// :69 (redis:7-alpine), :633 (clamav/clamav-debian).
const STACK: Card = {
  kicker: 'Introduction',
  title: 'What runs',
  rows: [
    { label: 'Frontend', text: 'React, served by nginx' },
    { label: 'Backend', text: 'Python, FastAPI' },
    { label: 'Database', text: 'MySQL 8.0' },
    { label: 'Cache', text: 'Redis 7' },
    { label: 'Scanner', text: 'ClamAV checks every uploaded file' },
    { label: 'Backups', text: 'A nightly backup service, in production' },
  ],
  note: 'Docker Compose runs all of it.',
};

// The later chapters of docs/youtube-scripts/01-installing-the-logbook.md:
// CHAPTER 4 Manual Docker Setup (line 212), 5 Platform-Specific Notes (434),
// 6 Verifying Your Installation (556), 7 What's Next (640).
const SERIES: Card = {
  kicker: 'Installing The Logbook',
  title: 'In this series',
  rows: [
    { label: 'This video', text: 'What you need, the one-line installer, and choosing a profile' },
    { label: 'Next', text: 'Setting it up by hand with Docker' },
    { label: 'Later', text: 'Platform notes, verifying the install, and what comes next' },
  ],
};

// ── What you need ──

// Memory: wiki/Deployment-Docker.md:16 ("4 GB RAM; the floor is set by
// ClamAV"), wiki/Installation.md:37, README.md:144. ClamAV's 1.5–3 GB:
// scripts/universal-install.sh:23-24 and 305-306, wiki/Deployment-Docker.md:356.
// Cores and storage: docs/DEPLOYMENT.md:70-72 (minimum) and 77-79 (recommended).
const HARDWARE: Card = {
  kicker: 'What you need',
  title: 'Hardware',
  rows: [
    { label: 'Memory', text: '4 GB at least' },
    { label: 'Scanner', text: 'ClamAV runs on every install and needs 1.5–3 GB by itself' },
    { label: 'Minimum', text: '2 CPU cores, 4 GB RAM, 20 GB storage' },
    { label: 'Production', text: '4+ cores, 8+ GB RAM, 50+ GB SSD recommended' },
  ],
};

// wiki/Deployment-Docker.md:374-376 ("a Pi 4 or 5 with 4 GB or more, a
// 64-bit OS and, ideally, a USB 3 SSD instead of the SD card ... the ClamAV
// image is not published for 32-bit ARM"); README.md:177;
// wiki/Deployment-Docker.md:53 ("The stack does not support 32-bit ARM").
const PI: Card = {
  kicker: 'What you need',
  title: 'Raspberry Pi',
  rows: [
    { label: 'Board', text: 'Raspberry Pi 4 or 5, with 4 GB of RAM or more' },
    { label: 'System', text: '64-bit Raspberry Pi OS (ARM64)' },
    { label: 'Not 32-bit', text: 'The ClamAV image is not published for 32-bit ARM' },
    { label: 'Storage', text: 'Ideally a USB 3 SSD instead of the SD card' },
  ],
};

// Docker 20.10+: docs/DEPLOYMENT.md:86. Compose v2.24.4+ and the reason:
// wiki/Deployment-Docker.md:12-15 ("The production override uses `!override`
// and `!reset`, which older Compose rejects"), README.md:151,
// docs/DEPLOYMENT.md:87-88. The commands: `docker compose version` is named
// in wiki/Deployment-Docker.md:13 and run by the installer
// (scripts/universal-install.sh:423); `docker --version` likewise (:424).
const SOFTWARE: Card = {
  kicker: 'What you need',
  title: 'Software',
  rows: [
    { label: 'Docker', text: 'Docker Engine 20.10 or newer' },
    { label: 'Compose', text: 'The Compose plugin, v2.24.4 or newer' },
    { label: 'Why', text: 'The production override uses `!override` and `!reset`, which older Compose rejects' },
  ],
  code: ['docker --version', 'docker compose version'],
};

// curl or wget: scripts/universal-install.sh:329-333. Git installed when
// missing: :336-339 and install_git, :452-478. Docker and the Compose plugin
// installed when `docker compose` is missing: install_docker, :422-450 (apt,
// dnf, apk or pacman per family, :348-408); on macOS Homebrew's Docker
// Desktop, :410-420, and wiki/Deployment-Docker.md:73-74 ("start it, then
// re-run"). `--no-docker`: :943-946 and the help, :890.
const MISSING: Card = {
  kicker: 'What you need',
  title: 'If something is missing',
  rows: [
    { label: 'To start', text: 'curl or wget' },
    { label: 'Linux', text: 'Installs Docker, the Compose plugin and Git with the system’s package manager' },
    { label: 'Mac', text: 'Installs Docker Desktop with Homebrew: start it, then run the installer again' },
    { label: 'Skip it', text: '`--no-docker` leaves Docker installation to you' },
  ],
};

// wiki/Deployment-Docker.md:51-53 ("Debian/Ubuntu/Raspberry Pi OS,
// Fedora/RHEL/Rocky/Alma/Amazon Linux, Alpine, Arch, macOS and WSL2, on
// x86_64 or ARM64"); detect_os, scripts/universal-install.sh:228-262;
// "macOS: Intel and Apple Silicon", :920.
const PLATFORMS: Card = {
  kicker: 'What you need',
  title: 'Where the installer runs',
  rows: [
    { label: 'Linux', text: 'Debian, Ubuntu, Raspberry Pi OS, Fedora, RHEL, Rocky, Alma, Amazon Linux, Alpine, Arch' },
    { label: 'Mac', text: 'macOS, Intel or Apple silicon' },
    { label: 'Windows', text: 'WSL2 (Windows Subsystem for Linux)' },
    { label: 'Processor', text: '64-bit: x86_64 or ARM64' },
  ],
};

// ── The one-line install ──

// The command: README.md:134, wiki/Installation.md:54-55 and the installer's
// usage comment, scripts/universal-install.sh:9-10. Line breaks added at the
// spaces, with a backslash, as wiki/Installation.md:54 does. Run "from an
// empty directory or an existing Logbook checkout": README.md:130-131,
// wiki/Deployment-Docker.md:65; the default directory is the current one,
// scripts/universal-install.sh:44.
const COMMAND: Card = {
  kicker: 'The one-line install',
  title: 'Run the installer',
  code: ['curl -sSL \\', `  ${INSTALLER_URL} \\`, `  | bash -s -- --public-url ${PUBLIC_URL}`],
  note: 'Run it from an empty folder. Use the address your members will open in place of the example.',
};

// Required, and checked before anything is installed: require_public_url
// and main(), scripts/universal-install.sh:117-131 and 975-980. http:// or
// https:// only: :90-96. An address only this machine can reach is refused:
// frontend_url_is_loopback and :104-108. Written to FRONTEND_URL and its
// origin to ALLOWED_ORIGINS: :643-646. Emailed links built from it: :45-46,
// :644-645 ("password resets, ballots, reminders"). Also LOGBOOK_PUBLIC_URL:
// :51 and the help, :897.
const PUBLIC_ADDRESS: Card = {
  kicker: 'The one-line install',
  title: 'The public address',
  code: [`--public-url ${PUBLIC_URL}`],
  rows: [
    { label: 'Used for', text: 'Every emailed link: password resets, ballots, reminders' },
    { label: 'Written to', text: '`FRONTEND_URL`, and its origin to `ALLOWED_ORIGINS`, in `.env`' },
    { label: 'Format', text: 'Starts with `http://` or `https://`' },
    { label: 'Left off', text: 'The installer stops before installing anything' },
    { label: 'Refused', text: 'An address only this machine can reach' },
  ],
};

// main(), scripts/universal-install.sh:973-1006, in order: detect_os,
// detect_architecture, detect_memory (:228-323); install_docker and
// install_git (:422-479); clone_or_update_repo (:774-784); create_env_file
// with generate_secrets (:484-501) and chmod 600 (:677); start_services
// (:787-800, `build` then `up -d`); wait_for_services (:802-826, the backend's
// /health); run_migrations (:828-835, `alembic upgrade head`). The same list:
// wiki/Deployment-Docker.md:73-87.
const STEPS: Card = {
  kicker: 'The one-line install',
  title: 'What the installer does',
  rows: [
    { label: '1', text: 'Checks the operating system, processor and memory' },
    { label: '2', text: 'Installs Docker and Git if they are missing' },
    { label: '3', text: 'Clones the repository into the folder, or updates a checkout already there' },
    { label: '4', text: 'Writes `.env` with generated keys and passwords, readable by its owner only' },
    { label: '5', text: 'Builds and starts the production stack' },
    { label: '6', text: 'Waits for the backend, then runs the database migrations' },
  ],
};

// Several minutes, the first build and ClamAV's first signature download:
// wiki/Deployment-Docker.md:115-117, which also names `docker compose ps`.
// The message and `docker compose logs -f`: scripts/universal-install.sh:824.
const FIRST_RUN: Card = {
  kicker: 'The one-line install',
  title: 'The first run',
  rows: [
    { label: 'Takes', text: 'Several minutes: the first build, and ClamAV’s first signature download' },
    { label: 'If it ends', text: 'with “Services may still be starting”, wait, then check:' },
  ],
  code: ['docker compose ps', 'docker compose logs -f'],
};

// print_success_message, scripts/universal-install.sh:862-867: "Every stored
// file and sensitive field is encrypted with ENCRYPTION_KEY and
// ENCRYPTION_SALT ... Copy both to a password manager or a sealed record,
// somewhere other than this server and its backups. Lose them and no backup
// can be read ... Setup asks you to confirm this."
const KEYS: Card = {
  kicker: 'The one-line install',
  title: 'Save the encryption key',
  rows: [
    { label: 'In .env', text: '`ENCRYPTION_KEY` and `ENCRYPTION_SALT`' },
    { label: 'Copy both', text: 'To a password manager or a sealed record' },
    { label: 'Not here', text: 'Somewhere other than this server and its backups' },
    { label: 'Lose them', text: 'And no backup can be read' },
  ],
  note: 'Setup asks you to confirm this.',
};

// README.md:137-140 ("The installer does not set up HTTPS for you. Put an
// HTTPS reverse proxy in front of port 3000, then open the public HTTPS
// address to complete onboarding"); FRONTEND_PORT=3000,
// scripts/universal-install.sh:647; production logins need HTTPS,
// wiki/Installation.md:44; the docker group, scripts/universal-install.sh:
// 869-871 and wiki/Deployment-Docker.md:113.
const FINISH: Card = {
  kicker: 'The one-line install',
  title: 'Finish the install',
  rows: [
    { label: 'HTTPS', text: 'The installer does not set it up, and production sign-ins need it' },
    { label: 'Proxy', text: 'Put an HTTPS reverse proxy in front of port 3000' },
    { label: 'Open', text: PUBLIC_URL },
    { label: 'Docker group', text: 'Log out and back in if the installer added you to it' },
  ],
};

// ── Choosing a profile ──

// --profile and its four values: scripts/universal-install.sh:16-19 and the
// help, :883-887; standard is the default, :41. auto's thresholds: :314-322,
// wiki/Deployment-Docker.md:96. The command: the README.md:134 one with the
// flag the help's example adds, :907.
const PROFILES: Card = {
  kicker: 'Choosing a profile',
  title: 'Choose a profile',
  code: ['curl -sSL \\', `  ${INSTALLER_URL} \\`, `  | bash -s -- --public-url ${PUBLIC_URL} --profile minimal`],
  rows: [
    { label: 'standard', text: 'The default' },
    { label: 'minimal', text: 'Smaller tuning values' },
    { label: 'full', text: 'Larger values, and two extra services' },
    { label: 'auto', text: 'By memory: under 2 GB minimal, under 6 GB standard, otherwise full' },
  ],
};

// The values: scripts/universal-install.sh:549-561, written to .env at :597-598,
// :606 and :615. Their only reader is docker-compose.arm.yml:22 and :24
// (MYSQL_MAX_CONNECTIONS, MYSQL_BUFFER_POOL_SIZE); REDIS_MAXMEMORY and
// BACKEND_WORKERS are read nowhere in the repository. The installer runs
// docker-compose.yml with docker-compose.prod.yml only (:60-61) and never
// docker-compose.minimal.yml: wiki/Deployment-Docker.md:98-102,
// README.md:146-147. So the memory limits are standard's, and the 4 GB
// floor holds (wiki/Deployment-Docker.md:16). Adding the override by hand
// through COMPOSE_FILE, with ClamAV unchanged and at least 3 GB in total:
// wiki/Deployment-Docker.md:356-363.
const MINIMAL: Card = {
  kicker: 'Choosing a profile',
  title: 'What minimal changes',
  rows: [
    { label: 'Writes', text: 'Smaller values to `.env`: database buffer 128M, cache 64mb, 1 backend worker' },
    { label: 'Standard', text: '256M, 128mb and 2 workers' },
    { label: 'But', text: 'The production stack does not read them, and `docker-compose.minimal.yml` is not applied' },
    { label: 'So', text: 'It needs the same memory as standard: 4 GB' },
    {
      label: 'Smaller host',
      text: 'Add `docker-compose.minimal.yml` to `COMPOSE_FILE` yourself: then at least 3 GB, as ClamAV is unchanged',
    },
  ],
};

// The values: scripts/universal-install.sh:562-567. The extra services:
// COMPOSE_PROFILES, :750-754; docker-compose.yml:586-587 (elasticsearch,
// with-search) and :617-618 (minio, with-s3). Neither is needed: every other
// profile runs without them, and the backend has no Elasticsearch code.
const FULL: Card = {
  kicker: 'Choosing a profile',
  title: 'What full adds',
  rows: [
    { label: 'Writes', text: 'Larger values: database buffer 512M, cache 256mb, 4 backend workers' },
    { label: 'Starts', text: 'Elasticsearch (`with-search`) and MinIO (`with-s3`)' },
    { label: 'Needed?', text: 'No. The Logbook runs without either; most departments stay on standard' },
  ],
};

const OUTRO: Card = {
  kicker: 'Installing The Logbook',
  title: 'Up next',
  rows: [
    { label: 'Check', text: '4 GB of memory, Docker and Compose v2.24.4 or newer' },
    { label: 'Run', text: 'The installer, with your public address' },
    { label: 'Save', text: 'The encryption key and salt, off the server' },
    { label: 'Finish', text: 'An HTTPS reverse proxy in front of port 3000' },
    { label: 'Next', text: 'Setting it up by hand with Docker' },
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
  await page.waitForTimeout(600);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 01-install-01-quick-install', async ({ page }) => {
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

  await recordShots(page, '01-install-01-quick-install', async (shot) => {
    // ── Introduction ──

    await shot('intro', async () => {
      await page.waitForTimeout(1500);
    });
    await shot('stack', () => showCard(page, STACK));
    await shot('series', () => showCard(page, SERIES));

    // ── What you need ──

    await shot('hardware', () => showCard(page, HARDWARE));
    await shot('pi', () => showCard(page, PI));
    await shot('software', () => showCard(page, SOFTWARE));
    await shot('missing', () => showCard(page, MISSING));
    await shot('platforms', () => showCard(page, PLATFORMS));

    // ── The one-line install ──

    await shot('command', () => showCard(page, COMMAND));
    await shot('public-url', () => showCard(page, PUBLIC_ADDRESS));
    await shot('steps', () => showCard(page, STEPS));
    await shot('first-run', () => showCard(page, FIRST_RUN));
    await shot('keys', () => showCard(page, KEYS));

    const main = page.getByRole('main');
    const getStarted = main.getByRole('button', { name: 'Get Started', exact: true });

    await shot(
      'https',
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
      await page.waitForTimeout(2500);
      await centre(page, getStarted);
      await getStarted.hover();
      await expect(page.locator('body')).not.toContainText(devOrigin);
    });

    // ── Choosing a profile ──

    await shot('profiles', () => showCard(page, PROFILES));
    await shot('minimal', () => showCard(page, MINIMAL));
    await shot('full', () => showCard(page, FULL));
    await shot('outro', () => showCard(page, OUTRO));
  });

  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
