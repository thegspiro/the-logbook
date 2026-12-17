import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * IT Manager Guide, Chapter 9 — Members Admin › Member ID cards (the ID Cards
 * page and its four tabs), the Card Readers page, and Events Admin's Card
 * Check-ins tab, on a landscape tablet.
 *
 * Every response is mocked in the camelCase the nfc_tag schemas serialize.
 * Cards show only the four-character preview the API returns; the unknown
 * card shows the eight-character hash key, never a serial. Every name and
 * room is invented.
 */

const SCREEN = { width: 1180, height: 820 };
const PERMISSIONS = [...TEST_USER.permissions, 'members.manage_id_cards', 'locations.manage', 'events.manage'];

const at = (daysAgo: number, hour: number, minute: number) => zoned(zoneDay(-daysAgo), hour, minute).toISOString();

type CardRow = [string, string, string, string, 'serial' | 'written', string | null, string, number | null, boolean];

// id, user id, member, preview, type, label, status, last used (days ago), auto-suspended
const CARDS: CardRow[] = [
  ['c-smith', 'u-smith', 'Dana Smith', 'A41C', 'serial', null, 'active', 0, false],
  ['c-brooks', 'u-brooks', 'Taylor Brooks', '7D02', 'written', 'Key fob', 'active', 1, false],
  ['c-patel', 'u-patel', 'Riya Patel', '3B9E', 'serial', null, 'active', 2, false],
  ['c-lee', 'u-lee', 'Jordan Lee', 'C615', 'serial', null, 'active', 4, false],
  ['c-kim', 'u-kim', 'Morgan Kim', '58F0', 'serial', null, 'suspended', 20, false],
  ['c-reyes', 'u-reyes', 'Chris Reyes', 'E2D7', 'serial', null, 'suspended', 41, true],
  ['c-ortiz', 'u-ortiz', 'Sam Ortiz', '90AB', 'serial', null, 'lost', 63, false],
  ['c-walsh', 'u-walsh', 'Lee Walsh', '1F4D', 'serial', null, 'revoked', 210, false],
];

const card = ([id, userId, memberName, uidPreview, credentialType, label, status, used, autoSuspended]: CardRow) => ({
  id,
  organizationId: 'org-1',
  userId,
  uidPreview,
  credentialType,
  label,
  status,
  issuedAt: at(400, 10, 0),
  lastUsedAt: used === null ? null : at(used, 18, 52),
  revokedAt: status === 'revoked' ? at(150, 9, 0) : null,
  revokedReason: status === 'revoked' ? 'Member left the department' : null,
  issuedBy: 'u-morgan',
  createdAt: at(400, 10, 0),
  updatedAt: at(used ?? 0, 9, 0),
  autoSuspended,
  memberName,
  issuedByName: 'Pat Morgan',
});

const cards = () => CARDS.map(card);
const byId = (id: string) => cards().find((c) => c.id === id);

const coverage = () => {
  const reyes = { ...byId('c-reyes'), memberStatus: 'dropped_voluntary' };
  return {
    unusedDays: 180,
    currentMemberCount: 9,
    cardCounts: { active: 4, suspended: 2, lost: 1, revoked: 1 },
    membersWithoutCard: [
      { userId: 'u-okafor', memberName: 'Ada Okafor', membershipNumber: '058', memberStatus: 'probationary' },
      { userId: 'u-nguyen', memberName: 'Jamie Nguyen', membershipNumber: '061', memberStatus: 'active' },
      { userId: 'u-ortiz', memberName: 'Sam Ortiz', membershipNumber: '044', memberStatus: 'active' },
    ],
    membersWithoutCardTotal: 3,
    unusedCards: [],
    unusedCardsTotal: 0,
    formerMemberCards: [reyes],
    formerMemberCardsTotal: 1,
  };
};

type TapRow = [string, number, number, number, string, 'station' | 'kiosk', string | null, string | null];

