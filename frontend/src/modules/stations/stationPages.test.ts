import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { STATION_PAGES, isStationPage } from './stationPages';
import { parseStationCode } from './stationCode';

const backendAreas = readFileSync(resolve(__dirname, '../../../../backend/app/core/station_areas.py'), 'utf8');

describe('station pages', () => {
  it('has pages for exactly the areas the server defines, under the same modules', () => {
    const areas = [...backendAreas.matchAll(/StationArea\(\s*key="(\w+)",[\s\S]*?module=(?:"(\w+)"|None)/g)].map(
      ([, key, module]) => [key, module]
    );
    expect(areas.length).toBeGreaterThan(0);
    expect(Object.entries(STATION_PAGES).map(([key, pages]) => [key, pages.module])).toEqual(areas);
  });

  it('opens every page its home screen offers', () => {
    for (const [key, { tiles }] of Object.entries(STATION_PAGES)) {
      expect(tiles.length).toBeGreaterThan(0);
      for (const { path } of tiles) {
        const { pathname } = new URL(path, window.location.origin);
        expect([path, isStationPage([key], pathname)]).toEqual([path, true]);
      }
    }
  });

  it.each([
    [['inventory'], '/inventory/items/abc', true],
    [['inventory'], '/station/home', true],
    [['inventory'], '/events', false],
    [['inventory'], '/inventory-elsewhere', false],
    [['inventory'], '/inventory/kiosk', false],
    [['inventory'], '/inventory/admin/checklists', true],
    [['inventory'], '/inventory/admin/checklists/supply', true],
    [['inventory'], '/inventory/admin/checklists/settings', false],
    [['inventory'], '/inventory/admin/checklists/catalog-links', false],
    [['inventory'], '/inventory/admin/checklists/templates/new', false],
    [['inventory'], '/inventory/admin/checklists/templates/t-1', false],
    [['inventory'], '/inventory/admin/nfc/tags', false],
    [['inventory'], '/inventory/admin/nfc/enroll', true],
    [['inventory'], '/inventory/admin/write-offs', false],
    [['inventory'], '/inventory/admin/charges', false],
    [['inventory'], '/inventory/admin/allowances', false],
    [['inventory'], '/inventory/admin/setup', false],
    [['inventory'], '/inventory/import', false],
    [['inventory'], '/inventory/admin/impact-planner', false],
    [['inventory'], '/inventory/admin/clearances/c-1', true],
    [['events'], '/events/admin/requests/r-1', false],
    [['events'], '/events/admin', true],
    [['events'], '/events/abc/analytics', false],
    [['events'], '/events/new', false],
    [['events'], '/events/templates', false],
    [['events'], '/events/abc/edit', false],
    [['events'], '/events/abc', true],
    [['events'], '/events/attendance-requests', false],
    [['scheduling'], '/scheduling/admin/signup-reviews', false],
    [['scheduling'], '/scheduling/admin/settings/general', false],
    [['scheduling'], '/scheduling/admin/history-import/import-1', false],
    [['scheduling'], '/scheduling/admin/platoons', false],
    [['scheduling'], '/scheduling/admin/planning/templates', false],
    [['scheduling'], '/scheduling/admin/planning/patterns', false],
    [['scheduling'], '/scheduling/admin/planning', true],
    [['scheduling'], '/scheduling/admin/reports', false],
    [['training'], '/training/print/compliance', false],
    [['training'], '/scheduling/outside-shifts/e-1/evaluations/general', true],
    [['training'], '/scheduling/outside-shifts', false],
    [['training'], '/training/integrations', false],
    [['training'], '/training/member-visibility', false],
    [['training'], '/training/approve/tok-1', false],
    [['training'], '/training/cohorts', false],
    [['training'], '/training/cohorts/c-1', true],
    [['training'], '/training/skills-testing/templates/new', false],
    [['training'], '/training/skills-testing/test/new', true],
    [['training'], '/training/courses', true],
    [['inventory'], '/scheduling/outside-shifts/e-1/evaluations/general', false],
    [['inventory', 'events'], '/account', false],
    [['retired'], '/inventory', false],
  ])('with %j, %s is open: %s', (areas, path, open) => {
    expect(isStationPage(areas, path)).toBe(open);
  });
});

describe('parseStationCode', () => {
  it('reads the code from a station screen of this site', () => {
    expect(parseStationCode(`${window.location.origin}/station-sign-in#abc-123`)).toBe('abc-123');
  });

  it.each([
    'https://elsewhere.example/station-sign-in#abc',
    `${window.location.origin}/events/1/check-in#abc`,
    `${window.location.origin}/station-sign-in`,
    'just text',
  ])('refuses %s', (scanned) => {
    expect(parseStationCode(scanned)).toBeNull();
  });
});
