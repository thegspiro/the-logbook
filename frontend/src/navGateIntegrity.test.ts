/**
 * Navigation gate integrity
 *
 * A navigation surface that offers a page the viewer's permissions will not
 * open is worse than one that hides it: the member gets Access Denied with no
 * explanation, from a control the app itself put in front of them. Nothing in
 * the type system connects a nav entry's gate to the gate on the route it
 * targets, so the two drift silently.
 *
 * Three of these shipped together in one change and were caught in review — a
 * nav row advertising `manage` grants the route did not accept, a command
 * palette entry with no gate at all, and a bare `i` keyboard shortcut. They
 * were one mistake made three times, on three surfaces nobody thinks of as
 * "navigation" at once. Hence a test rather than a fourth careful review.
 *
 * Quick Add (`components/layout/quickAddActions.ts`) is the fourth such
 * surface. It gets the strongest form of the check below, because unlike the
 * others its entries are a typed export rather than literals inside a
 * component: every row is resolved against the real route definition rather
 * than against a hand-listed expectation.
 *
 * Two invariants:
 *
 *  1. A nav gate must be a SUBSET of its route's gate. `checkPermission` does
 *     exact match plus module wildcard only — `inventory.manage` does not
 *     imply `inventory.view` — so a superset gate is a promise the route
 *     refuses to keep.
 *  2. Every surface offering the manager-only gear catalogue must gate on
 *     `inventory.manage`.
 */

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MEDICAL_VIEW_PERMISSIONS } from './modules/medical-supplies/routes';
import { APPARATUS_ENTRY_PERMISSIONS } from './modules/apparatus/routes';
import { FACILITY_ENTRY_PERMISSIONS } from './modules/facilities/routes';
import { QUICK_ADD_ACTIONS } from './components/layout/quickAddActions';
import { governanceNavItems } from './components/layout/governanceNavigation';
import { trainingNavItems } from './components/layout/trainingNavigation';
import { EVENTS_NAV_ITEMS } from './components/layout/eventsNavigation';
import { LEGAL_DOCUMENTS_PERMISSIONS } from './modules/governance/routes';
import { barePath, routeGate, routeSources } from './test/routeGates';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)));
const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), 'utf8');

/** Nav entries are object literals; pull the gate that sits with a given path. */
const gatesForPath = (source: string, navPath: string): string[][] => {
  const found: string[][] = [];
  const pathRe = new RegExp(`path: '${navPath.replace(/\//g, '\\/')}',`, 'g');
  for (const match of source.matchAll(pathRe)) {
    // The gate may sit on either side of the path within the same literal.
    const window = source.slice(Math.max(0, match.index - 300), match.index + 300);
    const any = window.match(/anyPermission: \[([^\]]*)\]/);
    const single = window.match(/permission: '([^']+)'/);
    if (any?.[1]) {
      found.push([...any[1].matchAll(/'([^']+)'/g)].map((m) => m[1] as string));
    } else if (single?.[1]) {
      found.push([single[1]]);
    } else {
      found.push([]);
    }
  }
  return found;
};

const NAV_SURFACES = ['components/layout/SideNavigation.tsx', 'components/layout/TopNavigation.tsx'] as const;

/**
 * Where the Operations rows are written. Both navigation surfaces and the
 * section strip on every Operations page draw them from this one list, so the
 * gate checks below read it rather than the surfaces — and the first test
 * proves the surfaces really do draw from it, or a hand-written copy could
 * slip back in beside the list without any gate check seeing it.
 */
const OPERATIONS_SURFACES = ['components/layout/operationsNavigation.ts'] as const;

/**
 * Slice exactly one nav entry, by its label.
 *
 * `gatesForPath` reads a fixed window either side of the path, which bleeds
 * into the neighbouring literal — the Store Admin row sits directly after Gear
 * Admin, so its window picks up `inventory.manage`. Anchoring on the label and
 * stopping at the first closing brace keeps the assertion about one row.
 */
const navEntry = (source: string, label: string, from = 0): string => {
  const start = source.indexOf(`label: '${label}',`, from);
  expect(start, `no '${label}' entry`).toBeGreaterThan(-1);
  return source.slice(start, source.indexOf('}', start));
};

/** Pull the `permission`/`requiresModule`/`module` keys off one palette command. */
const paletteCommand = (source: string, id: string): string => {
  const start = source.indexOf(`id: '${id}',`);
  expect(start, `CommandPalette has no '${id}' command`).toBeGreaterThan(-1);
  // Commands are object literals in one array; stop at the first closing brace
  // that ends this literal rather than a nested one.
  return source.slice(start, source.indexOf('\n  },', start));
};