// id, days ago, hour, minute, outcome, source, card id (or null for unknown), event
const TAPS: TapRow[] = [
  ['t1', 0, 18, 52, 'checked_in', 'kiosk', 'c-smith', 'Monday Drill: Ladder Operations'],
  ['t2', 0, 18, 50, 'checked_in', 'kiosk', 'c-brooks', 'Monday Drill: Ladder Operations'],
  ['t3', 0, 18, 49, 'unknown_card', 'kiosk', null, null],
  ['t4', 0, 18, 47, 'already_checked_in', 'kiosk', 'c-smith', 'Monday Drill: Ladder Operations'],
  ['t5', 1, 19, 4, 'card_inactive', 'station', 'c-reyes', null],
  ['t6', 1, 19, 1, 'checked_in', 'station', 'c-patel', 'Station 1 Business Meeting'],
  ['t7', 2, 7, 3, 'checked_out', 'station', 'c-lee', 'Station 1 Business Meeting'],
  ['t8', 4, 6, 58, 'checked_in', 'station', 'c-lee', 'Public CPR Class'],
];

const tap1 = ([id, days, hour, minute, outcome, source, cardId, event]: TapRow) => {
  const c = cardId ? byId(cardId) : undefined;
  return {
    id,
    tappedAt: at(days, hour, minute),
    outcome,
    source,
    tagId: c?.id ?? null,
    cardUidPreview: c?.uidPreview ?? null,
    cardLabel: c?.label ?? null,
    unknownCardKey: c ? null : '3f9a1c2b',
    userId: c?.userId ?? null,
    memberName: c?.memberName ?? null,
    locationId: source === 'kiosk' ? 'loc-training' : null,
    locationName: source === 'kiosk' ? 'Training Room' : null,
    operatorId: source === 'station' ? 'u-morgan' : null,
    operatorName: source === 'station' ? 'Pat Morgan' : null,
    targetType: event ? 'event' : null,
    targetId: event ? `ev-${id}` : null,
    targetName: event,
  };
};

const tapList = (rows: TapRow[]) => ({ items: rows.map(tap1), total: rows.length, limit: 50, offset: 0 });

const READERS = {
  items: [
    {
      locationId: 'loc-training',
      name: 'Training Room',
      building: 'Station 1',
      roomNumber: '104',
      readerEnabled: true,
      taps: 23,
      refusals: 2,
      lastTapAt: at(0, 18, 52),
    },
    {
      locationId: 'loc-bay',
      name: 'Apparatus Bay',
      building: 'Station 1',
      roomNumber: null,
      readerEnabled: true,
      taps: 9,
      refusals: 0,
      lastTapAt: at(2, 7, 15),
    },
    {
      locationId: 'loc-hall',
      name: 'Meeting Hall',
      building: 'Station 2',
      roomNumber: '201',
      readerEnabled: false,
      taps: 0,
      refusals: 0,
      lastTapAt: null,
    },
  ],
  days: 7,
  cardsEnabled: true,
  canSwitch: true,
  canSeeMembers: true,
};

const EVENTS_SUMMARY = {
  moduleKey: 'events',
  generatedAt: new Date().toISOString(),
  timezone: ZONE,
  metrics: [
    { key: 'upcoming_events', label: 'Upcoming', value: '3', context: 'in the next 30 days', fixed: false },
    { key: 'rsvps_this_week', label: 'RSVPs this week', value: '6', context: '6 going', fixed: false },
    {
      key: 'check_ins_logged',
      label: 'Check-ins logged',
      value: '18',
      context: 'logged in the last 30 days',
      fixed: false,
    },
    { key: 'needs_attention', label: 'Needs attention', value: '0', context: 'nothing waiting', fixed: true },
  ],
  attention: [],
};

const refuse = (route: Route) => route.fulfill({ status: 405, body: '' });

