/**
 * Finance Administration's areas, and the agreement between the routes that
 * draw the hub's header and the list that says which ones do.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { FINANCE_HUB_CARDS, FINANCE_HUB_SECTIONS } from './financeHubCards';
import {
  FINANCE_ADMIN_AREAS,
  FINANCE_ADMIN_SHELL_PATHS,
  FINANCE_HEADLINE_METRICS_PATH,
  financeAdminAreasFor,
  resolveFinanceAdminLocation,
} from './financeAdminAreas';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const routesSource = fs.readFileSync(path.join(HERE, '..', 'routes.tsx'), 'utf8');

/** Every path in the finance routes whose element is drawn inside the layout. */
const wrappedRoutes = (): string[] => {
  const matches = [...routesSource.matchAll(/path="([^"]+)"/g)];
  return matches.flatMap((match, index) => {
    const next = matches[index + 1]?.index ?? routesSource.length;
    return routesSource.slice(match.index, next).includes('<FinanceAdminLayout>') ? [match[1] ?? ''] : [];
  });
};

const everyArea = () => financeAdminAreasFor(FINANCE_HUB_CARDS, true, true);

describe('finance admin areas', () => {
  it('wraps exactly the routes the shell list names', () => {
    expect([...wrappedRoutes()].sort()).toEqual([...FINANCE_ADMIN_SHELL_PATHS].sort());
  });

  it('draws every card inside the header', () => {
    const outside = FINANCE_HUB_CARDS.filter((card) => !FINANCE_ADMIN_SHELL_PATHS.has(card.path));
    expect(outside.map((card) => card.id)).toEqual([]);
  });

  it('gives every card section exactly one area', () => {
    const sections = FINANCE_ADMIN_AREAS.flatMap((area) => (area.section ? [area.section] : []));
    expect([...sections].sort()).toEqual([...FINANCE_HUB_SECTIONS].sort());
  });

  it('draws the six areas in order for a viewer who can open them all', () => {
    expect(everyArea().map((area) => area.label)).toEqual([
      'Overview',
      'Budgets',
      'Approvals',
      'Dues',
      'Reports',
      'Settings',
    ]);
  });

  it('offers the dashboard to finance.view and Headline Metrics only with finance.manage as well', () => {
    const overview = (canView: boolean, canManage: boolean) =>
      financeAdminAreasFor(FINANCE_HUB_CARDS, canView, canManage)
        .find((area) => area.id === 'overview')
        ?.destinations.map((destination) => destination.id);

    expect(overview(true, true)).toEqual(['dashboard', 'metrics']);
    expect(overview(true, false)).toEqual(['dashboard']);
    expect(overview(false, false)).toBeUndefined();
    // The panel is drawn on the dashboard's route, which a manager without
    // finance.view cannot open.
    expect(overview(false, true)).toBeUndefined();
  });

  it('drops every area the viewer can open nothing in', () => {
    const approvals = FINANCE_HUB_CARDS.filter((card) => card.id === 'approvals');
    expect(financeAdminAreasFor(approvals, false, false).map((area) => area.id)).toEqual(['approvals']);
  });

  it('resolves each page to its area and destination', () => {
    const areas = everyArea();
    expect(resolveFinanceAdminLocation('/finance', '', areas)).toEqual({
      areaId: 'overview',
      destinationId: 'dashboard',
    });
    expect(resolveFinanceAdminLocation('/finance', '?tab=metrics', areas)).toEqual({
      areaId: 'overview',
      destinationId: 'metrics',
    });
    expect(resolveFinanceAdminLocation('/finance/budget-amendments', '', areas)).toEqual({
      areaId: 'budgets',
      destinationId: 'amendments',
    });
    expect(resolveFinanceAdminLocation('/finance/settings/quickbooks', '', areas)).toEqual({
      areaId: 'settings',
      destinationId: 'quickbooks',
    });
    expect(FINANCE_HEADLINE_METRICS_PATH).toBe('/finance?tab=metrics');
  });
});
