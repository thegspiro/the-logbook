import { expect, test, type Page, type Request, type Route } from '@playwright/test';

import { TEST_USER, mockApi } from '../../../frontend/src/e2e/helpers';
import { NO_WORK } from '../../lib/dashboardWork';
import {
  SCALE,
  ZONE,
  centre,
  choose,
  dayKey,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { menuEntry } from '../../lib/sideMenu';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * IT Manager Guide, Chapter 9 — "Maintenance & Operations", on a landscape
 * tablet.
 *
 * Oakville Fire Department as 03-admin-07-monitoring left it. Dana Whitfield,
 * the System Owner, holds IT Manager (`*`).
 *
 * Only the evergreen sections of the chapter are filmed; its dated upgrade
 * notes are left out. Most of the chapter happens on the server, so only what
 * has a screen is shown, and the server steps are narrated over it.
 *
 * Followed as the app and the repository run it, not as the script wrote it:
 * - Nothing in the app checks for a newer release of the server. My Account,
 *   App (AppVersionSection) shows this browser's build and release date, and
 *   compares the browser with the server's /version.json, not the server with
 *   the project. useAppUpdate polls that file and shows UpdateNotification;
 *   a dismissed banner waits an hour.
 * - Preflight (backend/app/preflight.py, docs/UPGRADING.md) is run with
 *   --build and the deployment's own -f files. Blocking checks run in
 *   production and staging (main.py raises on any CRITICAL warning).
 * - The backup sidecar (docker-compose.prod.yml, scripts/backup-sidecar.sh)
 *   runs at BACKUP_TIME (02:00 UTC), keeps BACKUP_RETENTION_DAYS (30) and
 *   drills every VERIFY_EVERY_N_BACKUPS (7) runs. A failed run or drill is
 *   recorded in the sidecar's status file, and GET /system-notices then
 *   reports "The last backup failed"; no recorded run for 48 hours reports
 *   "No backup has run for two days". The film shows neither, so its
 *   narration names them while the dashboard's backup notices are on screen.
 * - "Backups are not encrypted" and "Confirm the encryption key is stored
 *   somewhere safe" are the real notices (services/system_notices.py,
 *   endpoints/system_notices.py). The confirmation posts the fingerprint the
 *   dialog showed (POST /system-notices/encryption-key-custody).
 * - A restart re-runs today's passed daily tasks (UPGRADING 2026-12-09,
 *   KNOWN_LIMITATIONS CI2-11); the first daily task is at 00:30.
 *
 * Every write is asserted, and any write this capture does not expect, and
 * any read none of its routes answers, fails the run at the end. Names are
 * invented; emails are at example.com, hosts at .invalid, addresses from
 * RFC 5737. Error messages, references, ids and the key fingerprint are
 * invented.
 */

const SCREEN = { width: 1180, height: 820 };

const DEPARTMENT = 'Oakville Fire Department';
const ORG_ID = 'org-1';

const OWNER = {
  id: 'owner-1',
  first: 'Dana',
  last: 'Whitfield',
  username: 'dwhitfield',
  email: 'dana.whitfield@example.com',
};

/** Where the app appears to live, in the browser-side error context. */
const SHOWN_ORIGIN = 'https://logbook.oakville-fire.invalid';

/** The build the server is serving after the update (16 hex, like BUILD_ID). */
const NEW_BUILD = '5e1ea5e000000000';

/** An HMAC of the key in use, never the key; invented. */
const KEY_FINGERPRINT = '0f1e2d3c4b5a6978';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const ahead = (ms: number) => new Date(Date.now() + ms).toISOString();
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
/** The calendar day in ZONE an instant falls on. */
const localDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: ZONE });

// ── Modules, as 03-admin-07-monitoring left them ──

const MODULE_SETTINGS: Record<string, boolean> = {
  training: true,
  inventory: true,
  scheduling: true,
  apparatus: true,
  minutes: true,
  reports: true,
  notifications: false,
  forms: true,
  integrations: true,
  facilities: false,
  prospective_members: false,
  public_info: false,
  communications: false,
  elections: true,
  mobile: false,
  incidents: false,
  hr_payroll: false,
  grants: false,
  storefront: false,
  medical_supplies: false,
  finance: false,
  medical_screening: false,
  testing: false,
  history: false,
  links: false,
};

const ESSENTIAL_MODULES = ['members', 'events', 'documents', 'roles', 'settings'];

const enabledModules = () => [
  ...ESSENTIAL_MODULES,
  ...Object.entries(MODULE_SETTINGS)
    .filter(([, on]) => on)
    .map(([key]) => key),
];

// ── Members named on screen ──

