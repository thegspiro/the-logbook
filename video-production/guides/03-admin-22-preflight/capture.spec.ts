import { test } from '@playwright/test';

import { SCALE, ZONE, prepare, recordShots } from '../../lib/recorder';
import { type Card, showCard } from '../01-install-04-verify/cards';

/**
 * IT Manager Guide, Chapter 9 — "Ask Before You Restart" and "When the App
 * Refuses to Start", as title cards on a landscape tablet. The refusal card is
 * real output: `python -m app.preflight` run on 2026-12-18 from backend/ with
 * ENVIRONMENT=production and RATE_LIMIT_ENABLED=false, shortened where marked,
 * its long lines wrapped. Every key in that run was a throwaway string; none
 * appears on screen.
 */

const SCREEN = { width: 1180, height: 820 };

const INTRO: Card = {
  kicker: 'Before you restart',
  title: 'Find out first, without losing the service',
  rows: [
    { label: '1', text: 'Ask whether the new version will start' },
    { label: '2', text: 'Find settings your compose file cannot pass through' },
    { label: '3', text: 'What makes production refuse to start' },
  ],
};

// backend/app/preflight.py docstring and main(); docs/UPGRADING.md:12.
const COMMAND: Card = {
  kicker: 'Before you restart',
  title: 'One command, and its exit status is the answer',
  code: [
    'docker compose -f docker-compose.yml -f docker-compose.prod.yml \\',
    '  run --rm --build backend python -m app.preflight',
  ],
  rows: [
    { label: '0', text: 'This configuration starts' },
    { label: '1', text: 'It does not, and the blocking items are listed' },
    { label: '2', text: 'A value is malformed: the settings could not even load' },
  ],
};

// docker-compose.yml:138, 185, 212 and docker-compose.prod.yml:46-50 differ;
// preflight.py: --as is limited to development, staging and production.
const DETAILS: Card = {
  kicker: 'Before you restart',
  title: 'Two details that change the answer',
  rows: [
    { label: '--build', text: 'Without it, you check the image you are replacing' },
    { label: 'Same -f files', text: 'A bare run reads the development settings, not production' },
    { label: '--as production', text: 'Evaluates the same values as production would' },
  ],
};

// Real output; see the header comment.
const REFUSED: Card = {
  kicker: 'A configuration that will not start',
  title: 'Exit 1, with the reasons',
  code: [
    'Environment: production',
    '',
    'BLOCKING (2):',
    '  - CRITICAL: RATE_LIMIT_ENABLED must be True in production — disabling it removes',
    '    brute-force and abuse protection from every authentication and public endpoint',
    '  - CRITICAL: SECURITY_ENFORCE_HTTPS must be True in production. …',
    '',
    'CONFIGURATION SOURCE CHECK — did these values reach this process?',
    "  RATE_LIMIT_ENABLED       set in environment  'false'",
    '  SECURITY_ENFORCE_HTTPS   NOT PRESENT — using built-in default False',
    '',
    'RESULT: this configuration will NOT start. Fix the blocking items.',
  ],
  note: 'Output from a real run, shortened where marked.',
};

// docs/UPGRADING.md "Find the gaps before an upgrade gates on them";
// preflight.py _report_compose.
const COMPOSE: Card = {
  kicker: 'Settings that never arrive',
  title: 'Check what your compose file drops',
  code: [
    'docker compose run --rm --build \\',
    '  -v "$PWD/compose.yaml:/tmp/compose.yaml:ro" \\',
    '  backend python -m app.preflight --compose /tmp/compose.yaml',
  ],
  rows: [
    { label: 'Mount it', text: 'The path is read inside the container' },
    { label: 'Which file', text: "The one holding the backend's `environment:` block" },
    { label: 'Reports', text: 'Every setting that can block a boot and is missing from it' },
  ],
};

// backend/app/core/config.py validate_security_config: DB_SSL without
// DB_SSL_CA, SECURITY_ALLOW_UNVERIFIED_TLS, RATE_LIMIT_ENABLED.
const REFUSES: Card = {
  kicker: 'When the app refuses to start',
  title: 'Failing to start is the safety feature',
  rows: [
    { label: 'TLS, no CA', text: '`DB_SSL` or `REDIS_SSL` on without `DB_SSL_CA` / `REDIS_SSL_CA`' },
    { label: 'Accepting it', text: '`SECURITY_ALLOW_UNVERIFIED_TLS=true`: a warning on every start' },
    { label: 'Rate limits off', text: '`RATE_LIMIT_ENABLED=false` is for load tests, never production' },
  ],
};

// infrastructure/nginx/nginx.conf:35, 41, 140, 229, 275.
const NGINX: Card = {
  kicker: 'Your own proxy',
  title: 'The bundled nginx limits',
  rows: [
    { label: 'Per address', text: '400 requests in flight at once' },
    { label: 'API', text: '50 a second; a burst of 600, the first 100 straight through' },
    { label: 'Sign-in', text: 'Unchanged: those are brute-force controls' },
    { label: 'Host copy', text: 'An nginx config installed on the host keeps its old limits' },
  ],
};

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 03-admin-22-preflight', async ({ page }) => {
  test.setTimeout(600_000);
  await prepare(page);
  await showCard(page, INTRO);

  await recordShots(page, '03-admin-22-preflight', async (shot) => {
    await shot('intro', () => page.waitForTimeout(800));
    await shot('command', () => showCard(page, COMMAND));
    await shot('details', () => showCard(page, DETAILS));
    await shot('refused', () => showCard(page, REFUSED));
    await shot('source', () => page.waitForTimeout(600));
    await shot('compose', () => showCard(page, COMPOSE));
    await shot('refuses', () => showCard(page, REFUSES));
    await shot('nginx', () => showCard(page, NGINX));
  });
});
