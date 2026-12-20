import { expect, test, type Page, type Request, type Route } from '@playwright/test';

import { TEST_USER, mockApi } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Installing The Logbook, Chapter 5 — "Platform-Specific Notes", on a
 * landscape tablet. The third video of the series: 01-install-01-quick-install
 * covered the hardware floor (the Pi's included), the one-line installer and
 * its profiles; 01-install-02-manual-docker the settings file, the production
 * override, preflight and starting the stack. None of that is repeated here.
 *
 * Almost all of it happens on a server, so most shots are command cards drawn
 * with page.setContent, with the same helper and styling as the first two
 * videos: a plain card in the app's light palette with short facts or the
 * exact text. They are not a terminal: no prompt, no output, no logs. Every
 * fact on a card is cited above it. The one app screen is the Email link
 * address card under Settings → Email, which shows the address the platform
 * setup decided, with every API read mocked.
 *
 * Followed as the repository has it, not as the script wrote it:
 * - The Pi's Compose files are pinned in `.env` with the production override,
 *   as wiki/Deployment-Docker.md:378-387 gives them, not passed as three `-f`
 *   flags without it (the script's command, and the usage comment at
 *   docker-compose.arm.yml:9-10, would start the development configuration).
 *   The installer applies neither file: wiki/Deployment-Docker.md:99-100.
 * - "MariaDB has lower memory usage" is not claimed anywhere in the
 *   repository; the ARM file says only "better ARM support"
 *   (docker-compose.arm.yml:14). Left out. The SSD is the wiki's
 *   recommendation (wiki/Deployment-Docker.md:374-375) without the script's
 *   reason, which the repository does not give either.
 * - Cloud: the script's `docker compose --profile production up -d` also
 *   starts nginx but leaves port 3000 published (docs/DEPLOYMENT.md:338-341).
 *   The way in that closes it is the proxy override, which is what is shown.
 *   The cloud guides' own HTTPS is nginx on the host with Certbot
 *   (docs/deployment/aws.md:272-316 and the same steps in the other three).
 * - No price and no instance size is shown or said: the Google Cloud and
 *   DigitalOcean guides decline to print prices (gcp.md:20-22,
 *   digitalocean.md:20).
 * - Unraid: the script blends the setup script and the Community Apps
 *   template into one "one-command setup". They are two installs: the script
 *   builds the whole Compose stack (unraid/QUICK-START.md:9-30); the template
 *   runs one combined container with MySQL and Redis installed separately
 *   (unraid/the-logbook.xml:2-10, unraid/QUICK-START.md:333-343), and is not
 *   in the Apps tab yet. Neither "pre-configures resource limits": the Unraid
 *   compose file sets none, and docs/deployment/unraid.md:433-445 tells you to
 *   add them yourself. Left out.
 * - The template's Allowed Origins starts as the server's own http address on
 *   7880 (unraid/the-logbook.xml:81), so "leave Public Site Address blank"
 *   gives emailed links that plain LAN address; the narration says to set
 *   both instead.
 * - The August 14 insert: its TLS half is already in 01-install-02 (the
 *   SECURITY_REQUIRE_TLS line); here only the managed-service method's TLS
 *   settings are shown. Its upgrade half is followed as docs/UPGRADING.md:
 *   116-135 now has it: the backend migrates itself on start; `alembic heads`
 *   matters only when migrating by hand; the active-prospect duplicate query
 *   belongs to one 2026-08-12 upgrade (docs/UPGRADING.md:1450), not every one,
 *   and is left out.
 *
 * Addresses: https://logbook.example.org, the example
 * wiki/Deployment-Docker.md:188-189 uses. No secret value appears anywhere.
 */

const SCREEN = { width: 1180, height: 820 };

/** wiki/Deployment-Docker.md:188-189. */
const PUBLIC_URL = 'https://logbook.example.org';

/** An invented department, for the one app screen. */
const DEPARTMENT = 'Riverbend Fire Department';
const ORG_ID = 'org-1';
const ADMIN = {
  id: 'admin-1',
  first: 'Jordan',
  last: 'Ellis',
  username: 'jellis',
  email: 'jordan.ellis@example.org',
};

const HOUR = 3_600_000;
const ahead = (ms: number) => new Date(Date.now() + ms).toISOString();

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

// ── Platform notes ──

// The chapter's three parts: docs/youtube-scripts/01-installing-the-logbook.md
// 434-555, plus the upgrade half of the August 14 insert (:696-715), followed
// as docs/UPGRADING.md:116-135 has it.
const INTRO: Card = {
  kicker: 'Installing The Logbook',
  title: 'Platform notes',
  rows: [
    { label: '1', text: 'Raspberry Pi' },
    { label: '2', text: 'In the cloud' },
    { label: '3', text: 'Unraid and NAS' },
    { label: '4', text: 'Before every upgrade' },
  ],
};

// ── Raspberry Pi ──

// The installer applies neither override: wiki/Deployment-Docker.md:99-102.
// The pinned line and the build: wiki/Deployment-Docker.md:378-387 (the
// clone and `.env` steps above it are 01-install-02's). COMPOSE_FILE joins
// with `:`, as wiki/Deployment-Docker.md:35-39 has it.
const PI_FILES: Card = {
  kicker: 'Raspberry Pi',
  title: 'Pin four Compose files',
  rows: [
    { label: 'Installer', text: 'Applies neither the ARM file nor the low-memory file' },
    { label: 'By hand', text: 'Set up as in the manual video, then pin all four in `.env`' },
  ],
  code: [
    'COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml:',
    '             docker-compose.minimal.yml:docker-compose.arm.yml',
  ],
  note: 'One line in `.env`, wrapped here to fit. Then `docker compose up -d --build`, as before.',
};

// docker-compose.arm.yml:15-17 (mariadb:10.11, linux/arm64), :22 and :24
// (MYSQL_MAX_CONNECTIONS default 100, MYSQL_BUFFER_POOL_SIZE default 256M),
// :41-57 (backend and frontend built for linux/arm64);
// wiki/Deployment-Docker.md:369-372 ("builds and runs every service for
// linux/arm64"; "Raspberry Pi 4/5, Apple Silicon and AWS Graviton").
const PI_ARM: Card = {
  kicker: 'Raspberry Pi',
  title: 'What the ARM file changes',
  rows: [
    { label: 'Platform', text: 'Builds and runs every service for `linux/arm64`' },
    { label: 'Database', text: 'MariaDB 10.11 in place of MySQL' },
    { label: 'Tuning', text: '`MYSQL_BUFFER_POOL_SIZE` (default 256M), `MYSQL_MAX_CONNECTIONS` (default 100)' },
    { label: 'Also for', text: 'Apple Silicon and AWS Graviton' },
  ],
};

// The low-memory override's sizes and the 3 GB floor:
// wiki/Deployment-Docker.md:350-359, docker-compose.minimal.yml:6-9. An 8 GB
// board drops it: wiki/Deployment-Docker.md:389. The SSD:
// wiki/Deployment-Docker.md:374-375. The board and 64-bit OS themselves are
// 01-install-01's hardware card.
const PI_MEMORY: Card = {
  kicker: 'Raspberry Pi',
  title: 'Memory and storage',
  rows: [
    { label: 'Low-memory', text: '`docker-compose.minimal.yml`: the app in about 1 GB' },
    { label: 'Scanner', text: 'ClamAV is unchanged: plan for at least 3 GB in total' },
    { label: '8 GB board', text: 'Leave `docker-compose.minimal.yml` out' },
    { label: 'Storage', text: 'Ideally a USB 3 SSD instead of the SD card' },
  ],
};

// ── In the cloud ──

// README.md:301-314 (every cloud row is the Compose stack on a VM; container
// services are not supported, and why); docs/deployment/aws.md:12-16,
// azure.md:13-18, gcp.md:13-18, digitalocean.md:13-18 (the same, per
// provider). The four guides: README.md:196.
const CLOUD_VM: Card = {
  kicker: 'In the cloud',
  title: 'A virtual machine, not a container service',
  rows: [
    { label: 'Supported', text: 'The Docker Compose stack on a virtual machine' },
    { label: 'Guides', text: 'AWS, Azure, Google Cloud and DigitalOcean, in `docs/deployment/`' },
    { label: 'Not supported', text: 'Container services: none of their definitions ship' },
    {
      label: 'Why',
      text: 'They would need the `uploads` and `audit_archives` volumes, the ClamAV sidecar and the startup migration lock',
    },
  ],
};

// Two methods per guide: aws.md:7-10 and :50, :343; azure.md:8-11;
// gcp.md:8-11; digitalocean.md:8-11. The override and its pinned line:
// wiki/Deployment-Docker.md:393-401. The endpoints it needs: :405-406. TLS to
// both: :421-422.
const CLOUD_METHODS: Card = {
  kicker: 'In the cloud',
  title: 'Two methods in each guide',
  rows: [
    { label: 'Simple', text: 'The whole stack on the machine' },
    { label: 'Production', text: 'The provider’s managed MySQL and Redis, with the external-services override' },
  ],
  code: [
    'COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml:docker-compose.external-services.yml',
    'DB_SSL=true',
    'REDIS_SSL=true',
    'SECURITY_REQUIRE_TLS=true',
  ],
  note: 'Also set `DB_HOST`, `DB_PORT`, `REDIS_HOST` and `REDIS_PORT` to the managed services.',
};

// aws.md:83-89 (22 from your IP, 80, 443; "Do NOT open ports 3000, 3001,
// 3306, or 6379"); azure.md:150-157; gcp.md:176-181 (SSH through the
// provider's Identity-Aware Proxy only); digitalocean.md:119-127.
const CLOUD_FIREWALL: Card = {
  kicker: 'In the cloud',
  title: 'The firewall',
  rows: [
    { label: '80', text: 'Open: the certificate challenge and the redirect to HTTPS' },
    { label: '443', text: 'Open: the application' },
    { label: '22', text: 'SSH from your own address, or the provider’s own access service' },
    { label: 'Never open', text: '3000 and 3001 (the app), 3306 (MySQL), 6379 (Redis)' },
  ],
};

// Nginx on the host, proxying to localhost:3000 with a 60M body limit, and
// Certbot: aws.md:268-319; azure.md:283-344; gcp.md:304-365;
// digitalocean.md:259-320. Port 3000 stays published for it:
// docker-compose.proxy.yml:23-27.
const CLOUD_HTTPS: Card = {
  kicker: 'In the cloud',
  title: 'HTTPS in the cloud guides',
  rows: [
    { label: 'Proxy', text: 'Nginx installed on the machine, forwarding to the app on port 3000' },
    { label: 'Certificate', text: 'Let’s Encrypt, issued and renewed by Certbot' },
    { label: 'Port 3000', text: 'Stays published for that proxy; the firewall keeps it closed' },
  ],
};

// docker-compose.proxy.yml:4-21 and :29; docs/DEPLOYMENT.md:320-352 (the
// pinned line at :333, `--profile production` leaving 3000 published at
// :338-341, the certificate names at :350-351). The certificate folder:
// docker-compose.yml:538-544. The 60M limit in both bundled configs:
// infrastructure/nginx/docker.conf:119, infrastructure/nginx/nginx.conf:146.
const BUNDLED_PROXY: Card = {
  kicker: 'In the cloud',
  title: 'Or the bundled proxy',
  code: ['COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml:docker-compose.proxy.yml'],
  rows: [
    { label: 'Starts', text: 'The nginx container, on ports 80 and 443' },
    { label: 'Stops', text: 'Publishing port 3000, so nothing goes around the certificate' },
    { label: 'First', text: '`fullchain.pem` and `privkey.pem` in `infrastructure/nginx/ssl/`' },
    { label: 'Not', text: '`--profile production` alone: it leaves port 3000 published' },
  ],
};

// ── Unraid and NAS ──

// The command: unraid/QUICK-START.md:12-15, docs/deployment/unraid.md:52-55.
// The plugin: unraid/QUICK-START.md:33-35. Proxy first: QUICK-START.md:9-10.
// The address prompt, written to ALLOWED_ORIGINS and FRONTEND_URL:
// unraid/unraid-setup.sh:321-339, :457, :465, :516. What it builds and where:
// docs/deployment/unraid.md:59-64, unraid/unraid-setup.sh:28. The web port:
// unraid/docker-compose-unraid.yml:528.
const UNRAID_SCRIPT: Card = {
  kicker: 'Unraid and NAS',
  title: 'Unraid: the setup script',
  code: [
    'curl -sSL \\',
    '  https://raw.githubusercontent.com/thegspiro/the-logbook/main/unraid/unraid-setup.sh \\',
    '  | bash',
  ],
  rows: [
    { label: 'First', text: 'The Docker Compose Manager plugin, and your HTTPS reverse proxy' },
    { label: 'Asks', text: 'Your public HTTPS address, written to `ALLOWED_ORIGINS` and `FRONTEND_URL`' },
    { label: 'Builds', text: 'The whole stack in `/mnt/user/appdata/the-logbook`, web on port 7880' },
  ],
};

// unraid/the-logbook.xml:2-10 and :19 (the combined image, :latest; MySQL and
// Redis are not inside it); unraid/QUICK-START.md:333-343 ("not yet listed in
// the Apps tab"); wiki/Deployment-Docker.md:449-451 ("only a stable release
// also moves latest … a release candidate never replaces latest") and
// :493-505 (the combined image).
const UNRAID_TEMPLATE: Card = {
  kicker: 'Unraid and NAS',
  title: 'Unraid: the Community Apps template',
  rows: [
    { label: 'Runs', text: 'One combined container: the web interface and the API' },
    { label: 'Image', text: '`ghcr.io/thegspiro/the-logbook:latest`' },
    { label: 'Separately', text: 'MySQL 8.0 and Redis, as their own containers' },
    { label: 'Status', text: 'Not listed in the Apps tab yet' },
    { label: 'Follows', text: 'The latest stable release; a release candidate never replaces `latest`' },
  ],
};

// unraid/the-logbook.xml:82 (Public Site Address → FRONTEND_URL, "Leave blank
// to use the first address in Allowed Origins"), :81 (Allowed Origins
// defaults to http://[IP]:[PORT:7880]). Blank counts as unreachable and the
// first public origin is used: backend/app/core/config.py:18-29 and
// resolve_frontend_url, :1167-1205.
const UNRAID_ADDRESS: Card = {
  kicker: 'Unraid and NAS',
  title: 'The template’s Public Site Address',
  rows: [
    { label: 'Setting', text: '`FRONTEND_URL`: every link in an outgoing email is built from it' },
    { label: 'Left blank', text: 'The first address in Allowed Origins is used' },
    { label: 'But', text: 'Allowed Origins starts as the server’s own `http://` address on port 7880' },
    { label: 'So', text: `Set both to your public HTTPS address, such as ${PUBLIC_URL}` },
  ],
};

// README.md:305-306 (Proxmox and Synology rows); docs/deployment/synology.md:
// 3, :27-30 (x86_64 only, DSM 7.2 or later, Container Manager);
// docs/deployment/proxmox.md:3, :9-13 (an LXC container or a VM with Docker).
const NAS: Card = {
  kicker: 'Unraid and NAS',
  title: 'Synology and Proxmox',
  rows: [
    { label: 'Synology', text: 'Intel or AMD models, DSM 7.2 or later: `docs/deployment/synology.md`' },
    { label: 'Proxmox', text: 'An LXC container or a VM with Docker: `docs/deployment/proxmox.md`' },
  ],
};

// ── Before every upgrade ──

// docs/UPGRADING.md:116-135: the restart is the upgrade; the database and the
// key and salt backed up separately; `alembic heads` only when migrating by
// hand; never `down -v`; never downgrade to repair a fork. Read the file
// before pulling: docs/UPGRADING.md:3.
const UPGRADE: Card = {
  kicker: 'Before every upgrade',
  title: 'Back up, then restart',
  rows: [
    { label: 'Restart', text: 'The backend migrates the database as it starts: the restart is the upgrade' },
    { label: 'Back up', text: 'The database, and separately `ENCRYPTION_KEY` and `ENCRYPTION_SALT`' },
    { label: 'Read', text: '`docs/UPGRADING.md`, before pulling a new version' },
    { label: 'By hand', text: '`alembic heads` must print exactly one revision' },
    { label: 'If it fails', text: 'Keep the volumes: never `docker compose down -v`' },
    { label: 'Never', text: 'Downgrade to repair a migration fork' },
  ],
};

const OUTRO: Card = {
  kicker: 'Installing The Logbook',
  title: 'Up next',
  rows: [
    { label: 'Pi', text: 'Pin the ARM and low-memory files' },
    { label: 'Cloud', text: 'A virtual machine, with only 80, 443 and your SSH open' },
    { label: 'Unraid', text: 'Set the public HTTPS address' },
    { label: 'Next', text: 'Checking your installation' },
  ],
};

// ── The one app screen: Settings → Email ──

/** OrganizationModulesResponse as setup leaves a new department. */
const MODULE_SETTINGS: Record<string, boolean> = {
  training: true,
  inventory: false,
  scheduling: true,
  apparatus: false,
  minutes: false,
  reports: false,
  notifications: false,
  forms: false,
  integrations: false,
  facilities: false,
  prospective_members: false,
  public_info: false,
  communications: false,
  elections: false,
  mobile: false,
  incidents: false,
  hr_payroll: false,
  grants: false,
  storefront: false,
  medical_supplies: false,
  finance: false,
  medical_screening: false,
  testing: false,
  history: false,
  links: false,
};

const ESSENTIAL_MODULES = ['members', 'events', 'documents', 'roles', 'settings'];

const enabledModules = () => [
  ...ESSENTIAL_MODULES,
  ...Object.entries(MODULE_SETTINGS)
    .filter(([, on]) => on)
    .map(([key]) => key),
];

/** Email not set up yet: a new installation's organization settings. */
const ORGANIZATION_SETTINGS: Record<string, unknown> = {
  contact_info_visibility: { enabled: false, show_email: false, show_phone: false, show_mobile: false },
  email_service: { enabled: false, platform: 'selfhosted' },
  file_storage: { platform: 'local' },
  auth: { provider: 'local' },
  appearance: { navigation_layout: 'left' },
  forms: { embed_allowed_origins: [] },
};

/**
 * EmailLinkDomainResponse (Settings.describe_frontend_url,
 * backend/app/core/config.py) for a server whose FRONTEND_URL — the template's
 * Public Site Address — is the department's public HTTPS address.
 */
const LINK_DOMAIN = {
  effective_url: PUBLIC_URL,
  configured_url: PUBLIC_URL,
  deployment_url: PUBLIC_URL,
  override_url: null,
  source: 'frontend_url',
  is_loopback: false,
  is_private_network: false,
  is_https: true,
  email_enabled: false,
  allowed_hosts: [new URL(PUBLIC_URL).host],
};

const PROFILE = {
  name: DEPARTMENT,
  short_name: 'RFD',
  timezone: ZONE,
  phone: '',
  email: '',
  website: '',
  county: '',
  founded_year: null,
  logo: null,
  mailing_address: { line1: '', line2: '', city: '', state: '', zip: '' },
  physical_address_same: true,
  physical_address: { line1: '', line2: '', city: '', state: '', zip: '' },
};

const ADMIN_ME = {
  ...TEST_USER,
  id: ADMIN.id,
  organization_id: ORG_ID,
  username: ADMIN.username,
  email: ADMIN.email,
  first_name: ADMIN.first,
  last_name: ADMIN.last,
  membership_type: 'active',
  timezone: ZONE,
  permissions: ['*'],
};

interface State {
  unexpected: string[];
  unmocked: Set<string>;
}

const state: State = {
  unexpected: [],
  unmocked: new Set(),
};

/** A write this capture does not make: recorded, refused, and failed at the end. */
const refuse = (route: Route, request: Request, path: string) => {
  state.unexpected.push(`${request.method()} ${path}`);
  return json(route, { detail: 'Not in this guide' }, 404);
};

async function organizationSettingsRoute(route: Route, request: Request) {
  const method = request.method();
  const path = new URL(request.url()).pathname.replace(/^\/api\/v1\/organization\/settings\/?/, '');
  if (method === 'GET' && path === '') return json(route, ORGANIZATION_SETTINGS);
  if (method === 'GET' && path === 'email/link-domain') return json(route, LINK_DOMAIN);
  if (method === 'GET') {
    state.unmocked.add(`GET /organization/settings/${path}`);
    return route.fallback();
  }
  return refuse(route, request, `/organization/settings/${path}`);
}

async function mockSettings(page: Page) {
  // The E2E fixtures first, serving empty collections.
  await mockApi(page, { empty: true, permissions: ['*'] });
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
  // The public API sits outside /api/v1 and the fixtures serve none of it.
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
  await page.route(
    (url) =>
      url.pathname === '/api/v1/organization/settings' || url.pathname.startsWith('/api/v1/organization/settings/'),
    (route) => organizationSettingsRoute(route, route.request())
  );
  await page.route('**/api/v1/organization/modules', (route) => {
    const request = route.request();
    if (request.method() !== 'GET') return refuse(route, request, '/organization/modules');
    return json(route, { enabled_modules: enabledModules(), module_settings: MODULE_SETTINGS, configured: true });
  });
  await page.route('**/api/v1/organization/profile', (route) => {
    if (route.request().method() !== 'GET') return refuse(route, route.request(), '/organization/profile');
    return json(route, PROFILE);
  });
  await page.route('**/api/v1/organization/setup-checklist', (route) =>
    json(route, { items: [], completed_count: 0, total_count: 15, enabled_modules: enabledModules() })
  );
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
  await page.route('**/api/v1/auth/me', (route) => json(route, ADMIN_ME));
  await page.route('**/api/v1/auth/branding', (route) =>
    json(route, { name: DEPARTMENT, logo: null, navigation_layout: 'left' })
  );
  // The privacy page the app is first opened on, off camera: the built-in
  // wording (LegalPage.tsx renders its defaults for null fields).
  await page.route('**/api/public/v1/legal', (route) =>
    json(route, {
      organizationName: DEPARTMENT,
      privacyPolicy: null,
      termsOfService: null,
      privacyPolicyLastUpdated: null,
      termsOfServiceLastUpdated: null,
    })
  );
  // The shell's attention badges, as for a new department with nothing to
  // decide, and the training settings setup leaves.
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/users/leave-requests/summary', (route) =>
    json(route, { requests_enabled: false, to_decide: 0, waiting_on_me: 0 })
  );
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: true, pending: 0 })
  );
  await page.route('**/api/v1/training/module-config/config', (route) =>
    json(route, { organization_id: ORG_ID, practical_skills_method: 'skills_testing' })
  );
  // The shell's own reads: no notices, the shipped session limits, no mail.
  await page.route('**/api/v1/system-notices', (route) => json(route, []));
  await page.route('**/api/v1/auth/session-settings', (route) =>
    json(route, {
      session_timeout_minutes: 15,
      password_max_age_days: 90,
      session_ends_at: ahead(11 * HOUR),
      is_kiosk: false,
      kiosk_available: true,
    })
  );
  await page.route('**/api/v1/messages/inbox**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return json(route, path.endsWith('/unread-count') ? { unread_count: 0 } : []);
  });
}