const MEMBERS = {
  jordan: { id: 'member-jordan', name: 'Jordan Ellis', username: 'jellis' },
  priya: { id: 'member-priya', name: 'Priya Natarajan', username: 'pnatarajan' },
  sam: { id: 'member-sam', name: 'Sam Ortega', username: 'sortega' },
  riley: { id: 'member-riley', name: 'Riley Chen', username: 'rchen' },
};

type Member = (typeof MEMBERS)[keyof typeof MEMBERS];

// ── Error reports, newest first, as GET /errors serializes them ──

interface ErrorRecord {
  id: string;
  error_type: string;
  error_message: string;
  user_message: string;
  troubleshooting_steps: string[];
  context: Record<string, unknown>;
  user_id: string | null;
  user_name: string | null;
  user_username: string | null;
  event_id: string | null;
  created_at: string;
}

const report = (
  id: string,
  created_at: string,
  member: Member | null,
  fields: Pick<ErrorRecord, 'error_type' | 'error_message' | 'user_message' | 'troubleshooting_steps' | 'context'>
): ErrorRecord => ({
  id,
  ...fields,
  user_id: member?.id ?? null,
  user_name: member?.name ?? null,
  user_username: member?.username ?? null,
  event_id: null,
  created_at,
});

const FAILED_AT = ago(25 * MINUTE);

const SERVER_ROW = report('b7d2e914-0c51-4d3a-9e70-5a1f2c3b4d02', FAILED_AT, MEMBERS.jordan, {
  error_type: 'BACKEND_KEYERROR',
  error_message: "'platoon'",
  user_message: 'An internal server error occurred: KeyError',
  troubleshooting_steps: [
    'This error has been automatically logged',
    'Check the Error Monitoring page for details',
    'Contact your system administrator if the issue persists',
  ],
  context: {
    method: 'GET',
    path: '/api/v1/scheduling/shifts',
    query: '',
    source: 'backend',
    traceback: null,
    reference: '3f9a1c7e5b2d4086',
  },
});

const CLIENT_ROW = report('a41c7e20-6f3b-4c8e-8d21-0b9e7a6c5d01', FAILED_AT, MEMBERS.jordan, {
  error_type: 'API_SERVER_ERROR',
  error_message: 'HTTP 500: Internal server error',
  user_message: 'The server could not complete this request.',
  troubleshooting_steps: [
    'Try the action again in a moment',
    'Check the Error Monitoring page for related backend errors',
    'Contact your system administrator if it keeps happening',
  ],
  context: {
    source: 'frontend',
    page: '/scheduling',
    method: 'GET',
    action: 'Loading scheduling',
    path: '/scheduling/shifts',
    status: 500,
    error_code: 'LB-SYS-001',
  },
});

const CRASH_ROW = report(
  'e6a8b0d3-4c27-4b91-9f5e-8a7d6c5b4e05',
  zoned(zoneDay(-2), 14, 12).toISOString(),
  MEMBERS.sam,
  {
    error_type: 'UNCAUGHT_EXCEPTION',
    error_message: "Cannot read properties of undefined (reading 'quantity')",
    user_message: 'Something went wrong on this page.',
    troubleshooting_steps: [
      'Reload the page and try again',
      'Report what you were doing when this happened to your administrator',
    ],
    context: {
      source: 'frontend',
      page: '/inventory',
      filename: `${SHOWN_ORIGIN}/assets/InventoryPage-0000.js`,
      line: 1,
      column: 4821,
      occurrences: 37,
    },
  }
);

const ERRORS: ErrorRecord[] = [CLIENT_ROW, SERVER_ROW, CRASH_ROW].sort((a, b) =>
  b.created_at.localeCompare(a.created_at)
);

const BY_TYPE = ERRORS.reduce<Record<string, number>>(
  (counts, e) => ({ ...counts, [e.error_type]: (counts[e.error_type] ?? 0) + 1 }),
  {}
);

/** GET /errors/codes: the one entry these reports quote, as catalog_entries() serves it. */
const ERROR_CODES = [
  {
    code: 'LB-SYS-001',
    category: 'SYS',
    title: 'Internal server error',
    description:
      'An unexpected failure occurred on the server. Its traceback is in the server log, and outside production on the Error Monitor entry as well.',
    resolution: [
      'Retry the action once.',
      'If it recurs, find the matching backend entry on the Error Monitor and quote its reference.',
    ],
  },
];

// ── Audit log ──

/** Someone trying passwords from one address (RFC 5737). */
const GUESSER_ADDRESS = '203.0.113.77';
const STATION_ADDRESS = '198.51.100.20';

interface AuditEntry {
  id: number;
  timestamp: string;
  event_type: string;
  event_category: string;
  severity: 'info' | 'warning' | 'critical';
  user_id: string | null;
  username: string | null;
  ip_address: string | null;
  event_data: Record<string, unknown>;
}

