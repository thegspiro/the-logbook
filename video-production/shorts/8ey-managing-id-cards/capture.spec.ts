import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8EY — "Manage Every ID Card at Once", on a phone, for a card clerk
 * holding members.manage_id_cards, in a Central-time department.
 *
 * Members › ID Cards (/members/admin/id-cards, MemberIdCardsAdminPage). The
 * Cards tab (CardRosterTab) lists every card; ticking Riya Patel's and Jordan
 * Lee's raises the "Actions for selected cards" bar, while Sam Ortiz's lost
 * card cannot be ticked. **Suspend** is asserted to send exactly
 * `POST /nfc-tags/bulk-status` with `{ tag_ids: [patel, lee], status:
 * "suspended", revoked_reason: "Suspended by an officer" }`. Chris Reyes's card
 * reads "Holder left — returns if they rejoin" (autoSuspended, set by
 * nfc_card_status_sync when he was dropped).
 *
 * The Coverage tab (CoverageTab, `GET /nfc-tags/coverage?unused_days=180`) is
 * computed from the same mocked state the server would read: once Patel and
 * Lee hold only suspended cards they are current members without a working
 * card. Revoking Reyes's card under Cards held by former members is asserted
 * to send `{ tag_ids: [reyes], status: "revoked", revoked_reason: "Holder is
 * no longer a member" }`, and the list then reads None. Morgan Kim's card,
 * last tapped 200 days ago, is the unused one.
 *
 * Cards show only an invented four-character preview, as the API returns. The
 * browser's clock is fixed. Every GET the fixtures' catch-all answers with
 * `{}` is recorded and fails the capture. Every name is invented; no QR code
 * or app address is on screen.
 */

const ORG = 'org-1';
const iso = (d: Date) => d.toISOString();
const TODAY = zoneDay(0);
const NOW = zoned(TODAY, 10, 30);
const at = (daysAgo: number, hour: number, minute: number) => iso(zoned(zoneDay(-daysAgo), hour, minute));

const PERMISSIONS = [...TEST_USER.permissions, 'members.manage_id_cards'];

interface Card {
  id: string;
  userId: string;
  memberName: string;
  uidPreview: string;
  credentialType: 'serial' | 'written';
  label: string | null;
  status: 'active' | 'suspended' | 'lost' | 'revoked';
  lastUsedDaysAgo: number | null;
  autoSuspended: boolean;
  /** The holder's membership status, for the coverage lists. */
  memberStatus: string;
}

const CARDS: Card[] = [
  {
    id: 'c-smith',
    userId: 'u-smith',
    memberName: 'Dana Smith',
    uidPreview: 'A41C',
    credentialType: 'serial',
    label: null,
    status: 'active',
    lastUsedDaysAgo: 0,
    autoSuspended: false,
    memberStatus: 'active',
  },
  {
    id: 'c-patel',
    userId: 'u-patel',
    memberName: 'Riya Patel',
    uidPreview: '3B9E',
    credentialType: 'serial',
    label: null,
    status: 'active',
    lastUsedDaysAgo: 2,
    autoSuspended: false,
    memberStatus: 'active',
  },
  {
    id: 'c-lee',
    userId: 'u-lee',
    memberName: 'Jordan Lee',
    uidPreview: 'C615',
    credentialType: 'written',
    label: 'Key fob',
    status: 'active',
    lastUsedDaysAgo: 4,
    autoSuspended: false,
    memberStatus: 'active',
  },
  {
    id: 'c-kim',
    userId: 'u-kim',
    memberName: 'Morgan Kim',
    uidPreview: '58F0',
    credentialType: 'serial',
    label: null,
    status: 'active',
    lastUsedDaysAgo: 200,
    autoSuspended: false,
    memberStatus: 'active',
  },
  {
    id: 'c-reyes',
    userId: 'u-reyes',
    memberName: 'Chris Reyes',
    uidPreview: 'E2D7',
    credentialType: 'serial',
    label: null,
    status: 'suspended',
    lastUsedDaysAgo: 41,
    autoSuspended: true,
    memberStatus: 'dropped_voluntary',
  },
  {
    id: 'c-ortiz',
    userId: 'u-ortiz',
    memberName: 'Sam Ortiz',
    uidPreview: '90AB',
    credentialType: 'serial',
    label: null,
    status: 'lost',
    lastUsedDaysAgo: 63,
    autoSuspended: false,
    memberStatus: 'active',
  },
  {
    id: 'c-walsh',
    userId: 'u-walsh',
    memberName: 'Lee Walsh',
    uidPreview: '1F4D',
    credentialType: 'serial',
    label: null,
    status: 'revoked',
    lastUsedDaysAgo: 210,
    autoSuspended: false,
    memberStatus: 'dropped_voluntary',
  },
];