/**
 * The email link-address card compares the address it is viewed at with the
 * one emails use. On a real installation they are the same, and it shows
 * neither its mismatch warning nor "Use the address I'm on now"; here the page
 * runs on the dev server, so both would appear, and print the dev server's
 * address. They are hidden, as the department would see the card, and any
 * other text carrying the dev server's address reads as the public one.
 * (As 03-admin-06-integrations does.)
 */
async function decoyOrigin(page: Page) {
  await page.addInitScript((shown) => {
    const real = window.location.origin;
    const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    if (native?.set && native.get) {
      const { get, set } = native;
      Object.defineProperty(HTMLInputElement.prototype, 'value', {
        configurable: true,
        get() {
          return get.call(this);
        },
        set(v: unknown) {
          set.call(this, typeof v === 'string' ? v.split(real).join(shown) : v);
        },
      });
    }
    const scrub = () => {
      const body = document.body;
      if (!body) return;
      const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.nodeValue ?? '';
        if (text.includes(real)) node.nodeValue = text.split(real).join(shown);
      }
      for (const el of body.querySelectorAll<HTMLElement>('.alert-warning, button')) {
        const text = el.textContent ?? '';
        if (text.includes('You are viewing this site at') || text.startsWith('Use the address I')) {
          el.style.display = 'none';
        }
      }
    };
    new MutationObserver(scrub).observe(document, { subtree: true, childList: true, characterData: true });
  }, PUBLIC_URL);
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

