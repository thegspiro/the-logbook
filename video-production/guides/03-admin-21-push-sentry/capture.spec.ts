import { test } from '@playwright/test';

import { SCALE, ZONE, prepare, recordShots } from '../../lib/recorder';
import { type Card, showCard } from '../01-install-04-verify/cards';

/**
 * IT Manager Guide, Chapter 7 — Web Push, the installed app's icon, database
 * TLS and Sentry, as title cards on a landscape tablet. These are deployment
 * settings with no screen in the app, so each card states what the repository
 * says, cited beside it. No key, DSN or secret value appears anywhere: the
 * VAPID lines show where the script's output goes, not output.
 */

const SCREEN = { width: 1180, height: 820 };

const INTRO: Card = {
  kicker: 'Deployment settings',
  title: 'Push, icons, TLS and Sentry',
  rows: [
    { label: '1', text: 'Web Push to a locked phone' },
    { label: '2', text: "Your department's logo as the app icon" },
    { label: '3', text: 'Encrypted database and cache connections' },
    { label: '4', text: 'Error monitoring with Sentry' },
  ],
};

// backend/app/core/config.py:1440-1455; .env.example.full:333-337.
const PUSH: Card = {
  kicker: 'Web Push',
  title: 'A server switch, not an app setting',
  code: [
    'PUSH_ENABLED=true',
    'VAPID_PUBLIC_KEY=   (from the script)',
    'VAPID_PRIVATE_KEY=  (from the script)',
    'VAPID_SUBJECT=mailto:it@example.com',
  ],
  note: 'Then restart the backend.',
};

// backend/scripts/generate_vapid_keys.py: docstring and main().
const KEYS: Card = {
  kicker: 'Web Push',
  title: 'Generate the keypair with the script',
  code: ['cd backend && python scripts/generate_vapid_keys.py'],
  rows: [
    { label: 'Prints', text: 'The two key lines and a `VAPID_SUBJECT` line for your `.env`' },
    { label: 'Public key', text: 'The uncompressed P-256 point the browser requires' },
    { label: 'Private key', text: 'The raw 32-byte scalar: it never leaves the server' },
  ],
};

// generate_vapid_keys.py docstring; config.py:1446-1449.
const ONCE: Card = {
  kicker: 'Web Push',
  title: 'Generate it once, then leave it alone',
  rows: [
    { label: 'Rotating', text: 'Invalidates every device members have registered' },
    { label: 'Members', text: 'Get no warning: each has to turn push on again by hand' },
  ],
};

// backend/app/services/push_service.py:52-56; frontend/src/hooks/usePushNotifications.ts:62-68.
const OFF: Card = {
  kicker: 'Web Push',
  title: 'Off by default, and hidden when off',
  rows: [
    { label: 'Dependency', text: '`pywebpush` is optional, loaded only behind a guard' },
    { label: 'Switched off', text: 'Members see no push control at all, rather than one that fails' },
    { label: 'iPhone', text: 'The push API exists only once the app is on the home screen' },
  ],
};

// backend/app/utils/app_icons.py; frontend/nginx.conf:31-36, 79.
const ICON: Card = {
  kicker: 'The installed app',
  title: "Your department's logo is the icon",
  rows: [
    { label: 'Source', text: 'The logo you uploaded, drawn by the server in every size' },
    { label: 'Installed earlier', text: 'Keep the old icon until they reinstall' },
    { label: 'Your own proxy', text: 'Send these paths to the frontend container:' },
  ],
  code: ['/pwa-192x192.png  /pwa-maskable-512x512.png', '/apple-touch-icon.png  /apple-splash-*.png'],
};

// scripts/tls-setup.sh header; scripts/tls-enforce.sh:5;
// docker-compose.yml:22, 90; backend/app/services/system_notices.py:93-99.
const TLS: Card = {
  kicker: 'Database and cache TLS',
  title: 'The bundled MySQL and Redis can speak TLS',
  code: ['./scripts/tls-setup.sh', './scripts/tls-setup.sh --print-env', './scripts/tls-enforce.sh'],
  rows: [
    { label: 'Setup', text: 'A private CA, plus server and client certificates' },
    { label: 'Enforce', text: 'Lists clients still in plain text, then `DB_REQUIRE_TLS` and `REDIS_REQUIRE_TLS`' },
    { label: 'Expiry', text: 'Administrators see a banner 30 days before a certificate expires' },
  ],
};

// backend/app/core/config.py:1677-1678; backend/main.py:98-103;
// backend/app/core/logging.py:439-457; the BAA rule is
// wiki/Configuration-Environment.md, Logging & Observability.
const SENTRY: Card = {
  kicker: 'Monitoring',
  title: 'Sentry, for the backend',
  code: ['SENTRY_ENABLED=true', 'SENTRY_DSN=   (from your Sentry project)'],
  rows: [
    { label: 'Sends', text: 'Backend errors and a sample of request timings' },
    { label: 'First', text: 'A signed BAA with Sentry, if you hold health information' },
    { label: 'Not', text: 'Errors in the browser: the frontend has no Sentry' },
  ],
};

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 03-admin-21-push-sentry', async ({ page }) => {
  test.setTimeout(600_000);
  await prepare(page);
  await showCard(page, INTRO);

  await recordShots(page, '03-admin-21-push-sentry', async (shot) => {
    await shot('intro', () => page.waitForTimeout(800));
    await shot('push', () => showCard(page, PUSH));
    await shot('keys', () => showCard(page, KEYS));
    await shot('once', () => showCard(page, ONCE));
    await shot('off', () => showCard(page, OFF));
    await shot('icon', () => showCard(page, ICON));
    await shot('tls', () => showCard(page, TLS));
    await shot('sentry', () => showCard(page, SENTRY));
  });
});
