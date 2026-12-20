import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
  choose,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8GE — "Every NFC Tag in One List", on a phone, as a quartermaster
 * (inventory.manage), in a Central-time department with NFC tag tracking on.
 *
 * Inventory Administration → NFC Tag Register (InventoryNfcRegisterPage at
 * /inventory/admin/nfc/tags) lists six tags in the backend's order (target
 * name, then linked time; `InventoryNfcRegisterService.list_tags`): item tags
 * with their last staff tap, a shelf tag and a compartment tag reading "Not
 * recorded", and one coat tag already Lost, offering Mark found.
 *
 * Ticking two tags and Mark lost in the "2 selected" bar is asserted to POST
 * /inventory/nfc-tags/bulk-status with exactly { tag_ids, status: "lost" }.
 * Move on the size L coat's tag opens "Move tag …0002", searching items only
 * (`kind=item`), and Move tag is asserted to POST { item_id } for the size XL
 * coat. Unlink on the lost coat tag asks "Unlink this NFC tag?" and Unlink tag
 * is asserted to DELETE that tag. Status → Lost, then CSV, is asserted to GET
 * the export with status=lost and no other filter.
 *
 * The closing line (checklist managers see compartment tags only) is
 * `_register_kinds` in backend/app/api/v1/endpoints/inventory_nfc.py and the
 * page's `seesEveryKind`; it is narrated over the register, not staged.
 *
 * Tags show only the four-character preview the API returns, and every preview
 * is an obviously invented sequence (0001-0006), never a real serial. Every GET
 * the fixtures' catch-all answers with `{}` is recorded and fails the capture.
 * The browser's clock is fixed. Every name, item and serial is invented.
 */

const iso = (d: Date) => d.toISOString();
const TODAY = zoneDay(0);
const NOW = zoned(TODAY, 10, 0);
const at = (daysAgo: number, hour: number, minute: number) => iso(zoned(zoneDay(-daysAgo), hour, minute));
const LINKER = 'Alex Rivera';

const PERMISSIONS = [...TEST_USER.permissions, 'inventory.view', 'inventory.manage'];

type Kind = 'item' | 'storage_area' | 'compartment';
interface Tag {
  id: string;
  kind: Kind;
  target: string;
  targetId: string;
  template?: string;
  label: string | null;
  uid: string;
  status: 'active' | 'lost';
  linkedAt: string;
  lastTap: string | null;
}

const TAGS: Tag[] = [
  {
    id: 'tag-coat-l',
    kind: 'item',
    target: 'Bunker coat, size L',
    targetId: 'item-coat-l',
    label: 'Collar',
    uid: '0002',
    status: 'active',
    linkedAt: at(60, 9, 10),
    lastTap: at(3, 7, 42),
  },
  {
    id: 'tag-coat-m',
    kind: 'item',
    target: 'Bunker coat, size M',
    targetId: 'item-coat-m',
    label: 'Collar',
    uid: '0003',
    status: 'lost',
    linkedAt: at(60, 9, 14),
    lastTap: at(41, 18, 5),
  },
  {
    id: 'tag-cab',
    kind: 'compartment',
    target: 'Cab',
    targetId: 'comp-cab',
    template: 'Engine 1 Daily Check',
    label: 'Cab door',
    uid: '0005',
    status: 'active',
    linkedAt: at(45, 14, 0),
    lastTap: null,
  },
  {
    id: 'tag-shelf',
    kind: 'storage_area',
    target: 'Gear room, shelf B',
    targetId: 'area-shelf-b',
    label: 'Shelf edge',
    uid: '0004',
    status: 'active',
    linkedAt: at(50, 11, 30),
    lastTap: null,
  },
  {
    id: 'tag-cylinder',
    kind: 'item',
    target: 'Air cylinder, spare',
    targetId: 'item-cylinder',
    label: 'Cylinder neck',
    uid: '0001',
    status: 'active',
    linkedAt: at(58, 10, 0),
    lastTap: at(1, 16, 20),
  },
  {
    id: 'tag-monitor',
    kind: 'item',
    target: 'Air monitor, four-gas',
    targetId: 'item-monitor',
    label: 'Clip',
    uid: '0006',
    status: 'active',
    linkedAt: at(58, 10, 5),
    lastTap: at(12, 13, 15),
  },
];

const COATS = [
  { id: 'item-coat-l', name: 'Bunker coat, size L', detail: 'S/N BC-2210' },
  { id: 'item-coat-m', name: 'Bunker coat, size M', detail: 'S/N BC-1042' },
  { id: 'item-coat-xl', name: 'Bunker coat, size XL', detail: 'S/N BC-2215' },
];

function wire(tag: Tag) {
  return {
    id: tag.id,
    item_id: tag.kind === 'item' ? tag.targetId : null,
    storage_area_id: tag.kind === 'storage_area' ? tag.targetId : null,
    check_compartment_id: tag.kind === 'compartment' ? tag.targetId : null,
    uid_preview: tag.uid,
    credential_type: 'serial',
    label: tag.label,
    status: tag.status,
    linked_by: 'user-rivera',
    linked_by_name: LINKER,
    linked_at: tag.linkedAt,
    kind: tag.kind,
    target_name: tag.target,
    template_name: tag.template ?? null,
    last_scanned_at: tag.kind === 'item' ? tag.lastTap : null,
  };
}

