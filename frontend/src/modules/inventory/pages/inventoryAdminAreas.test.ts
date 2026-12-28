/**
 * Inventory Administration's areas, and the agreement between the routes that
 * draw the hub's header and the list that says which ones do.
 *
 * A destination is marked "outside" when its route is not in
 * `INVENTORY_ADMIN_SHELL_PATHS`, and the strip tells the officer so. If the
 * list and the routes drift, a page in the strip either claims to stay in the
 * hub and then drops the header, or wears the header while the strip says it
 * opens its own page.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { QUARTERMASTER_PATHS } from '../../../components/layout/adminNavigation';
import { INVENTORY_HUB_CARDS, INVENTORY_HUB_SECTIONS } from './inventoryHubCards';
import {
  HEADLINE_METRICS_PATH,
  INVENTORY_ADMIN_AREAS,
  INVENTORY_ADMIN_SHELL_PATHS,
  QUARTERMASTER_AREAS,
  QUARTERMASTER_SHELL_PATHS,
  inventoryAdminAreasFor,
  quartermasterAreasFor,
  resolveInventoryAdminLocation,
} from './inventoryAdminAreas';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const routesSource = fs.readFileSync(path.join(HERE, '..', 'routes.tsx'), 'utf8');

/** Every path in the inventory routes whose element is drawn inside the layout. */
const wrappedRoutes = (layout: string): string[] => {
  const matches = [...routesSource.matchAll(/path="([^"]+)"/g)];
  return matches.flatMap((match, index) => {
    const next = matches[index + 1]?.index ?? routesSource.length;
    const block = routesSource.slice(match.index, next);
    return block.includes(`<${layout}>`) ? [match[1] ?? ''] : [];
  });
};

const everyArea = () => [
  ...inventoryAdminAreasFor(INVENTORY_HUB_CARDS, true),
  ...quartermasterAreasFor(INVENTORY_HUB_CARDS),
];

describe('inventory admin areas', () => {
  it('gives every card section but the supply lines exactly one area', () => {
    const sections = [...INVENTORY_ADMIN_AREAS, ...QUARTERMASTER_AREAS].flatMap((area) =>
      area.section ? [area.section] : []
    );
    expect([...sections].sort()).toEqual(INVENTORY_HUB_SECTIONS.filter((s) => s !== 'Supply lines').sort());
  });

  it('files every card but the supply lines under an area', () => {
    const filed = new Set(everyArea().flatMap((area) => area.destinations.map((destination) => destination.id)));
    const unfiled = INVENTORY_HUB_CARDS.filter((card) => card.section !== 'Supply lines' && !filed.has(card.id));
    expect(unfiled.map((card) => card.id)).toEqual([]);
  });

  it('drops an area left with no page, but never Overview', () => {
    const areas = inventoryAdminAreasFor([], false);
    expect(areas.map((area) => area.id)).toEqual(['overview']);
    expect(areas[0]?.destinations.map((destination) => destination.id)).toEqual(['dashboard']);
  });

  it('offers Headline Metrics only to the grant that can read and save it', () => {
    const overview = (canManage: boolean) =>
      inventoryAdminAreasFor(INVENTORY_HUB_CARDS, canManage)
        .find((area) => area.id === 'overview')
        ?.destinations.map((destination) => destination.id);

    expect(overview(true)).toEqual(['dashboard', 'metrics']);
    expect(overview(false)).toEqual(['dashboard']);
  });

  it('marks a page outside the header by its route, not by its label', () => {
    const outside = new Map(everyArea().flatMap((area) => area.destinations.map((d) => [d.id, d.outside] as const)));
    expect(outside.get('requests')).toBe(false);
    expect(outside.get('items')).toBe(false);
    expect(outside.get('storage-areas')).toBe(true);
    expect(outside.get('nfc-kiosk')).toBe(true);
    expect(outside.get('store')).toBe(true);
  });
});

describe('header routes', () => {
  const LAYOUTS = [
    // The hub page draws its own layout rather than being wrapped by its route.
    {
      layout: 'InventoryAdminLayout',
      listed: [...INVENTORY_ADMIN_SHELL_PATHS].filter((route) => route !== '/inventory/admin'),
    },
    { layout: 'QuartermasterLayout', listed: [...QUARTERMASTER_SHELL_PATHS] },
  ];

  it.each(LAYOUTS)('wraps exactly the routes the $layout list names', ({ layout, listed }) => {
    // Guards the parser: matching nothing would agree with an empty list.
    expect(listed.length).toBeGreaterThan(5);
    expect(wrappedRoutes(layout).sort()).toEqual([...listed].sort());
  });

  it.each(LAYOUTS)('puts $layout inside each gate rather than around it', ({ layout }) => {
    for (const route of wrappedRoutes(layout)) {
      const start = routesSource.indexOf(`path="${route}"`);
      const block = routesSource.slice(start, routesSource.indexOf(`<${layout}>`, start));
      expect(block, `${route} draws the header before its ProtectedRoute`).toContain('<ProtectedRoute');
    }
  });
});