/** Current members with no card at all. */
const CARDLESS = [
  { userId: 'u-nguyen', memberName: 'Jamie Nguyen', membershipNumber: '061', memberStatus: 'active' },
  { userId: 'u-okafor', memberName: 'Ada Okafor', membershipNumber: '058', memberStatus: 'probationary' },
];
const NUMBERS: Record<string, string> = { 'u-patel': '037', 'u-lee': '042', 'u-ortiz': '044', 'u-kim': '029' };
const CURRENT = new Set(['active', 'probationary']);

const state = {
  cards: CARDS.map((c) => ({ ...c })),
  bulk: [] as unknown[],
  writes: [] as string[],
  coverageQueries: [] as string[],
  unmocked: new Set<string>(),
};

// The camelCase NfcTagResponse serializes.
const cardJson = (c: Card) => ({
  id: c.id,
  organizationId: ORG,
  userId: c.userId,
  uidPreview: c.uidPreview,
  credentialType: c.credentialType,
  label: c.label,
  status: c.status,
  issuedAt: at(400, 10, 0),
  lastUsedAt: c.lastUsedDaysAgo === null ? null : at(c.lastUsedDaysAgo, 7, 52),
  revokedAt: c.status === 'active' ? null : at(c.lastUsedDaysAgo ?? 0, 9, 0),
  revokedReason: c.status === 'revoked' ? 'Member left the department' : null,
  issuedBy: 'u-morgan',
  createdAt: at(400, 10, 0),
  updatedAt: at(0, 9, 0),
  autoSuspended: c.autoSuspended,
  memberName: c.memberName,
  issuedByName: 'Pat Morgan',
});

/** What GET /nfc-tags/coverage computes, from the cards as they now stand. */
function coverage(unusedDays: number) {
  const current = state.cards.filter((c) => CURRENT.has(c.memberStatus));
  const withActive = new Set(current.filter((c) => c.status === 'active').map((c) => c.userId));
  const holders = [...new Map(current.map((c) => [c.userId, c])).values()];
  const without = [
    ...CARDLESS,
    ...holders
      .filter((c) => !withActive.has(c.userId))
      .map((c) => ({
        userId: c.userId,
        memberName: c.memberName,
        membershipNumber: NUMBERS[c.userId] ?? null,
        memberStatus: c.memberStatus,
      })),
  ].sort((a, b) => (a.memberName.split(' ')[1] ?? '').localeCompare(b.memberName.split(' ')[1] ?? ''));
  const unused = state.cards.filter(
    (c) => c.status === 'active' && c.lastUsedDaysAgo !== null && c.lastUsedDaysAgo > unusedDays
  );
  const former = state.cards.filter(
    (c) => (c.status === 'active' || c.status === 'suspended') && !CURRENT.has(c.memberStatus)
  );
  const counts = { active: 0, suspended: 0, lost: 0, revoked: 0 };
  for (const c of state.cards) counts[c.status] += 1;
  const withStatus = (c: Card) => ({ ...cardJson(c), memberStatus: c.memberStatus });
  return {
    unusedDays,
    currentMemberCount: holders.length + CARDLESS.length,
    cardCounts: counts,
    membersWithoutCard: without,
    membersWithoutCardTotal: without.length,
    unusedCards: unused.map(withStatus),
    unusedCardsTotal: unused.length,
    formerMemberCards: former.map(withStatus),
    formerMemberCardsTotal: former.length,
  };
}