describe('navigation gates match the routes they target', () => {
  it('draws the Operations rows on both surfaces from the one shared list', () => {
    for (const surface of NAV_SURFACES) {
      expect(read(surface), `${surface}: Operations rows are not the shared list`).toContain(
        'subItems: operationsNavItems(isModuleOn'
      );
    }
    expect(read('components/operations/OperationsPageHeader.tsx')).toContain('operationsNavItems(isModuleOn');
  });

  it('draws the Governance rows on both surfaces from the one shared list', () => {
    for (const surface of NAV_SURFACES) {
      expect(read(surface), `${surface}: Governance rows are not the shared list`).toContain(
        // With the waiver answer, so every surface offers Waiver Requests alike.
        'subItems: governanceNavItems(isModuleOn, waivers.meetings)'
      );
    }
    expect(read('components/governance/GovernancePageHeader.tsx')).toContain(
      'governanceNavItems(isModuleOn, waivers.meetings)'
    );
  });

  it('draws the Training rows on both surfaces from the one shared list', () => {
    for (const surface of NAV_SURFACES) {
      expect(read(surface), `${surface}: Training rows are not the shared list`).toContain(
        'subItems: trainingNavItems(offersSkillsTesting(practicalSkillsMethod), waivers.training)'
      );
    }
    expect(read('components/training/TrainingPageHeader.tsx')).toContain(
      'trainingNavItems(offersSkillsTesting(practicalSkillsMethod), waivers.training)'
    );
  });

  it('gates no Training row beyond the module its routes require', () => {
    // Every Training section's route is gated on the training module alone,
    // which the navigation applies to the group; a permission on a row would
    // hide a page its route opens to every member.
    const sources = routeSources();
    for (const row of trainingNavItems(true)) {
      expect(routeGate(sources, row.path), row.path).toEqual({ permissions: [], module: 'training', exists: true });
      expect(row.permission, row.path).toBeUndefined();
      expect(row.anyPermission, row.path).toBeUndefined();
    }
  });

  it('gates each Events section on exactly its route’s grant', () => {
    const sources = routeSources();
    for (const row of EVENTS_NAV_ITEMS) {
      const gate = routeGate(sources, row.path);
      expect(gate.exists, row.path).toBe(true);
      // A row gates on one grant or on any of several, as the route's
      // ProtectedRoute does (requiredPermission / requiredAnyPermission).
      const rowGate = row.anyPermission ?? (row.permission ? [row.permission] : []);
      expect(rowGate, row.path).toEqual(gate.permissions);
    }
  });

  it('offers Legal Documents on exactly the grants its route accepts, and the org chart to everyone', () => {
    // The list is a typed export, so the row is read as data rather than out
    // of source text; the route gates on the same constant by name.
    const rows = governanceNavItems(() => true);
    const legal = rows.find((row) => row.path === '/governance/legal');
    expect(legal?.anyPermission).toEqual(LEGAL_DOCUMENTS_PERMISSIONS);
    const routeBlock = read('modules/governance/routes.tsx');
    expect(routeBlock).toContain('requiredAnyPermission={LEGAL_DOCUMENTS_PERMISSIONS}');

    // The chart's route is authentication-only on purpose: it is the one
    // governance screen written for the general membership.
    const chart = rows.find((row) => row.path === '/governance/org-chart');
    expect(chart?.permission).toBeUndefined();
    expect(chart?.anyPermission).toBeUndefined();
  });

  it('shares the Facilities route gate with every discovery surface', () => {
    const constantName = 'FACILITY_ENTRY_PERMISSIONS';
    for (const surface of [...OPERATIONS_SURFACES, 'components/ux/CommandPalette.tsx']) {
      const source = read(surface);
      const entry = surface.includes('CommandPalette')
        ? paletteCommand(source, 'facilities')
        : navEntry(source, 'Facilities');
      expect(entry, `${surface}: Facilities does not use the shared route gate`).toContain(constantName);
      expect(source, `${surface}: Facilities gate is not imported`).toContain(
        "import { FACILITY_ENTRY_PERMISSIONS } from '../../modules/facilities/routes'"
      );
    }

    expect(FACILITY_ENTRY_PERMISSIONS).toEqual(['facilities.view', 'facilities.manage']);
  });

  it('shares the Apparatus route gate with every discovery surface', () => {
    // The module's pages are `apparatus.view` OR `apparatus.manage`. Regular
    // members hold neither as of 2026-09-05, and this row carried no gate at
    // all until then — which, with ProtectedRoute answering a permission
    // failure with a full-page Access Denied rather than a redirect, would
    // have made it a link to a dead end for most of the department.
    for (const surface of OPERATIONS_SURFACES) {
      const source = read(surface);
      const entry = navEntry(source, 'Apparatus');
      expect(entry, `${surface}: Apparatus does not use the shared route gate`).toContain(
        'APPARATUS_ENTRY_PERMISSIONS'
      );
      expect(source, `${surface}: Apparatus gate is not imported`).toContain(
        "import { APPARATUS_ENTRY_PERMISSIONS } from '../../modules/apparatus/routes'"
      );
    }

    expect(APPARATUS_ENTRY_PERMISSIONS).toEqual(['apparatus.view', 'apparatus.manage']);
  });

  it('gates the /apparatus route on that same constant', () => {
    // The other half of the check above. `routeGate` reads quoted literals and
    // so cannot see through the shared constant — which is the whole point of
    // using one — so assert the route block references it by name. Nav and
    // route then hold one definition between them and cannot drift.
    const sources = routeSources();
    const start = sources.indexOf('path="/apparatus"');
    expect(start, '/apparatus route not found').toBeGreaterThan(-1);
    const block = sources.slice(start, sources.indexOf('<Route', start));

    expect(block, '/apparatus route does not use the shared gate').toContain('APPARATUS_ENTRY_PERMISSIONS');
    expect(routeGate(sources, '/apparatus').module).toBe('apparatus');
  });

  it('leaves the lightweight apparatus page open to everyone', () => {
    // `/apparatus-basic` is the module-off fallback: a different page, with no
    // ProtectedRoute of its own, reading the auth-only scheduling endpoints
    // that departments without the apparatus module still need for shift
    // staffing. Gating it on `apparatus.view` would take unit definitions away
    // from exactly the departments that have nothing else.
    for (const surface of OPERATIONS_SURFACES) {
      const source = read(surface);
      const at = source.indexOf("path: '/apparatus-basic'");
      expect(at, `${surface}: no /apparatus-basic entry`).toBeGreaterThan(-1);
      const entry = source.slice(source.lastIndexOf('{', at), source.indexOf('}', at));

      expect(entry, `${surface}: /apparatus-basic should carry no gate`).not.toMatch(/\b(anyPermission|permission):/);
    }
  });

  it('offers /medical-supplies only on permissions its route accepts', () => {
    for (const surface of OPERATIONS_SURFACES) {
      const gates = gatesForPath(read(surface), '/medical-supplies');
      expect(gates.length, `${surface} should carry one /medical-supplies entry`).toBe(1);
      const gate = gates[0] ?? [];
      expect(gate.length, `${surface}: /medical-supplies entry has no gate`).toBeGreaterThan(0);

      // Subset, not overlap: any grant that opens the nav row must also open
      // the route, or that row is a link to Access Denied for whoever holds
      // only the grant the route omits.
      const notAccepted = gate.filter((p) => !MEDICAL_VIEW_PERMISSIONS.includes(p));
      expect(notAccepted, `${surface}: gate exceeds MEDICAL_VIEW_PERMISSIONS`).toEqual([]);
    }
  });

  it('does not advertise the stock room on the everyone-grant', () => {
    // `inventory.view` is held by the seeded member and firefighter roles, so
    // including it would put the supply room back in every member's nav.
    for (const surface of OPERATIONS_SURFACES) {
      const gate = gatesForPath(read(surface), '/medical-supplies')[0] ?? [];
      expect(gate, `${surface}: /medical-supplies is gated on the everyone-grant`).not.toContain('inventory.view');
    }
  });

  it('offers the store only where the route would open it', () => {
    // /store and /store/orders both carry requiredPermission="storefront.view"
    // AND requiredModule="storefront" (modules/storefront/routes.tsx).
    for (const surface of NAV_SURFACES) {
      const gates = gatesForPath(read(surface), '/store');
      expect(gates.length, `${surface} should carry a /store entry`).toBeGreaterThan(0);
      expect(
        gates.some((g) => g.includes('storefront.view')),
        `${surface}: no /store entry gated on storefront.view`
      ).toBe(true);
    }

    // Bottom bar — a tab landing on Access Denied is worse than no tab, since
    // the slot fallback would otherwise hand the space to a usable page. The
    // tab list lives beside the bar, shared with the My Account picker.
    const bottom = read('components/layout/bottomNavTabs.ts');
    const storeTab = bottom.slice(bottom.indexOf("path: '/store',"));
    expect(storeTab.slice(0, storeTab.indexOf('},')), 'BottomNavigation /store tab is ungated').toContain(
      "permission: 'storefront.view'"
    );

    // Command palette — both entries, permission and module. 'my-store-orders'
    // shipped with neither even though its route carries both.
    const palette = read('components/ux/CommandPalette.tsx');
    for (const id of ['store', 'my-store-orders']) {
      const block = paletteCommand(palette, id);
      expect(block, `CommandPalette '${id}' offers the store with no permission`).toContain(
        "permission: 'storefront.view'"
      );
      expect(block, `CommandPalette '${id}' ignores the storefront module gate`).toContain(
        "requiresModule: 'storefront'"
      );
    }
  });

  it('keeps the store admin console on storefront.manage', () => {
    // The console requires storefront.manage. `checkPermission` does exact
    // match plus module wildcard, so storefront.view does NOT imply it — a
    // view-gated row here would be a link to Access Denied for every member.
    //
    // It moved to /inventory/admin/store when the store came inside Inventory
    // Administration; /store/admin still redirects there, but a nav row should
    // point at the page rather than at a hop.
    for (const surface of NAV_SURFACES) {
      const entry = navEntry(
        read(surface),
        'Department Store',
        read(surface).indexOf("label: 'Inventory Administration'")
      );
      expect(entry, `${surface}: Store Admin targets the wrong path`).toContain("path: '/inventory/admin/store'");
      expect(entry, `${surface}: Store Admin is not gated on storefront.manage`).toContain(
        "permission: 'storefront.manage'"
      );
      expect(entry, `${surface}: Store Admin is offered on the browse grant`).not.toContain('storefront.view');
    }

    // The bottom bar is member-facing and must not offer the console at all.
    expect(read('components/layout/bottomNavTabs.ts'), 'BottomNavigation offers the store admin console').not.toContain(
      "path: '/store/admin'"
    );
  });

  it('offers the admin hub to the checklist officer whose console it is', () => {
    // `/inventory/admin` accepts the checklist grant because the hub holds the
    // only link to the checklist console. Left on the manage grant alone,
    // these rows meant the seeded officer who holds only the former could
    // reach their own console by typed URL and no other way -- a widened route
    // with no door onto it.
    //
    // Read through `gatesForPath`, which parses the entry's actual gate. An
    // earlier version of this test asserted against raw source text and passed
    // with the gate reverted, because the comment beside it names the grant.
    for (const surface of NAV_SURFACES) {
      const gates = gatesForPath(read(surface), '/inventory/admin');
      expect(gates.length, `${surface} should carry an /inventory/admin entry`).toBeGreaterThan(0);
      for (const gate of gates) {
        expect(gate, `${surface}: /inventory/admin shuts out the checklist officer`).toContain(
          'inventory.check_manage'
        );
        expect(gate, `${surface}: /inventory/admin shuts out the quartermaster`).toContain('inventory.manage');
      }
    }
  });

  it('gates every surface that offers the gear catalogue on inventory.manage', () => {
    // Nav rows.
    for (const surface of OPERATIONS_SURFACES) {
      const gates = gatesForPath(read(surface), '/inventory');
      expect(gates.length, `${surface} should carry a /inventory entry`).toBeGreaterThan(0);
      // The row itself must be manage-gated. (TopNavigation's Operations
      // *group* also carries path: '/inventory', for active-state matching
      // only; it is a dropdown button, never a link, and is not in this list.)
      expect(
        gates.some((g) => g.includes('inventory.manage')),
        `${surface}: no /inventory entry gated on inventory.manage`
      ).toBe(true);
    }

    // Command palette.
    const palette = read('components/ux/CommandPalette.tsx');
    const inventoryCommand = palette.slice(palette.indexOf("id: 'inventory',"));
    const block = inventoryCommand.slice(0, inventoryCommand.indexOf('},'));
    expect(block, 'CommandPalette offers the catalogue with no permission').toContain("permission: 'inventory.manage'");

    // Keyboard shortcut — a bare keypress, with no label to gate.
    const shortcuts = read('hooks/useKeyboardShortcuts.ts');
    expect(shortcuts, "the 'i' shortcut navigates to the catalogue unconditionally").not.toMatch(
      /key: 'i', handler: \(\) => void navigate\('\/inventory'\)/
    );
    expect(shortcuts, "the 'i' shortcut should resolve by permission").toContain(
      "checkPermission)('inventory.manage')"
    );
  });
});