const state = {
  tags: TAGS.map((t) => ({ ...t })),
  bulk: [] as unknown[],
  moves: [] as { path: string; body: unknown }[],
  unlinks: [] as string[],
  exports: [] as Record<string, string>[],
  targetSearches: [] as Record<string, string>[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

function register(params: URLSearchParams) {
  const kind = params.get('kind');
  const status = params.get('status');
  const search = params.get('search')?.toLowerCase();
  return state.tags
    .filter((t) => !kind || t.kind === kind)
    .filter((t) => !status || t.status === status)
    .filter((t) => !search || `${t.target} ${t.label ?? ''} ${t.template ?? ''}`.toLowerCase().includes(search))
    .sort((a, b) => a.target.localeCompare(b.target) || a.linkedAt.localeCompare(b.linkedAt))
    .map(wire);
}

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['inventory'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  // The administration layout's badge counts: nothing waiting.
  await page.route('**/api/v1/inventory/setup/status', (route) =>
    json(route, { rooms: 3, storage_areas: 12, categories: 9, items: 240, is_complete: true })
  );
  await page.route('**/api/v1/inventory/requests**', (route) =>
    json(route, { requests: [], total: 0, skip: 0, limit: 50 })
  );
  await page.route('**/api/v1/inventory/checkout/overdue**', (route) => json(route, { checkouts: [], total: 0 }));
  await page.route('**/api/v1/inventory/clearances**', (route) => json(route, { clearances: [], total: 0 }));
  for (const list of ['return-requests', 'maintenance/due', 'write-offs', 'reorder-requests']) {
    await page.route(`**/api/v1/inventory/${list}**`, (route) => json(route, []));
  }
  await page.route('**/api/v1/inventory/nfc/settings', (route) => json(route, { enabled: true }));
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/inventory/nfc-tags'),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname.replace(/^\/api\/v1\/inventory\/nfc-tags/, '');
      const method = req.method();
      if (method !== 'GET') state.writes.push(`${method} /inventory/nfc-tags${path}`);

      if (path === '' && method === 'GET') {
        const items = register(url.searchParams);
        return json(route, { items, total: items.length });
      }
      if (path === '/export' && method === 'GET') {
        state.exports.push(Object.fromEntries(url.searchParams));
        const rows = register(url.searchParams);
        const csv = ['Kind,Tagged,Checklist,Label,Tag,Status,Linked by,Linked,Last tapped']
          .concat(
            rows.map((r) =>
              [r.kind, r.target_name, r.template_name ?? '', r.label ?? '', `…${r.uid_preview}`].join(',')
            )
          )
          .join('\n');
        return route.fulfill({ status: 200, contentType: 'text/csv', body: csv });
      }
      if (path === '/move-targets' && method === 'GET') {
        state.targetSearches.push(Object.fromEntries(url.searchParams));
        return json(route, { items: url.searchParams.get('kind') === 'item' ? COATS : [] });
      }
      if (path === '/bulk-status' && method === 'POST') {
        const body = req.postDataJSON() as { tag_ids: string[]; status: 'active' | 'lost' };
        state.bulk.push(body);
        const updated = state.tags.filter((t) => body.tag_ids.includes(t.id));
        updated.forEach((t) => (t.status = body.status));
        return json(route, { updated: updated.map(wire), failed: [] });
      }
      const move = /^\/([^/]+)\/move$/.exec(path);
      if (move && method === 'POST') {
        const body = req.postDataJSON() as { item_id: string };
        state.moves.push({ path: `/inventory/nfc-tags${path}`, body });
        const tag = state.tags.find((t) => t.id === move[1]);
        const coat = COATS.find((c) => c.id === body.item_id);
        if (!tag || !coat) return json(route, { detail: 'Not found' }, 404);
        tag.targetId = coat.id;
        tag.target = coat.name;
        return json(route, wire(tag));
      }
      const one = /^\/([^/]+)$/.exec(path);
      if (one && method === 'DELETE') {
        state.unlinks.push(one[1] ?? '');
        state.tags = state.tags.filter((t) => t.id !== one[1]);
        return route.fulfill({ status: 204, body: '' });
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE, acceptDownloads: true });

test('capture 8ge-nfc-tag-register', async ({ page }) => {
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
  await page.goto('/inventory/admin/nfc/tags');

  const main = page.getByRole('main');
  const heading = main.getByRole('heading', { name: 'NFC Tag Register' });
  const row = (uid: string) => main.locator('tbody tr').filter({ hasText: `…${uid}` });
  await row('0006').waitFor();
  await settle(page);

  await recordShots(page, '8ge-nfc-tag-register', async (shot) => {
    await shot('hook', async () => {
      await centre(page, heading);
      await page.waitForTimeout(1000);
    });

    await shot('rows', async () => {
      await expect(row('0001')).toContainText('Air cylinder, spare');
      await centre(page, row('0001'));
      await page.waitForTimeout(1200);
      await expect(row('0003').getByText('Lost', { exact: true })).toBeVisible();
      await expect(main.getByRole('button', { name: 'Mark found: tag …0003' })).toBeVisible();
      await centre(page, row('0003'));
      await page.waitForTimeout(1200);
      await expect(row('0005')).toContainText('Compartment · Engine 1 Daily Check');
      await expect(row('0005')).toContainText('Not recorded');
      await centre(page, row('0005'));
      await page.waitForTimeout(1200);
      await expect(row('0004')).toContainText('Storage area');
      await centre(page, row('0004'));
      await page.waitForTimeout(800);
    });

    await shot('lost', async () => {
      await centre(page, row('0001'));
      await tap(page, main.getByRole('checkbox', { name: 'Select tag ending 0001' }));
      await tap(page, main.getByRole('checkbox', { name: 'Select tag ending 0006' }));
      const bar = main.getByRole('region', { name: 'Actions for selected tags' });
      await expect(bar).toContainText('2 selected');
      await tap(page, bar.getByRole('button', { name: 'Mark lost', exact: true }));
      await expect.poll(() => state.bulk.length).toBe(1);
      expect(state.bulk[0]).toEqual({ tag_ids: ['tag-cylinder', 'tag-monitor'], status: 'lost' });
      await expect(page.getByText('2 tags marked lost')).toBeVisible();
      await expect(bar).toHaveCount(0);
      await expect(row('0001').getByText('Lost', { exact: true })).toBeVisible();
      await expect(main.getByRole('button', { name: 'Mark found: tag …0001' })).toBeVisible();
      await page.waitForTimeout(300);
    });

    await shot('move', async () => {
      const open = main.getByRole('button', { name: 'Move tag …0002' });
      await centre(page, open);
      await page.waitForTimeout(200);
      await tap(page, open);
      const dialog = page.getByRole('dialog', { name: 'Move tag …0002' });
      await expect(dialog).toContainText('Now on Bunker coat, size L');
      await expect(dialog.getByRole('radio', { name: /Bunker coat, size L \(current\)/ })).toBeDisabled();
      expect(state.targetSearches).toEqual([{ kind: 'item' }]);
      await page.waitForTimeout(800);
      await tap(page, dialog.getByRole('radio', { name: /Bunker coat, size XL/ }));
      await page.waitForTimeout(300);
      await tap(page, dialog.getByRole('button', { name: 'Move tag', exact: true }));
      await expect.poll(() => state.moves.length).toBe(1);
      expect(state.moves[0]).toEqual({
        path: '/inventory/nfc-tags/tag-coat-l/move',
        body: { item_id: 'item-coat-xl' },
      });
      await expect(page.getByText('Tag …0002 moved to Bunker coat, size XL')).toBeVisible();
      await expect(dialog).toHaveCount(0);
      await expect(row('0002')).toContainText('Bunker coat, size XL');
      await centre(page, row('0002'));
      await page.waitForTimeout(300);
    });

    await shot('unlink', async () => {
      const unlink = main.getByRole('button', { name: 'Unlink tag …0003' });
      await centre(page, unlink);
      await page.waitForTimeout(200);
      await tap(page, unlink);
      const dialog = page.getByRole('dialog', { name: 'Unlink this NFC tag?' });
      await expect(dialog).toContainText(
        'Tapping tag …0003 will no longer find Bunker coat, size M. The tag itself is not erased, and can be linked again elsewhere.'
      );
      await page.waitForTimeout(1000);
      await tap(page, dialog.getByRole('button', { name: 'Unlink tag', exact: true }));
      await expect.poll(() => state.unlinks).toEqual(['tag-coat-m']);
      await expect(page.getByText('Tag unlinked')).toBeVisible();
      await expect(row('0003')).toHaveCount(0);
      await page.waitForTimeout(300);
    });

    await shot('csv', async () => {
      const statusFilter = main.locator('#nfc-register-status');
      await centre(page, statusFilter);
      await page.waitForTimeout(200);
      await choose(page, statusFilter, 'lost');
      await expect(main.locator('tbody tr')).toHaveCount(2);
      await page.waitForTimeout(400);
      const csv = main.getByRole('button', { name: 'CSV', exact: true });
      await centre(page, csv);
      const file = page.waitForEvent('download');
      await tap(page, csv);
      await file;
      await expect(page.getByText('CSV exported')).toBeVisible();
      expect(state.exports).toEqual([{ status: 'lost' }]);
      await page.waitForTimeout(300);
    });

    await shot('scope', async () => {
      await centre(page, heading);
      await page.waitForTimeout(500);
    });
  });

  expect(state.writes).toEqual([
    'POST /inventory/nfc-tags/bulk-status',
    'POST /inventory/nfc-tags/tag-coat-l/move',
    'DELETE /inventory/nfc-tags/tag-coat-m',
  ]);
  expect([...state.unmocked]).toEqual([]);
});