const AUDIT: AuditEntry[] = (() => {
  const rows: AuditEntry[] = [];
  let id = 5210;
  const add = (entry: Omit<AuditEntry, 'id'>) => rows.push({ id: id--, ...entry });
  const dana = { user_id: OWNER.id, username: OWNER.username, ip_address: STATION_ADDRESS };
  const failed = (minutesAgo: number, member: Member | null, address: string) =>
    add({
      timestamp: ago(minutesAgo * MINUTE),
      event_type: 'login_failed',
      event_category: 'authentication',
      severity: 'warning',
      user_id: member?.id ?? null,
      username: member?.username ?? null,
      ip_address: address,
      event_data: { reason: member ? 'invalid_password' : 'unknown_user', stage: 'password' },
    });
  add({
    timestamp: ago(20 * MINUTE),
    event_type: 'login',
    event_category: 'authentication',
    severity: 'info',
    ...dana,
    event_data: { method: 'password+totp' },
  });
  failed(3 * 60 + 2, MEMBERS.priya, GUESSER_ADDRESS);
  failed(3 * 60 + 3, MEMBERS.jordan, GUESSER_ADDRESS);
  failed(3 * 60 + 4, null, GUESSER_ADDRESS);
  failed(3 * 60 + 5, MEMBERS.sam, GUESSER_ADDRESS);
  failed(26 * 60, MEMBERS.riley, '198.51.100.23');
  add({
    timestamp: ago(26 * 60 - 1),
    event_type: 'login',
    event_category: 'authentication',
    severity: 'info',
    user_id: MEMBERS.riley.id,
    username: MEMBERS.riley.username,
    ip_address: '198.51.100.23',
    event_data: { method: 'password' },
  });
  add({
    timestamp: zoned(zoneDay(-12), 19, 40).toISOString(),
    event_type: 'member_status_changed',
    event_category: 'user_management',
    severity: 'info',
    ...dana,
    event_data: {
      target_user_id: 'member-casey',
      member_name: 'Casey Brooks',
      previous_status: 'active',
      new_status: 'dropped_voluntary',
      reason: 'Moved out of the district',
    },
  });
  add({
    timestamp: zoned(zoneDay(-21), 18, 5).toISOString(),
    event_type: 'user_roles_replaced',
    event_category: 'roles',
    severity: 'warning',
    ...dana,
    event_data: {
      user_id: MEMBERS.priya.id,
      roles_added: ['role-training_officer'],
      roles_removed: [],
      new_role_ids: ['role-member', 'role-training_officer'],
    },
  });
  add({
    timestamp: zoned(zoneDay(-40), 20, 15).toISOString(),
    event_type: 'role_updated',
    event_category: 'roles',
    severity: 'info',
    ...dana,
    event_data: { role_id: 'role-training_officer', role_name: 'Training Officer' },
  });
  return rows;
})();

// ── Platform analytics, as get_platform_analytics computes it ──

const TOTAL_MEMBERS = 40;
const ACTIVE_MEMBERS = 29;

/** Members by the local day of their latest sign-in, oldest day first. */
const LATEST_SIGN_IN = [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 2, 1, 1, 2, 1, 3, 2, 4, 5];
if (LATEST_SIGN_IN.reduce((a, b) => a + b, 0) !== ACTIVE_MEMBERS) {
  throw new Error('each active member signs in on exactly one day of the trend');
}

const lastActivity = (daysAgo: number, hour: number) => zoned(zoneDay(-daysAgo), hour, 0).toISOString();

const ANALYTICS = {
  totalUsers: TOTAL_MEMBERS,
  activeUsers: ACTIVE_MEMBERS,
  inactiveUsers: TOTAL_MEMBERS - ACTIVE_MEMBERS,
  newUsersLast30Days: 3,
  adoptionRate: Math.round((ACTIVE_MEMBERS / TOTAL_MEMBERS) * 1000) / 10,
  loginTrend: LATEST_SIGN_IN.map((count, i) => ({ date: dayKey(zoneDay(i - 29)), count })),
  modules: [
    { name: 'Events', enabled: true, recordCount: 61, lastActivity: lastActivity(1, 16) },
    { name: 'Training', enabled: true, recordCount: 431, lastActivity: lastActivity(1, 20) },
    { name: 'Scheduling', enabled: true, recordCount: 248, lastActivity: lastActivity(2, 9) },
    { name: 'Inventory', enabled: true, recordCount: 322, lastActivity: lastActivity(2, 15) },
    { name: 'Meetings', enabled: true, recordCount: 15, lastActivity: lastActivity(6, 19) },
    { name: 'Elections', enabled: true, recordCount: 0, lastActivity: null },
    { name: 'Documents', enabled: true, recordCount: 13, lastActivity: lastActivity(9, 11) },
    { name: 'Forms', enabled: true, recordCount: 29, lastActivity: lastActivity(3, 7) },
  ],
  totalEvents: 59,
  eventsLast30Days: 7,
  totalCheckIns: 640,
  trainingHoursLast30Days: 192,
  formsSubmittedLast30Days: 9,
  errorsLast7Days: ERRORS.length,
  errorTrend: Array.from({ length: 7 }, (_, i) => {
    const date = dayKey(zoneDay(i - 6));
    return { date, count: ERRORS.filter((e) => localDay(e.created_at) === date).length };
  }),
  topErrorTypes: BY_TYPE,
  totalDocuments: 13,
  documentsLast30Days: 1,
  generatedAt: new Date().toISOString(),
};