// `routeSources` / `routeGate` moved to `test/routeGates.ts` when the
// inventory hub's card registry started checking itself the same way. One
// parser, so a route-declaration shape it cannot read fails everywhere at once
// rather than quietly disarming whichever surface still had its own copy.

describe('Quick Add offers only what its routes will open', () => {
  const sources = routeSources();

  // The checks below are all "gate A is no wider than gate B", which passes
  // trivially if the resolver silently returns nothing. Pin its output against
  // routes of each shape first, so a parser broken by a refactor fails here
  // rather than quietly disarming everything after it.
  it('resolves each shape of route gate', () => {
    expect(routeGate(sources, '/events/admin')).toEqual({
      permissions: ['events.manage'],
      module: null,
      exists: true,
    });
    expect(routeGate(sources, '/members/scan')).toEqual({
      permissions: ['users.view', 'members.manage'],
      module: null,
      exists: true,
    });
    expect(routeGate(sources, '/members/add')).toEqual({
      permissions: ['users.create'],
      module: null,
      exists: true,
    });
    expect(routeGate(sources, '/training/submit')).toEqual({ permissions: [], module: 'training', exists: true });
    expect(routeGate(sources, '/inventory/admin/requests')).toEqual({
      permissions: ['inventory.manage'],
      module: 'inventory',
      exists: true,
    });
    expect(routeGate(sources, '/action-items')).toEqual({ permissions: [], module: 'minutes', exists: true });
    expect(routeGate(sources, '/no/such/route')).toEqual({ permissions: [], module: null, exists: false });
  });

  it.each(QUICK_ADD_ACTIONS.map((action) => [action.id, action] as const))(
    '%s targets a route that exists',
    (_id, action) => {
      // Query strings are the row's business, not the router's.
      const bare = barePath(action.path);
      expect(routeGate(sources, bare).exists, `no <Route> defines ${bare}`).toBe(true);
    }
  );

  /**
   * Resolved once, and split into the cases each check applies to. Selecting
   * outside the test body rather than returning early inside it keeps every
   * generated case an assertion — a skipped-by-`return` case reads as a pass.
   */
  const resolved = QUICK_ADD_ACTIONS.map((action) => {
    const bare = barePath(action.path);
    return {
      action,
      bare,
      gate: routeGate(sources, bare),
      offered: action.anyPermission ?? (action.permission ? [action.permission] : []),
    };
  });
  const permissionGated = resolved.filter((entry) => entry.gate.permissions.length > 0);
  const moduleGated = resolved.filter((entry) => entry.gate.module !== null);
  const adminConsoles = resolved.filter(
    (entry) => entry.bare.startsWith('/inventory/admin') || entry.bare.startsWith('/store/admin')
  );

  // Nothing below runs if these lists come back empty, and an `it.each` over
  // an empty list is silence rather than a failure.
  it('has cases of each kind to check', () => {
    expect(permissionGated.length).toBeGreaterThan(0);
    expect(moduleGated.length).toBeGreaterThan(0);
    expect(adminConsoles.length).toBeGreaterThan(0);
  });

  // An action on an ungated route is exempt: offering it ungated is right, and
  // offering it more narrowly only hides a row, never produces a refusal.
  it.each(permissionGated.map((entry) => [entry.action.id, entry] as const))(
    '%s carries a permission gate no wider than its route',
    (_id, { action, bare, gate, offered }) => {
      // Subset, not overlap: a grant that opens the row must also open the
      // route, or the row is a link to Access Denied for whoever holds only
      // the grant the route omits.
      expect(offered.length, `${action.id} offers a gated route with no gate of its own`).toBeGreaterThan(0);
      const notAccepted = offered.filter((permission) => !gate.permissions.includes(permission));
      expect(notAccepted, `${action.id} advertises grants ${bare} does not accept`).toEqual([]);
    }
  );

  it.each(moduleGated.map((entry) => [entry.action.id, entry] as const))(
    '%s repeats its route module gate',
    (_id, { action, bare, gate }) => {
      // Without this the row survives a department switching the module off
      // and lands on the "module is not enabled" refusal.
      expect(action.requiresModule, `${action.id} ignores the ${gate.module} module gate on ${bare}`).toBe(gate.module);
    }
  );

  // Same reasoning as the bottom bar's Store tab: the bar is member-facing,
  // and a manage-only console reached from it is a refusal for most people.
  it.each(adminConsoles.map((entry) => [entry.action.id, entry] as const))(
    '%s does not offer an admin console ungated',
    (_id, { action, offered }) => {
      expect(offered.length, `${action.id} offers an admin console ungated`).toBeGreaterThan(0);
    }
  );
});
