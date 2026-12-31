/**
 * Administration header integrity
 *
 * Every page in the Administration menu, and every page beneath one, draws the
 * same header: `AdminPageHeader`'s trail (starting at "Administration"), a 2xl
 * title with no icon, any headline numbers on one line, and the page's actions
 * on the right. It reaches a page one of six ways — directly, through
 * `AdminHubFrame`, through the Inventory or Scheduling administration layout,
 * through `SettingsLayout` given `adminHeader`, or through a section header's
 * `adminHeader` — and all six render the one component.
 *
 * Nothing in the type system stops a new page from hand-rolling its own `<h1>`
 * instead, and by 2026-12-14 a dozen had: titles in three sizes, four with an
 * icon, three with a back-arrow link and five with no trail at all. This walks
 * the route declarations, finds every route under an administration root, and
 * fails on a page that draws no shared header or draws a heading or trail of
 * its own.
 *
 * Section tabs are policed the same way (owner decision, 2026-12-26): one look
 * on every page, from the shared components in `components/admin`, each with a
 * line saying what the section is for. By then these pages had nine tab bars
 * between them.
 *
 * A page that genuinely needs its own layout is named in `EXEMPT` with the
 * reason, so the exception is visible in review rather than silent.
 */

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)));

/**
 * The Administration menu's destinations, and the officer settings pages of
 * other modules that already draw the admin header. A route is in scope when
 * its path is one of these or sits below one.
 */
const ADMIN_ROOTS = [
  '/setup',
  '/settings',
  '/members/admin',
  '/members/scan',
  '/members/check-in-station',
  '/medical-screening',
  '/prospective-members',
  '/events/admin',
  '/training/admin',
  '/training/compliance-config',
  '/training/member-visibility',
  '/scheduling/admin',
  '/inventory/admin',
  '/admin-hours/manage',
  '/admin-hours/categories',
  '/communications',
  '/forms',
  '/links',
  '/grants',
  '/integrations',
  '/reports',
  '/admin',
  '/finance/settings',
  '/history/settings',
  '/elections/settings',
  '/minutes/settings',
  '/facilities/settings',
];

/**
 * Officer pages that sit inside a member-facing section — Inventory, Training,
 * Events, Evaluations, Finance — rather than under an administration root.
 * Only an officer can open one: each is gated on a manage, configure, approve
 * or review grant, or on the finance.view a treasurer holds. They keep their
 * section strip and draw the admin title beneath it (owner decision,
 * 2026-12-14). Listed one by one rather than by prefix, because the same
 * sections hold member pages — My dues, a member's own evaluations, attendance
 * requests any organizer opens, purchase requests any requester files, CRR
 * activities a recorder logs, equipment checks a crew submits — that keep the
 * section's own header. Print and kiosk pages keep their own layouts, as the
 * administration ones do.
 */
const OFFICER_PAGES = [
  '/inventory',
  '/inventory/items',
  '/inventory/checkouts',
  '/inventory/storage-areas',
  '/inventory/import',
  '/inventory/put-away',
  '/inventory/shelf-audit',
  '/training/cohorts',
  '/training/approve/:token',
  '/training/log-shift',
  '/training/skills-testing/templates/new',
  '/training/skills-testing/templates/:id',
  '/training/skills-testing/templates/:id/edit',
  '/events/templates',
  '/events/analytics',
  '/events/youth-firesetter',
  '/events/:id/edit',
  '/events/:id/monitoring',
  '/events/:id/analytics',
  '/finance',
  '/finance/budgets',
  '/finance/budget-requests/review',
  '/finance/budget-amendments',
  '/finance/approvals',
  '/finance/reports',
  '/finance/dues',
  '/governance/legal',
];

/**
 * Routes under an administration root that keep a layout of their own. A key
 * ending in `/*` exempts that path and everything below it.
 */