// ── Installation notices, as GET /system-notices builds them ──

/** endpoints/system_notices.py _KEY_CUSTODY_NOTICE, inserted first. */
const KEY_CUSTODY_NOTICE = {
  key: 'encryption_key_custody_unconfirmed',
  severity: 'critical',
  title: 'Confirm the encryption key is stored somewhere safe',
  detail:
    "Stored files and sensitive fields are encrypted with this server's ENCRYPTION_KEY and ENCRYPTION_SALT. If they are lost, that data cannot be recovered from any backup; if they are kept with the backups, the backups are readable by whoever holds them. Make sure whoever runs the server keeps a copy of both somewhere other than the server and its backups, then confirm it here.",
  action: 'confirm_key_custody',
};

/** services/system_notices.py, while the sidecar's status file says encrypted: false. */
const BACKUPS_NOTICE = {
  key: 'backups_not_encrypted',
  severity: 'critical',
  title: 'Backups are not encrypted',
  detail:
    "The nightly backup holds every member's records and uploaded files as readable data, on the server's disk and anywhere it is copied. Ask whoever runs the server to run scripts/backup-keygen.sh and store the private key it prints somewhere other than the server (see docs/BACKUP.md). The script then runs an encrypted backup, which clears this notice and converts the existing ones.",
  action: null,
};

const RANKS = [
  ['fire_chief', 'Chief'],
  ['deputy_chief', 'Deputy Chief'],
  ['assistant_chief', 'Assistant Chief'],
  ['captain', 'Captain'],
  ['lieutenant', 'Lieutenant'],
  ['engineer', 'Driver Operator'],
  ['firefighter', 'Firefighter'],
  ['emt', 'EMT'],
].map(([code = '', name = ''], i) => ({
  id: `rank-${code}`,
  organization_id: ORG_ID,
  rank_code: code,
  display_name: name,
  description: null,
  sort_order: i,
  is_active: true,
  eligible_positions: null,
  default_permission_count: 1,
  is_built_in: true,
  created_at: '2026-12-01T15:00:00Z',
  updated_at: '2026-12-01T15:00:00Z',
}));

const PROFILE = {
  name: DEPARTMENT,
  short_name: 'OFD',
  timezone: ZONE,
  phone: '(217) 555-0140',
  email: 'contact@example.com',
  website: '',
  county: '',
  founded_year: null,
  logo: null,
  mailing_address: { line1: '400 Station Street', line2: '', city: 'Oakville', state: 'IL', zip: '62999' },
  physical_address_same: true,
  physical_address: { line1: '', line2: '', city: '', state: '', zip: '' },
};

// ── State ──

interface State {
  auditQueries: { search: string | null; category: string | null }[];
  custodyConfirmed: boolean;
  custodyPosts: unknown[];
  release: 'unknown' | 'new';
  logo: string;
  unexpected: string[];
  unmocked: Set<string>;
}

const state: State = {
  auditQueries: [],
  custodyConfirmed: false,
  custodyPosts: [],
  release: 'unknown',
  logo: '',
  unexpected: [],
  unmocked: new Set(),
};

/** A write this capture does not make: recorded, refused, and failed at the end. */
const refuse = (route: Route, request: Request, path: string) => {
  state.unexpected.push(`${request.method()} ${path}`);
  return json(route, { detail: 'Not in this guide' }, 404);
};

function errorsRoute(route: Route, request: Request) {
  const url = new URL(request.url());
  const path = url.pathname.replace(/^\/api\/v1\/errors\/?/, '');
  if (request.method() !== 'GET') return refuse(route, request, `/errors/${path}`);
  if (path === '') {
    const type = url.searchParams.get('error_type');
    const rows = type ? ERRORS.filter((e) => e.error_type === type) : ERRORS;
    return json(route, { errors: rows.slice(0, 100), total: rows.length });
  }
  if (path === 'stats') {
    return json(route, { total: ERRORS.length, by_type: BY_TYPE, recent_errors: ERRORS.slice(0, 5) });
  }
  if (path === 'codes') return json(route, { codes: ERROR_CODES });
  state.unmocked.add(`GET /errors/${path}`);
  return route.fallback();
}