describe('the Quartermaster', () => {
  it('opens on the Desk, whatever else the viewer may open', () => {
    expect(quartermasterAreasFor([]).map((area) => area.id)).toEqual(['desk']);
  });

  it('keeps its menu entry current on every page its tabs offer', () => {
    // The pages kept their addresses, so nothing about the URL says which
    // entry a page belongs to: a tab missing from the menu's list would light
    // up Inventory Administration instead.
    const offered = quartermasterAreasFor(INVENTORY_HUB_CARDS).flatMap((area) => area.destinations.map((d) => d.path));
    expect(offered.filter((route) => !QUARTERMASTER_PATHS.includes(route))).toEqual([]);
    expect([...QUARTERMASTER_SHELL_PATHS].filter((route) => !QUARTERMASTER_PATHS.includes(route))).toEqual([]);
  });

  it('places its pages under their tabs, and an unknown one on the Desk', () => {
    const areas = quartermasterAreasFor(INVENTORY_HUB_CARDS);
    const at = (pathname: string) => resolveInventoryAdminLocation(pathname, '', areas);
    expect(at('/inventory/admin/quartermaster')).toEqual({ areaId: 'desk', destinationId: 'desk' });
    expect(at('/inventory/checkouts')).toEqual({ areaId: 'loans', destinationId: 'checkouts' });
    expect(at('/inventory/admin/returns')).toEqual({ areaId: 'requests', destinationId: 'returns' });
    expect(at('/inventory/admin/charges')).toEqual({ areaId: 'losses', destinationId: 'charges' });
    expect(at('/somewhere/else')).toEqual({ areaId: 'desk', destinationId: null });
  });
});

describe('resolveInventoryAdminLocation', () => {
  const resolve = (pathname: string, search = '', canManage = true) =>
    resolveInventoryAdminLocation(pathname, search, inventoryAdminAreasFor(INVENTORY_HUB_CARDS, canManage));

  it('reads the hub as Overview’s dashboard', () => {
    expect(resolve('/inventory/admin')).toEqual({ areaId: 'overview', destinationId: 'dashboard' });
  });

  it('reads ?tab=settings as Headline Metrics, the address it had before the areas', () => {
    expect(HEADLINE_METRICS_PATH).toBe('/inventory/admin?tab=settings');
    expect(resolve('/inventory/admin', '?tab=settings')).toEqual({ areaId: 'overview', destinationId: 'metrics' });
  });

  it('reads ?tab=settings as the dashboard for a viewer the metrics page refuses', () => {
    expect(resolve('/inventory/admin', '?tab=settings', false)).toEqual({
      areaId: 'overview',
      destinationId: 'dashboard',
    });
  });

  it('keeps a supply line’s filtered list on All Items', () => {
    expect(resolve('/inventory/admin/items', '?item_type=ppe')).toEqual({ areaId: 'catalog', destinationId: 'items' });
  });

  it('finds a page in its own area', () => {
    expect(resolve('/inventory/admin/reorder')).toEqual({ areaId: 'catalog', destinationId: 'reorder' });
    expect(resolve('/inventory/admin/checklists/reports')).toEqual({
      areaId: 'readiness',
      destinationId: 'check-reports',
    });
    expect(resolve('/inventory/admin/nfc/tags')).toEqual({ areaId: 'tools', destinationId: 'nfc-register' });
  });

  it('shows a page beneath a destination under that destination', () => {
    // Catalog Links and Checklist Settings are reached from Equipment
    // Checklists, not from the strip; inside the header they must still mark
    // where they sit rather than reading as the Overview.
    expect(resolve('/inventory/admin/checklists/catalog-links')).toEqual({
      areaId: 'readiness',
      destinationId: 'checklists',
    });
    expect(resolve('/inventory/admin/checklists/settings')).toEqual({
      areaId: 'readiness',
      destinationId: 'checklists',
    });
  });

  it('falls back to Overview, with no page, for a path no destination names', () => {
    expect(resolve('/inventory/admin/nowhere')).toEqual({ areaId: 'overview', destinationId: null });
  });
});