test('capture 01-install-03-platforms', async ({ page }) => {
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
  await decoyOrigin(page);
  await mockSettings(page);

  // Off camera: open the app once, so the cards share its origin and the
  // session flag is planted, then put the first card up over it.
  await page.goto('/privacy');
  await page.evaluate(() => localStorage.setItem('has_session', '1'));
  const devOrigin = new URL(page.url()).origin;
  await showCard(page, INTRO);

  const main = page.getByRole('main');
  const linkAddress = main.getByTestId('email-link-domain-url');

  await recordShots(page, '01-install-03-platforms', async (shot) => {
    // ── Platform notes ──

    await shot('intro', async () => {
      await page.waitForTimeout(1500);
    });

    // ── Raspberry Pi ──

    await shot('pi-files', () => showCard(page, PI_FILES));
    await shot('pi-arm', () => showCard(page, PI_ARM));
    await shot('pi-memory', () => showCard(page, PI_MEMORY));

    // ── In the cloud ──

    await shot('cloud-vm', () => showCard(page, CLOUD_VM));
    await shot('cloud-methods', () => showCard(page, CLOUD_METHODS));
    await shot('cloud-firewall', () => showCard(page, CLOUD_FIREWALL));
    await shot('cloud-https', () => showCard(page, CLOUD_HTTPS));
    await shot('bundled-proxy', () => showCard(page, BUNDLED_PROXY));

    // ── Unraid and NAS ──

    await shot('unraid-script', () => showCard(page, UNRAID_SCRIPT));
    await shot('unraid-template', () => showCard(page, UNRAID_TEMPLATE));
    await shot(
      'unraid-address',
      () => showCard(page, UNRAID_ADDRESS),
      // Off camera, once the narration is done: the app loads under the
      // finished card, so the next shot opens on Settings → Email itself.
      async () => {
        await page.goto('/settings?tab=email');
        await expect(linkAddress).toHaveText(PUBLIC_URL, { timeout: 15_000 });
        await settle(page);
        await centre(page, main.getByRole('heading', { name: 'Email link address', level: 4 }));
      }
    );

    await shot('email-link', async () => {
      await expect(main.getByText('Set by the FRONTEND_URL setting.', { exact: true })).toBeVisible();
      await expect(page.locator('body')).not.toContainText(devOrigin);
      await page.waitForTimeout(2500);
      await linkAddress.hover();
    });

    await shot('nas', () => showCard(page, NAS));

    // ── Before every upgrade ──

    await shot('upgrade', () => showCard(page, UPGRADE));
    await shot('outro', () => showCard(page, OUTRO));
  });

  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
