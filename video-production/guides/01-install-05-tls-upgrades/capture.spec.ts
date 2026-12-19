import { test } from '@playwright/test';

import { SCALE, ZONE, prepare, recordShots } from '../../lib/recorder';
import { type Card, showCard } from '../01-install-04-verify/cards';

/**
 * Installing The Logbook, the August 14 insert after "Start the services" —
 * transport security and safe upgrades, as title cards on a landscape tablet.
 * Nothing here ran: each card states what the repository says, cited beside
 * it. No secret value appears anywhere.
 */

const SCREEN = { width: 1180, height: 820 };

const INTRO: Card = {
  kicker: 'Installing The Logbook',
  title: 'TLS and safe upgrades',
  rows: [
    { label: '1', text: 'Encrypted database and cache connections' },
    { label: '2', text: 'Before every upgrade' },
    { label: '3', text: 'Audit archives' },
  ],
};

// docker-compose.prod.yml:15-17, 46, 64-65, 74 (SECURITY_REQUIRE_TLS defaults
// to true there). backend/app/core/config.py:778-820: either flag off is
// CRITICAL while SECURITY_REQUIRE_TLS is true, and so is SSL on without its CA;
// backend/main.py:1413-1442 logs the findings and refuses to start on a
// CRITICAL one in production or staging.
const TLS: Card = {
  kicker: 'Transport security',
  title: 'Production refuses plain connections',
  rows: [
    { label: 'Production', text: 'The override sets `SECURITY_REQUIRE_TLS` to `true`' },
    { label: 'Database', text: '`DB_SSL=true`, with `DB_SSL_CA`' },
    { label: 'Cache', text: '`REDIS_SSL=true`, with `REDIS_SSL_CA`' },
    { label: 'Without them', text: 'A CRITICAL security finding: the server does not start' },
  ],
};

// docker-compose.prod.yml:15-17 (the bundled MySQL and Redis speak plain text
// until scripts/tls-setup.sh gives them certificates, docker-compose.yml:25-27);
// scripts/universal-install.sh:634-636, 679-682 writes the setting false for
// them. With it false the same findings are WARNINGs (config.py:778), logged
// on every start (main.py:1413-1420).
const OPT_OUT: Card = {
  kicker: 'Transport security',
  title: 'Accepting the risk, deliberately',
  code: ['SECURITY_REQUIRE_TLS=false'],
  rows: [
    { label: 'Bundled', text: 'MySQL and Redis start in plain text: the installer writes this line' },
    { label: 'Only for', text: 'A network that already protects this traffic' },
    { label: 'Still', text: 'A WARNING in the log on every start' },
    { label: 'Instead', text: 'scripts/tls-setup.sh gives them TLS' },
  ],
};

// docs/UPGRADING.md:116-127.
const BACKUP: Card = {
  kicker: 'Before every upgrade',
  title: 'Back up, then check for one head',
  rows: [
    { label: 'Back up', text: 'The database' },
    { label: 'Separately', text: '`ENCRYPTION_KEY` and `ENCRYPTION_SALT`' },
    { label: 'Migrations', text: 'Applied by the backend when it starts' },
    { label: 'By hand', text: 'Run `alembic heads` first: exactly one revision' },
  ],
};

// docs/UPGRADING.md:1796-1813, verbatim.
const PREFLIGHT: Card = {
  kicker: 'Installations older than August 12, 2026',
  title: 'Duplicate active applicants',
  code: [
    'SELECT organization_id, LOWER(TRIM(email)) AS normalized_email, COUNT(*) AS active_rows',
    'FROM prospective_members',
    "WHERE status = 'active' AND email IS NOT NULL",
    'GROUP BY organization_id, LOWER(TRIM(email))',
    'HAVING COUNT(*) > 1;',
  ],
  note: 'Any row it returns is a hard stop.',
};

// docs/UPGRADING.md:1814-1818.
const REMEDY: Card = {
  kicker: 'Installations older than August 12, 2026',
  title: 'For each group it returns',
  rows: [
    { label: 'Keep', text: 'The earliest `created_at`, then the lowest `id`' },
    { label: 'Review', text: 'The applications linked to the others' },
    { label: 'Set', text: 'The others to `inactive`: do not delete them' },
    { label: 'Re-run', text: 'Until it returns nothing, then upgrade' },
  ],
};

// docs/UPGRADING.md:124-127, 131-134.
const FORK: Card = {
  kicker: 'Before every upgrade',
  title: 'Never downgrade to repair a fork',
  rows: [
    { label: 'Two heads', text: 'The release has a fork: report it' },
    { label: 'Downgrading', text: 'Several migrations do not reverse, and one loses data' },
  ],
};

// backend/app/core/audit.py:1254-1264: os.makedirs and os.chmod set the
// directory to 0700 on every purge; each file is opened O_EXCL at 0600 and
// fchmod'ed. Nothing touches a file written earlier.
const ARCHIVES: Card = {
  kicker: 'Audit archives',
  title: 'Check the archives you already have',
  rows: [
    { label: 'New files', text: '`0600` from the moment they are created' },
    { label: 'Directory', text: 'Set to `0700` on every purge' },
    { label: 'Older files', text: 'Keep their mode: check them by hand' },
  ],
};

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 01-install-05-tls-upgrades', async ({ page }) => {
  test.setTimeout(600_000);
  await prepare(page);
  await showCard(page, INTRO);

  await recordShots(page, '01-install-05-tls-upgrades', async (shot) => {
    await shot('intro', () => page.waitForTimeout(800));
    await shot('tls', () => showCard(page, TLS));
    await shot('opt-out', () => showCard(page, OPT_OUT));
    await shot('backup', () => showCard(page, BACKUP));
    await shot('preflight', () => showCard(page, PREFLIGHT));
    await shot('remedy', () => showCard(page, REMEDY));
    await shot('fork', () => showCard(page, FORK));
    await shot('archives', () => showCard(page, ARCHIVES));
  });
});