const EXEMPT: Record<string, string> = {
  '/inventory/admin/checklists/templates/new':
    'Full-screen checklist builder with a sticky bar of its own; owner decision 2026-12-14.',
  '/inventory/admin/checklists/templates/:templateId':
    'Full-screen checklist builder with a sticky bar of its own; owner decision 2026-12-14.',
  '/events/admin/community/print': 'A print layout; owner decision 2026-12-14.',
  '/prospective-members/print-labels': 'A print layout; owner decision 2026-12-14.',
  '/medical-screening/info':
    'The member-facing explanation of physicals; the side navigation excludes it from Medical Screening for that reason.',
  '/prospective-members/sign-offs':
    'Opened by assigned board members who hold no administrative grant; not an administration page.',
  '/prospective-members/my-applicants':
    'Opened by assigned case managers and interviewers who hold no administrative grant; not an administration page.',
  '/prospective-members/:applicantId/interview':
    'Opened by assigned interviewers who hold no administrative grant; not an administration page.',
  '/reports/evaluations/conduct':
    'Opened by evaluators who hold no administrative grant; drawn with the Evaluations section header.',
  '/reports/evaluations/mine': "A member's own evaluations; drawn with the Evaluations section header.",
  '/reports/evaluations/:evaluationId':
    'Opened by the member evaluated and by their evaluators; drawn with the Evaluations section header.',
};

/** Route-file elements that wrap a page rather than draw one. */
const WRAPPERS = new Set([
  'Route',
  'ProtectedRoute',
  'Suspense',
  'React.Suspense',
  'Navigate',
  'Fragment',
  'React.Fragment',
]);

/** Components that draw the administration header for whatever they wrap. */
const HEADER_LAYOUTS = new Set([
  'InventoryAdminLayout',
  'QuartermasterLayout',
  'SchedulingAdminLayout',
  'FinanceAdminLayout',
]);

/**
 * Each of these in a page's source means it draws the shared header. The last
 * two are props rather than components: `SettingsLayout` draws
 * `AdminPageHeader` only when given `adminHeader`, and so does a section header. Tested as a pair rather than as one attribute match,
 * because `<SettingsLayout<Tab>` puts a `>` inside the tag.
 */
const HEADER_MARKERS: ((source: string) => boolean)[] = [
  (source) => /<AdminPageHeader\b/.test(source),
  (source) => /<AdminHubFrame\b/.test(source),
  (source) => /<InventoryAdminLayout\b/.test(source),
  (source) => /<SchedulingAdminLayout\b/.test(source),
  (source) => /<FinanceAdminLayout\b/.test(source),
  // Finance's pages draw `AdminPageHeader` through this, which steps aside
  // inside the hub and draws the shared header everywhere else.
  (source) => /<FinancePageHeader\b/.test(source),
  (source) => /<SettingsLayout\b/.test(source) && /\badminHeader\b/.test(source),
  (source) => /<\w+PageHeader\b/.test(source) && /\badminHeader\b/.test(source),
];

/** A page drawing either of these has built its own header beside the shared one. */
const OWN_HEADER: { pattern: RegExp; what: string }[] = [
  { pattern: /<h1\b/, what: 'an <h1> of its own' },
  { pattern: /<Breadcrumbs\b/, what: 'a <Breadcrumbs> trail of its own' },
];