function auditRoute(route: Route, request: Request) {
  const url = new URL(request.url());
  const path = url.pathname.replace(/^\/api\/v1\/audit-logs\/?/, '');
  if (request.method() !== 'GET') return refuse(route, request, `/audit-logs/${path}`);
  if (path === 'stats') {
    const tally = (key: (e: AuditEntry) => string) =>
      AUDIT.reduce<Record<string, number>>((acc, e) => ({ ...acc, [key(e)]: (acc[key(e)] ?? 0) + 1 }), {});
    return json(route, {
      total: AUDIT.length,
      by_severity: tally((e) => e.severity),
      by_category: tally((e) => e.event_category),
    });
  }
  if (path === '') {
    const q = url.searchParams;
    const search = q.get('search');
    const category = q.get('event_category');
    state.auditQueries.push({ search, category });
    const needle = (search ?? '').toLowerCase();
    const logs = AUDIT.filter(
      (e) =>
        (!q.get('severity') || e.severity === q.get('severity')) &&
        (!category || e.event_category === category) &&
        (!needle || e.event_type.includes(needle) || (e.username ?? '').toLowerCase().includes(needle))
    );
    const skip = Number(q.get('skip') ?? 0);
    const limit = Number(q.get('limit') ?? 50);
    return json(route, { logs: logs.slice(skip, skip + limit), total: logs.length, skip, limit });
  }
  state.unmocked.add(`GET /audit-logs/${path}`);
  return route.fallback();
}

function noticesRoute(route: Route, request: Request) {
  const path = new URL(request.url()).pathname.replace(/^\/api\/v1\/system-notices\/?/, '');
  if (path === '') {
    if (request.method() !== 'GET') return refuse(route, request, '/system-notices');
    return json(route, state.custodyConfirmed ? [BACKUPS_NOTICE] : [KEY_CUSTODY_NOTICE, BACKUPS_NOTICE]);
  }
  if (path === 'encryption-key-custody') {
    if (request.method() === 'GET') {
      return json(route, {
        key_fingerprint: KEY_FINGERPRINT,
        confirmed: state.custodyConfirmed,
        confirmed_at: null,
        confirmed_via: null,
      });
    }
    if (request.method() === 'POST') {
      state.custodyPosts.push(request.postDataJSON());
      state.custodyConfirmed = true;
      return json(route, {
        key_fingerprint: KEY_FINGERPRINT,
        confirmed: true,
        confirmed_at: new Date().toISOString(),
        confirmed_via: 'settings',
      });
    }
  }
  return refuse(route, request, `/system-notices/${path}`);
}

// ── Dana's own record ──

const OWNER_ME = {
  ...TEST_USER,
  id: OWNER.id,
  organization_id: ORG_ID,
  username: OWNER.username,
  email: OWNER.email,
  first_name: OWNER.first,
  last_name: OWNER.last,
  membership_type: 'active',
  rank: 'lieutenant',
  timezone: ZONE,
  permissions: ['*'],
  mfa_enabled: true,
  passkey_count: 0,
};

const OWNER_RECORD = {
  ...OWNER_ME,
  full_name: `${OWNER.first} ${OWNER.last}`,
  display_name: `${OWNER.first} ${OWNER.last}`,
  membership_number: 'OFD-0100',
  phone: '(217) 555-0140',
  status: 'active',
  emergency_contacts: [],
  roles: [
    {
      id: 'role-it_manager',
      name: 'IT Manager',
      slug: 'it_manager',
      permissions: ['*'],
      is_system: true,
      priority: 100,
      kind: 'system',
    },
  ],
};

