import { test } from '@playwright/test';

import { SCALE, ZONE, prepare, recordShots } from '../../lib/recorder';
import { type Card, showCard } from '../01-install-04-verify/cards';

/**
 * IT Manager & System Admin, the August 14 insert for Maintenance &
 * Operations — the audit log's legacy boundary and the account reset ceiling,
 * as title cards on a landscape tablet. The TLS and upgrade beats it shares
 * with Script 01 are 01-install-05-tls-upgrades. Nothing here ran: each card
 * states what the repository says, cited beside it.
 */

const SCREEN = { width: 1180, height: 820 };

const INTRO: Card = {
  kicker: 'Maintenance & Operations',
  title: 'Upgrade boundaries and reset limits',
  rows: [
    { label: 'TLS, upgrades', text: 'As in Installing The Logbook' },
    { label: 'Audit log', text: 'A one-time upgrade boundary' },
    { label: 'Resets', text: 'Stop at your own privileges' },
  ],
};

// backend/app/core/config.py:490-498; .env.example.full:132-138; the compose
// files pass it as ${AUDIT_LOG_LEGACY_MAX_ID:-0}.
const LEGACY: Card = {
  kicker: 'Audit log',
  title: 'The legacy boundary',
  code: ['AUDIT_LOG_LEGACY_MAX_ID=0'],
  rows: [
    { label: 'Means', text: 'The last entry allowed the older, unkeyed hash' },
    { label: 'New install', text: 'Leave it at `0`' },
  ],
};

// config.py:494-497; backend/app/core/audit.py:698-713 (verify_integrity) and
// 947-957 (rehash_chain).
const LEGACY_SET: Card = {
  kicker: 'Audit log',
  title: 'Set it once, on an upgraded install',
  rows: [
    { label: 'Value', text: 'The last audit entry from before the keyed-hash upgrade' },
    { label: 'Kept in', text: 'The environment, outside the audit database' },
    { label: 'After it', text: 'An unkeyed entry fails the integrity check' },
    { label: 'Rehash', text: 'Refuses to run past an unkeyed entry' },
  ],
};

// backend/app/api/v1/endpoints/users.py:1398-1425, the message verbatim; its
// callers at :2973 (password), :3087 (MFA).
const RESET: Card = {
  kicker: 'Account resets',
  title: 'Resets stop at your own privileges',
  rows: [
    { label: 'Covers', text: 'Reset Password and Reset MFA' },
    { label: 'Refused when', text: 'The member holds any permission you do not' },
    { label: 'Reported', text: 'As a privilege escalation attempt' },
  ],
  note: '“You cannot reset the account of a user with privileges beyond your own.”',
};

// users.py:1415-1418 (retained grants), and the callers at :2670 (delete),
// :3221 (passkey removal), :3315 (unlock). backend/scripts/reset_login_lockout.py
// (--unlock, --set-password) writes the database directly, with no ceiling.
const RESET_MORE: Card = {
  kicker: 'Account resets',
  title: 'The same ceiling on other account actions',
  rows: [
    { label: 'Also', text: 'Unlocking, removing a passkey, deleting a member' },
    { label: 'Suspended', text: 'Checked against the permissions reinstatement restores' },
    { label: 'Not the shell', text: '`reset_login_lockout.py` in the container has no such limit' },
  ],
};

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 03-admin-12-operations', async ({ page }) => {
  test.setTimeout(600_000);
  await prepare(page);
  await showCard(page, INTRO);

  await recordShots(page, '03-admin-12-operations', async (shot) => {
    await shot('intro', () => page.waitForTimeout(800));
    await shot('legacy', () => showCard(page, LEGACY));
    await shot('legacy-set', () => showCard(page, LEGACY_SET));
    await shot('reset', () => showCard(page, RESET));
    await shot('reset-more', () => showCard(page, RESET_MORE));
  });
});