/** A row of section tabs built by hand rather than with the shared components. */
const OWN_TABS =
  /role="tablist"|\btab-scroll\b|\bsegmented-group(?:-\w+)? hscroll\b|\bhscroll\b[^"`]*\b(?:border-b|p-1)\b|<nav\b[^>]*overflow-x-auto/;

/**
 * Pages whose hand-built row is a switch within the page's own content, not the
 * page's sections. Keyed by file.
 */
const TABS_IN_THE_BODY: Record<string, string> = {
  'modules/communications/pages/EmailTemplatesPage.tsx':
    'Edit and Preview of the open template, on screens too narrow for both.',
  'modules/finance/pages/FinanceReportsPage.tsx': "Which report to draw, beneath the hub's own page row.",
  'modules/grants-fundraising/pages/ZeffyPage.tsx': 'Which status of payment to list: a filter on one list.',
  'modules/inventory/pages/InventoryMaintenancePage.tsx': "Views of one list, beneath the hub's own page row.",
  'pages/FormsPage.tsx': 'The tabs of the share dialog.',
  'pages/InventoryCheckoutsPage.tsx': 'Active or overdue loans: views of one list, inside the Loans tab.',
  'pages/scheduling/PositionRosterPage.tsx': "Views of one roster, beneath the hub's own page row.",
  'pages/scheduling/admin/historyImport/ShiftHistoryImportReviewPage.tsx':
    'Groups of rows in the import being reviewed.',
};

/** Comments say "<h1>" often enough, explaining why a page has none. */
const stripComments = (source: string): string =>
  source
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');

const resolveModule = (fromFile: string, specifier: string): string | undefined => {
  const base = path.resolve(path.dirname(fromFile), specifier);
  return ['.tsx', '.ts', '/index.tsx', '/index.ts'].map((ext) => base + ext).find((file) => fs.existsSync(file));
};

interface AdminRoute {
  path: string;
  routesFile: string;
  components: { name: string; file: string | undefined }[];
}

const routeFiles = [
  path.join(SRC, 'App.tsx'),
  ...fs
    .readdirSync(path.join(SRC, 'modules'))
    .map((name) => path.join(SRC, 'modules', name, 'routes.tsx'))
    .filter((file) => fs.existsSync(file)),
];

const inScope = (routePath: string): boolean =>
  OFFICER_PAGES.includes(routePath) ||
  ADMIN_ROOTS.some((root) => routePath === root || routePath.startsWith(`${root}/`));

/**
 * Every section header a page draws, each with whether it was given
 * `adminHeader`. A tag ends at the first `>` outside braces, since its props
 * (`icon={X}`, `subtitle={<>…</>}`) hold `>` of their own.
 */
const sectionHeaderTags = (source: string): { name: string; admin: boolean }[] =>
  [...source.matchAll(/<(\w+PageHeader)\b/g)]
    // `FinancePageHeader` is not a section header: it is `AdminPageHeader`,
    // or nothing beyond the page's actions inside Finance Administration.
    .filter((match) => match[1] !== 'AdminPageHeader' && match[1] !== 'FinancePageHeader')
    .map((match) => {
      let depth = 0;
      let end = match.index;
      for (; end < source.length; end += 1) {
        const char = source[end];
        if (char === '{') depth += 1;
        else if (char === '}') depth -= 1;
        else if (char === '>' && depth === 0) break;
      }
      return { name: match[1] ?? '', admin: /\badminHeader\b/.test(source.slice(match.index, end)) };
    });

const exemptionFor = (routePath: string): string | undefined => {
  for (const [key, reason] of Object.entries(EXEMPT)) {
    if (key.endsWith('/*')) {
      const prefix = key.slice(0, -2);
      if (routePath === prefix || routePath.startsWith(`${prefix}/`)) return reason;
    } else if (key === routePath) {
      return reason;
    }
  }
  return undefined;
};

const collectAdminRoutes = (): AdminRoute[] => {
  const found: AdminRoute[] = [];
  for (const routesFile of routeFiles) {
    const source = fs.readFileSync(routesFile, 'utf8');

    const imports = new Map<string, string>();
    for (const match of source.matchAll(/(\w+)\s*=\s*lazyWithRetry\(\s*\(\)\s*=>\s*import\(\s*'([^']+)'\s*\)/g)) {
      const file = resolveModule(routesFile, match[2] ?? '');
      if (match[1] && file) imports.set(match[1], file);
    }
    for (const match of source.matchAll(/import\s+([\s\S]*?)\s+from\s+'(\.[^']+)'/g)) {
      const file = resolveModule(routesFile, match[2] ?? '');
      if (!file) continue;
      for (const name of (match[1] ?? '').match(/\b[A-Z]\w*/g) ?? []) imports.set(name, file);
    }

    // One chunk per <Route: its own attributes and element, up to the next.
    const starts = [...source.matchAll(/<Route\b/g)].map((match) => match.index);
    starts.forEach((start, index) => {
      const chunk = source.slice(start, starts[index + 1] ?? source.length);
      const routePath = /^<Route\b[^>]*?\spath=(?:"([^"]+)"|\{'([^']+)'\})/s.exec(chunk);
      const declared = routePath?.[1] ?? routePath?.[2];
      if (!declared || !inScope(declared)) return;

      const names = [...new Set([...chunk.matchAll(/<([A-Z][\w.]*)/g)].map((match) => match[1] ?? ''))].filter(
        (name) => name && !WRAPPERS.has(name)
      );
      // A redirect: nothing on it to draw.
      if (names.length === 0) return;

      found.push({
        path: declared,
        routesFile: path.relative(SRC, routesFile),
        components: names.map((name) => ({ name, file: imports.get(name) })),
      });
    });
  }
  return found;
};

const sourceFiles = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith('.tsx') ? [full] : [];
  });

const adminRoutes = collectAdminRoutes();