async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/integrations/connected**', (route) =>
    json(route, [{ integration_type: 'nfc-id-cards', status: 'connected', enabled: true }])
  );
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['integrations'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/nfc-tags**', (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^.*\/api\/v1/, '');
    if (req.method() === 'POST' && path === '/nfc-tags/bulk-status') {
      state.writes.push(`POST ${path}`);
      const body = req.postDataJSON() as { tag_ids: string[]; status: Card['status'] };
      state.bulk.push(body);
      const updated: ReturnType<typeof cardJson>[] = [];
      for (const id of body.tag_ids) {
        const c = state.cards.find((x) => x.id === id);
        if (!c) continue;
        c.status = body.status;
        c.autoSuspended = false;
        updated.push(cardJson(c));
      }
      return json(route, { updated, failed: [] });
    }
    if (req.method() !== 'GET') {
      state.writes.push(`${req.method()} ${path}`);
      return route.fulfill({ status: 405, body: '' });
    }
    if (path === '/nfc-tags') return json(route, { items: state.cards.map(cardJson), total: state.cards.length });
    if (path === '/nfc-tags/coverage') {
      const days = url.searchParams.get('unused_days') ?? '';
      state.coverageQueries.push(days);
      return json(route, coverage(Number(days)));
    }
    return route.fulfill({ status: 404, body: '' });
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ey-managing-id-cards', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await page.clock.setFixedTime(NOW);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto('/members/admin/id-cards');

  const main = page.getByRole('main');
  const tabs = main.getByRole('tablist', { name: 'ID card areas' });
  await expect(main.getByRole('heading', { name: 'ID Cards', exact: true })).toBeVisible();
  await expect(main.getByText('Dana Smith').first()).toBeVisible();
  await settle(page);

  const box = (preview: string) => main.getByRole('checkbox', { name: `Select card ending ${preview}` });
  const row = (name: string) => main.locator('tbody tr').filter({ hasText: name });
  const bar = main.getByRole('region', { name: 'Actions for selected cards' });

  await recordShots(page, '8ey-managing-id-cards', async (shot) => {
    await shot('hook', async () => {
      await expect(tabs.getByRole('tab', { name: 'Cards' })).toHaveAttribute('aria-selected', 'true');
      await page.waitForTimeout(2500);
      await centre(page, row('Dana Smith'));
      await expect(row('Dana Smith').getByText('Active', { exact: true })).toBeVisible();
    });

    await shot('select', async () => {
      await tap(page, box('3B9E'));
      await tap(page, box('C615'));
      await expect(bar.getByText('2 selected')).toBeVisible();
      for (const name of ['Suspend', 'Reactivate', 'Report lost', 'Revoke']) {
        await expect(bar.getByRole('button', { name, exact: true })).toBeVisible();
      }
      await centre(page, bar);
      await page.waitForTimeout(1200);
      await expect(box('90AB')).toBeDisabled();
      await centre(page, row('Sam Ortiz'));
    });

    await shot('suspend', async () => {
      expect(state.bulk).toEqual([]);
      await centre(page, bar);
      await tap(page, bar.getByRole('button', { name: 'Suspend', exact: true }));
      await expect(page.getByText('2 cards updated')).toBeVisible();
      expect(state.bulk).toEqual([
        { tag_ids: ['c-patel', 'c-lee'], status: 'suspended', revoked_reason: 'Suspended by an officer' },
      ]);
      // Suspended cards can still be ticked, so the selection stays.
      await expect(bar.getByText('2 selected')).toBeVisible();
      await expect(row('Riya Patel').getByText('Suspended', { exact: true })).toBeVisible();
      await expect(row('Jordan Lee').getByText('Suspended', { exact: true })).toBeVisible();
      await page.waitForTimeout(600);
      await centre(page, row('Riya Patel'));
    });

    await shot('auto', async () => {
      await tap(page, bar.getByRole('button', { name: 'Clear selection' }));
      await expect(bar).toHaveCount(0);
      const note = row('Chris Reyes').getByText('Holder left — returns if they rejoin');
      await expect(note).toBeVisible();
      await centre(page, note);
    });

    await shot('coverage', async () => {
      await tap(page, tabs.getByRole('tab', { name: 'Coverage' }));
      const heading = main.getByRole('heading', { name: /Current members without a working card/ });
      await expect(heading).toBeVisible();
      expect(state.coverageQueries.at(-1)).toBe('180');
      await expect(main.getByText('2 of 7 current members have a working card.')).toBeVisible();
      const without = main.locator('section[aria-labelledby="coverage-without"]');
      await expect(without.getByRole('button', { name: 'Issue card' })).toHaveCount(5);
      await page.waitForTimeout(1500);
      await centre(page, without.locator('li').filter({ hasText: 'Riya Patel' }));
      await expect(without.getByText('Jordan Lee')).toBeVisible();
    });

    const former = main.locator('section[aria-labelledby="coverage-former"]');

    await shot('former', async () => {
      await centre(page, former.getByRole('heading', { name: /Cards held by former members/ }));
      const reyes = former.locator('li').filter({ hasText: 'Chris Reyes' });
      await expect(reyes.getByText('Dropped voluntary')).toBeVisible();
      await page.waitForTimeout(800);
      const before = state.bulk.length;
      await tap(page, reyes.getByRole('button', { name: 'Revoke', exact: true }));
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByText('Revoke this card?')).toBeVisible();
      await page.waitForTimeout(1200);
      await tap(page, dialog.getByRole('button', { name: 'Revoke', exact: true }));
      await expect(page.getByText('1 revoked')).toBeVisible();
      expect(state.bulk.slice(before)).toEqual([
        { tag_ids: ['c-reyes'], status: 'revoked', revoked_reason: 'Holder is no longer a member' },
      ]);
      await expect(former.getByText('No leaver still holds a card.')).toBeVisible();
    });

    await shot('unused', async () => {
      const unused = main.locator('section[aria-labelledby="coverage-unused"]');
      await expect(unused.getByRole('heading', { name: /Active cards not used in 180 days/ })).toBeVisible();
      await centre(page, unused);
      await expect(unused.getByText('Morgan Kim')).toBeVisible();
      await page.waitForTimeout(1500);
    });
  });

  expect(state.writes).toEqual(['POST /nfc-tags/bulk-status', 'POST /nfc-tags/bulk-status']);
  expect([...state.unmocked]).toEqual([]);
});