async function mockMaintenance(page: Page) {
  // The E2E fixtures first, serving empty collections.
  await mockApi(page, { empty: true, permissions: ['*'] });
  // Every read that reaches here was answered by no route of this guide's and
  // would get the fixtures' generic answer; it is recorded, and fails the run.
  await page.route('**/api/v1/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, '');
    if (request.method() === 'GET') state.unmocked.add(`GET ${path}`);
    else state.unexpected.push(`${request.method()} ${path}`);
    return route.fallback();
  });
  // The side navigation asks whether the Hours Board is switched on.
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  // The routes below are registered later, so they win where they overlap.
  await page.route(
    (url) => url.pathname === '/api/v1/errors' || url.pathname.startsWith('/api/v1/errors/'),
    (route) => errorsRoute(route, route.request())
  );
  await page.route(
    (url) => url.pathname === '/api/v1/audit-logs' || url.pathname.startsWith('/api/v1/audit-logs/'),
    (route) => auditRoute(route, route.request())
  );
  await page.route(
    (url) => url.pathname === '/api/v1/system-notices' || url.pathname.startsWith('/api/v1/system-notices/'),
    (route) => noticesRoute(route, route.request())
  );
  await page.route('**/api/v1/platform-analytics', (route) => {
    if (route.request().method() !== 'GET') return refuse(route, route.request(), '/platform-analytics');
    return json(route, ANALYTICS);
  });
  // The dev server has no /version.json (it is written at build), so the
  // build the server serves is answered here: none known, then the new one.
  await page.route(
    (url) => url.pathname === '/version.json',
    (route) =>
      state.release === 'new'
        ? json(route, { buildId: NEW_BUILD, builtAt: new Date().toISOString(), version: null })
        : json(route, { detail: 'Not found' }, 404)
  );
  await page.route('**/api/v1/organization/setup-checklist', (route) =>
    json(route, { items: [], completed_count: 0, total_count: 0, enabled_modules: enabledModules() })
  );
  // The shell's integration reads, as 03-admin-06-integrations left them.
  await page.route('**/api/v1/integrations/connected', (route) =>
    json(
      route,
      ['ical', 'generic-webhook'].map((type) => ({ integration_type: type, status: 'connected', enabled: true }))
    )
  );
  await page.route('**/api/v1/integrations/weather/active-alerts', (route) => json(route, []));
  await page.route('**/api/v1/organization/modules', (route) => {
    if (route.request().method() !== 'GET') return refuse(route, route.request(), '/organization/modules');
    return json(route, { enabled_modules: enabledModules(), module_settings: MODULE_SETTINGS, configured: true });
  });
  await page.route('**/api/v1/organization/profile', (route) => {
    if (route.request().method() !== 'GET') return refuse(route, route.request(), '/organization/profile');
    return json(route, PROFILE);
  });
  await page.route('**/api/v1/onboarding/status', (route) =>
    json(route, {
      needs_onboarding: false,
      is_completed: true,
      current_step: 12,
      total_steps: 12,
      steps_completed: {},
      organization_name: DEPARTMENT,
    })
  );
  await page.route('**/api/v1/auth/me', (route) => json(route, OWNER_ME));
  await page.route('**/api/v1/auth/branding', (route) =>
    json(route, { name: DEPARTMENT, logo: state.logo, navigation_layout: 'left' })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/operational-ranks',
    (route) => json(route, RANKS)
  );
  await page.route(`**/api/v1/users/${OWNER.id}/with-roles`, (route) => json(route, OWNER_RECORD));
  await page.route('**/api/v1/users/me/email-choices**', (route) =>
    json(route, { email_notifications: true, choices: [], always_sent: [] })
  );

  // The owner's work list is not this chapter's subject, so it is empty.
  await page.route('**/api/v1/dashboard/work', (route) => json(route, NO_WORK));

  // ── The dashboard's personal reads, answered as for an account with no
  // shifts, events, training, gear or hours of its own. ──
  await page.route('**/api/v1/scheduling/my-hours-history**', (route) =>
    json(route, { current_month: { hours: 0, shifts: 0, calls: 0 }, months: [], years: [], all_time: { hours: 0 } })
  );
  await page.route('**/api/v1/scheduling/my-shifts**', (route) => json(route, { shifts: [], total: 0 }));
  await page.route('**/api/v1/scheduling/shifts/open**', (route) => json(route, []));
  await page.route('**/api/v1/scheduling/eligibility/positions**', (route) =>
    json(route, { positions: [], is_excluded: false })
  );
  await page.route('**/api/v1/admin-hours/summary**', (route) =>
    json(route, {
      totalHours: 0,
      totalEntries: 0,
      approvedHours: 0,
      approvedEntries: 0,
      pendingHours: 0,
      pendingEntries: 0,
      byCategory: [],
    })
  );
  await page.route(`**/api/v1/inventory/users/${OWNER.id}/inventory**`, (route) =>
    json(route, { permanent_assignments: [], issued_items: [], active_checkouts: [] })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/users/leave-requests/summary', (route) =>
    json(route, { requests_enabled: false, to_decide: 0, waiting_on_me: 0 })
  );
  await page.route('**/api/v1/users/property-return-reminders/overdue', (route) =>
    json(route, { overdue_count: 0, members: [] })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: true, pending: 0 })
  );
  await page.route('**/api/v1/training/programs/enrollments/me**', (route) => json(route, []));
  await page.route(
    (url) => url.pathname === '/api/v1/events',
    (route) => json(route, [])
  );
  await page.route('**/api/v1/training/module-config/my-training**', (route) =>
    json(route, { hours_summary: { hours_this_month: 0, total_hours: 0 }, certifications: [] })
  );
  await page.route('**/api/v1/training/module-config/config', (route) =>
    json(route, { organization_id: ORG_ID, practical_skills_method: 'skills_testing' })
  );
  await page.route('**/api/v1/scheduling/settings**', (route) =>
    json(route, {
      platoons_enabled: false,
      require_end_of_shift_checks: false,
      call_tracking: { mode: 'detailed', call_types: [] },
      signup_closes_minutes_before: 0,
      late_signup_grace_minutes: 60,
      open_ended_shift_cushion_hours: 12,
    })
  );
  await page.route('**/api/v1/auth/session-settings', (route) =>
    json(route, {
      session_timeout_minutes: 15,
      password_max_age_days: 90,
      session_ends_at: ahead(11 * HOUR),
      is_kiosk: false,
      kiosk_available: true,
    })
  );
  await page.route('**/api/v1/messages/inbox**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return json(route, path.endsWith('/unread-count') ? { unread_count: 0 } : []);
  });
}