/** Pages that only redirect: they render no screen, so there is no header to check. */
const isRedirectOnly = (source: string): boolean =>
  /<Navigate\b/.test(source) && !/<(div|main|section)\b/.test(stripComments(source));

describe('administration header integrity', () => {
  it('finds the administration routes it polices', () => {
    // A broken route parser would otherwise pass every check below vacuously.
    expect(adminRoutes.length).toBeGreaterThan(80);
    for (const root of ADMIN_ROOTS) {
      expect(
        adminRoutes.some((route) => route.path === root || route.path.startsWith(`${root}/`)),
        `${root} matches no declared route — remove it from ADMIN_ROOTS`
      ).toBe(true);
    }
  });

  it('finds every officer page it names', () => {
    for (const page of OFFICER_PAGES) {
      expect(
        adminRoutes.some((route) => route.path === page),
        `${page} matches no declared route — remove it from OFFICER_PAGES`
      ).toBe(true);
    }
  });

  it('names only exemptions that still exist', () => {
    for (const key of Object.keys(EXEMPT)) {
      const matched = key.endsWith('/*')
        ? adminRoutes.some((route) => route.path.startsWith(key.slice(0, -1)) || route.path === key.slice(0, -2))
        : adminRoutes.some((route) => route.path === key);
      expect(matched, `EXEMPT names ${key}, which is not an administration route`).toBe(true);
    }
  });

  it('resolves every administration route to its source', () => {
    const unresolved = adminRoutes.flatMap((route) =>
      route.components.filter((component) => !component.file).map((component) => `${route.path}: ${component.name}`)
    );
    expect(unresolved).toEqual([]);
  });

  it('draws every administration page with the shared header and nothing of its own', () => {
    const violations: string[] = [];
    for (const route of adminRoutes) {
      if (exemptionFor(route.path)) continue;

      const sources = route.components
        .filter((component) => component.file)
        .map((component) => ({
          name: component.name,
          file: path.relative(SRC, component.file ?? ''),
          source: fs.readFileSync(component.file ?? '', 'utf8'),
        }));
      if (sources.every(({ source }) => isRedirectOnly(source))) continue;

      const wrapped = route.components.some((component) => HEADER_LAYOUTS.has(component.name));
      const drawsHeader = wrapped || sources.some(({ source }) => HEADER_MARKERS.some((marker) => marker(source)));
      if (!drawsHeader) {
        violations.push(`${route.path} (${sources.map(({ file }) => file).join(', ')}): no shared admin header`);
      }

      for (const { name, file, source } of sources) {
        // The shared components themselves are where the <h1> and trail live.
        if (HEADER_LAYOUTS.has(name)) continue;
        const code = stripComments(source);
        for (const { pattern, what } of OWN_HEADER) {
          if (pattern.test(code)) violations.push(`${route.path} (${file}): draws ${what}`);
        }
        // A loading or error state drawn with the section's own header is a
        // second, different header on the same page.
        for (const tag of sectionHeaderTags(code)) {
          if (!tag.admin) violations.push(`${route.path} (${file}): draws <${tag.name}> without adminHeader`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('draws section tabs with the shared components on every administration page', () => {
    const violations: string[] = [];
    const bodySwitches = new Set<string>();
    for (const route of adminRoutes) {
      if (exemptionFor(route.path)) continue;
      for (const { file } of route.components) {
        if (!file) continue;
        const relative = path.relative(SRC, file);
        if (!OWN_TABS.test(stripComments(fs.readFileSync(file, 'utf8')))) continue;
        if (relative in TABS_IN_THE_BODY) bodySwitches.add(relative);
        else violations.push(`${route.path} (${relative}): draws tabs of its own; use AdminPageTabs`);
      }
    }
    expect(violations).toEqual([]);
    // An entry whose page no longer draws one is a stale excuse for the next.
    expect([...bodySwitches].sort()).toEqual(Object.keys(TABS_IN_THE_BODY).sort());
  });

  it('draws every row of admin tabs in the card that describes the open one', () => {
    const violations = sourceFiles(SRC).filter((file) => {
      const code = stripComments(fs.readFileSync(file, 'utf8'));
      return (
        /<(AdminHubCardTabs|AdminHubLinkRow)\b/.test(code) &&
        !/<AdminHubNavCard\b/.test(code) &&
        !file.endsWith('.test.tsx')
      );
    });
    expect(violations.map((file) => path.relative(SRC, file))).toEqual([]);
  });
});