async function mock(page: Page) {
  await page.route('**/api/v1/integrations/connected**', (route) =>
    json(route, [{ integration_type: 'nfc-id-cards', status: 'connected', enabled: true }])
  );
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/nfc-tags**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^.*\/api\/v1/, '');
    if (request.method() !== 'GET') return refuse(route);
    if (path === '/nfc-tags') return json(route, { items: cards(), total: CARDS.length });
    if (path === '/nfc-tags/coverage') return json(route, coverage());
    if (path === '/nfc-tags/taps') return json(route, tapList(TAPS));
    if (path === '/nfc-tags/settings') return json(route, { tapRetentionMonths: 24 });
    return route.fulfill({ status: 404, body: '' });
  });
  await page.route('**/api/v1/nfc-activity/**', (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^.*\/api\/v1/, '');
    if (path === '/nfc-activity/readers') return json(route, READERS);
    if (path === '/nfc-activity/readers/loc-training/taps')
      return json(route, { ...tapList(TAPS.filter((t) => t[5] === 'kiosk')), limit: 25 });
    if (path === '/nfc-activity/event-taps') return json(route, tapList(TAPS.filter((t) => t[7] !== null)));
    return route.fulfill({ status: 404, body: '' });
  });
  await page.route('**/api/v1/admin-hub/events/summary**', (route) => json(route, EVENTS_SUMMARY));
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 03-admin-15-id-cards', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto('/members/admin/id-cards');

  const main = page.getByRole('main');
  const tabs = main.getByRole('tablist', { name: 'ID card areas' });
  await expect(main.getByRole('heading', { name: 'ID Cards', exact: true })).toBeVisible();
  await expect(main.getByText('Dana Smith').first()).toBeVisible();
  await settle(page);

  await recordShots(page, '03-admin-15-id-cards', async (shot) => {
    await shot('cards', async () => {
      await expect(main.getByText('Lee Walsh').first()).toBeVisible();
    });

    await shot('select', async () => {
      await tap(page, main.getByRole('checkbox', { name: 'Select card ending 3B9E' }));
      await tap(page, main.getByRole('checkbox', { name: 'Select card ending C615' }));
      const bar = main.getByRole('region', { name: 'Actions for selected cards' });
      await expect(bar.getByText('2 selected')).toBeVisible();
      await expect(bar.getByRole('button', { name: 'Report lost' })).toBeVisible();
      await expect(main.getByRole('checkbox', { name: 'Select card ending 90AB' })).toBeDisabled();
      await centre(page, bar);
    });

    await shot('auto', async () => {
      await tap(page, main.getByRole('button', { name: 'Clear selection' }));
      const note = main.getByText('Holder left — returns if they rejoin');
      await expect(note).toBeVisible();
      await centre(page, note);
    });

    await shot('coverage', async () => {
      await tap(page, tabs.getByRole('tab', { name: 'Coverage' }));
      await expect(main.getByRole('heading', { name: /Current members without a working card/ })).toBeVisible();
      await expect(main.getByRole('heading', { name: /Cards held by former members/ })).toBeVisible();
      await expect(main.getByText('Chris Reyes').first()).toBeVisible();
      await settle(page);
      await centre(page, main.getByRole('heading', { name: /Cards held by former members/ }));
    });

    await shot('taps', async () => {
      await tap(page, tabs.getByRole('tab', { name: 'Tap log' }));
      await expect(main.getByText('Unknown card 3f9a1c2b')).toBeVisible();
      await expect(main.getByRole('button', { name: 'Export CSV' })).toBeEnabled();
      await settle(page);
      await centre(page, main.getByText('Unknown card 3f9a1c2b'));
    });

    await shot('settings', async () => {
      await tap(page, tabs.getByRole('tab', { name: 'Settings' }));
      const field = main.getByLabel('Keep the tap log for (months)');
      await expect(field).toHaveValue('24');
      await expect(main.getByText(/Between 3 and 84 months/)).toBeVisible();
      await settle(page);
    });

    await shot(
      'readers',
      async () => {
        await page.goto('/locations/card-readers');
        await expect(main.getByRole('heading', { name: 'Card Readers', exact: true })).toBeVisible();
        await expect(main.getByText(/2 of 3 rooms have a reader turned on/)).toBeVisible();
        await settle(page);
      },
      async () => {
        await settle(page);
      }
    );

    await shot('recent', async () => {
      await tap(page, main.getByRole('button', { name: 'Recent taps' }).first());
      await expect(main.getByText('Unknown card 3f9a1c2b')).toBeVisible();
      await settle(page);
      await centre(page, main.getByText('Unknown card 3f9a1c2b'));
    });

    await shot('checkins', async () => {
      await page.goto('/events/admin?tab=card_checkins');
      await expect(main.getByText('Public CPR Class').first()).toBeVisible();
      await expect(main.getByText('Unknown card 3f9a1c2b')).toHaveCount(0);
      await settle(page);
      await centre(page, main.getByText('Station 1 Business Meeting').first());
    });
  });
});