/** The plain round logo 02-setup-01-organization uploaded. */
async function drawLogo(page: Page): Promise<string> {
  const url = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const g = canvas.getContext('2d');
    if (!g) return '';
    g.fillStyle = '#991b1b';
    g.beginPath();
    g.arc(128, 128, 120, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#ffffff';
    g.lineWidth = 8;
    g.beginPath();
    g.arc(128, 128, 100, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = '#ffffff';
    g.font = 'bold 64px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('OFD', 128, 132);
    return canvas.toDataURL('image/png');
  });
  if (!url) throw new Error('could not draw the logo');
  return url;
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 03-admin-08-maintenance', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*?\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await mockMaintenance(page);

  // Off camera: draw the logo on the app origin and plant the session.
  await page.goto('/privacy');
  state.logo = await drawLogo(page);
  await page.evaluate(() => localStorage.setItem('has_session', '1'));
  const devOrigin = new URL(page.url()).origin;

  await page.goto('/dashboard');
  const main = page.getByRole('main');
  await main.getByRole('heading', { name: `Hi, ${OWNER.first}`, level: 1 }).waitFor({ timeout: 15_000 });
  await settle(page);

  const nav = page.getByRole('navigation', { name: 'Side navigation' });
  const navButton = (name: string) => menuEntry(nav, { name, exact: true });
  const group = (label: string) =>
    nav.locator(`button[aria-controls="submenu-${label.replace(/[^a-zA-Z0-9]+/g, '-')}"]`);
  const openGroup = async (label: string) => {
    const button = group(label);
    if ((await button.getAttribute('aria-expanded')) !== 'true') {
      await tap(page, button);
      await expect(button).toHaveAttribute('aria-expanded', 'true');
    }
  };
  const accountSection = (name: string) =>
    main.getByRole('navigation', { name: 'Account sections' }).getByRole('button', { name, exact: true });
  const notice = (title: string) => page.getByRole('alert').filter({ hasText: title });
  const custodyNotice = notice(KEY_CUSTODY_NOTICE.title);
  const backupsNotice = notice(BACKUPS_NOTICE.title);
  const auditEvent = (type: string) => main.getByRole('button', { name: type, exact: true });
  const updateBanner = page.getByRole('alert').filter({ hasText: 'A new version of The Logbook is available.' });
  /** Nothing on screen carries the dev server's address. */
  const noDevOrigin = () => expect(page.locator('body')).not.toContainText(devOrigin);

  await recordShots(page, '03-admin-08-maintenance', async (shot) => {
    // ── Regular maintenance ──

    await shot('intro', async () => {
      await expect(custodyNotice).toBeVisible();
      await expect(backupsNotice).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('weekly-errors', async () => {
      await centre(page, nav.getByText('Administration', { exact: true }));
      await page.waitForTimeout(600);
      await openGroup('Organization Settings');
      await tap(page, navButton('Error Monitor'));
      await page.waitForURL('**/admin/errors');
      await main.getByRole('heading', { name: 'Error Monitor', level: 1 }).waitFor();
      await expect(main.getByText('×37', { exact: true })).toBeVisible();
      await settle(page);
      await centre(page, main.getByText('×37', { exact: true }));
    });

    await shot('weekly-audit', async () => {
      await tap(page, navButton('Audit Log'));
      await page.waitForURL('**/admin/audit-log');
      await main.getByRole('heading', { name: 'Audit Log', level: 1 }).waitFor();
      await expect(auditEvent('role_updated')).toBeVisible();
      await settle(page);
      const search = main.getByRole('searchbox', { name: 'Search audit log', exact: true });
      await tap(page, search);
      await search.pressSequentially('login_failed', { delay: 60 });
      await search.press('Enter');
      await expect.poll(() => state.auditQueries.at(-1)).toEqual({ search: 'login_failed', category: null });
      await expect(auditEvent('login_failed')).toHaveCount(5);
      await expect(auditEvent('role_updated')).toHaveCount(0);
      await centre(page, main.getByRole('region', { name: 'Audit log entries' }));
    });

    await shot('monthly-analytics', async () => {
      await tap(page, navButton('Platform Analytics'));
      await page.waitForURL('**/admin/platform-analytics');
      await main.getByRole('heading', { name: 'Platform Analytics', level: 1 }).waitFor();
      await expect(main.getByText('72.5%', { exact: true })).toBeVisible();
      await settle(page);
      await page.waitForTimeout(1500);
      await centre(page, main.getByRole('heading', { name: 'Module Usage', level: 2, exact: true }));
      await expect(main.getByText('Last activity: Never', { exact: true })).toHaveCount(1);
    });

    await shot('quarterly-roles', async () => {
      await tap(page, navButton('Audit Log'));
      await page.waitForURL('**/admin/audit-log');
      await main.getByRole('heading', { name: 'Audit Log', level: 1 }).waitFor();
      await expect(auditEvent('role_updated')).toBeVisible();
      await choose(page, main.getByLabel('Filter by category'), 'roles');
      await expect.poll(() => state.auditQueries.at(-1)).toEqual({ search: null, category: 'roles' });
      await expect(auditEvent('login_failed')).toHaveCount(0);
      const replaced = auditEvent('user_roles_replaced');
      await tap(page, replaced);
      await expect(replaced).toHaveAttribute('aria-expanded', 'true');
    });

    // ── Updating The Logbook ──

    await shot('update-version', async () => {
      await tap(page, navButton('My Account'));
      await page.waitForURL('**/account**');
      await tap(page, accountSection('App'));
      await main.getByRole('heading', { name: 'App Version', level: 2 }).waitFor();
      await expect(main.getByText('Installed version', { exact: true })).toBeVisible();
      await expect(main.getByText(/^Released /)).toBeVisible();
      await settle(page);
      await centre(page, main.getByRole('heading', { name: 'App Version', level: 2 }));
    });

    await shot('update-before', async () => {
      await page.waitForTimeout(1500);
    });

    await shot('update-banner', async () => {
      // The server now serves the new build; going back online is one of the
      // moments the app checks, and it skips the one-minute wait between checks.
      state.release = 'new';
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await expect(updateBanner).toBeVisible();
      await expect(updateBanner.getByRole('button', { name: 'Reload now', exact: true })).toBeVisible();
      await centre(page, updateBanner);
    });

    await shot('update-refresh', async () => {
      // Dismissed rather than reloaded: the dev server has no new build to load.
      await tap(page, page.getByRole('button', { name: 'Remind me about this update later', exact: true }));
      await expect(updateBanner).toHaveCount(0);
      state.release = 'unknown';
      const force = main.getByRole('button', { name: 'Force refresh', exact: true });
      await centre(page, force);
      const box = await force.boundingBox();
      if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
    });

    await shot('update-timing', async () => {
      await page.waitForTimeout(1000);
    });

    // ── Backups ──

    await shot('backup-service', async () => {
      await tap(page, navButton('Dashboard'));
      await page.waitForURL('**/dashboard');
      await main.getByRole('heading', { name: `Hi, ${OWNER.first}`, level: 1 }).waitFor();
      await settle(page);
      await expect(backupsNotice).toBeVisible();
    });

    await shot('backup-drill', async () => {
      await page.waitForTimeout(1000);
    });

    await shot('backup-encrypt', async () => {
      await centre(page, backupsNotice);
      await expect(backupsNotice).toContainText('scripts/backup-keygen.sh');
    });

    const custodyDialog = page.getByRole('dialog', { name: 'Confirm the encryption key is stored safely' });

    await shot('backup-keys', async () => {
      const confirmButton = custodyNotice.getByRole('button', {
        name: 'Confirm the key is stored safely',
        exact: true,
      });
      await centre(page, confirmButton);
      await tap(page, confirmButton);
      await expect(custodyDialog).toBeVisible();
      await expect(custodyDialog).toContainText(`Key fingerprint: ${KEY_FINGERPRINT}`);
    });

    await shot('backup-confirm', async () => {
      await tap(page, custodyDialog.getByRole('button', { name: 'It is stored separately', exact: true }));
      await expect.poll(() => state.custodyPosts).toEqual([{ key_fingerprint: KEY_FINGERPRINT }]);
      await expect(page.getByText('Encryption key safekeeping confirmed')).toBeVisible();
      await expect(custodyNotice).toHaveCount(0);
      await expect(backupsNotice).toBeVisible();
    });

    await shot('backup-offsite', async () => {
      await centre(page, backupsNotice);
      await noDevOrigin();
    });

    await shot('outro', async () => {
      await page.mouse.move(SCREEN.width - 8, SCREEN.height - 8);
      await settle(page);
    });
  });

  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
