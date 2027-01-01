import { expect, test, type Page, type Request, type Route } from '@playwright/test';

import { TEST_USER, mockApi } from '../../../frontend/src/e2e/helpers';
import { NOTHING_WAITING } from '../../lib/dashboardWork';
import { SCALE, ZONE, centre, choose, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { menuEntry } from '../../lib/sideMenu';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * IT Manager Guide, Chapter 5 — "Security Configuration", on a landscape
 * tablet.
 *
 * Oakville Fire Department as 03-admin-03-positions left it. Dana Whitfield,
 * the System Owner, holds IT Manager (`*`) and signs in with an authenticator
 * app; she has no passkey.
 *
 * Followed as the app runs it, not as the script first wrote it:
 * - The MFA policy is one org-wide switch (Organization Settings →
 *   Authentication → MFA Policy, MfaPolicyCard.tsx; PUT /auth/mfa/policy).
 *   There is no per-position setting. The floor for privileged members is a
 *   list of permissions (PRIVILEGED_PERMISSIONS in services/mfa_policy.py),
 *   not positions, with MFA_GRACE_DAYS (14) started the first time such a
 *   member is seen without a second factor; the org-wide switch has no grace
 *   (evaluate_mfa_requirement in api/dependencies.py).
 * - Password and session rules are environment settings (core/config.py);
 *   the Password tab's checklist is a fixed copy of the defaults
 *   (utils/passwordValidation.ts DEFAULT_REQUIREMENTS).
 * - IP Security is country blocking and member-filed exceptions, with no
 *   menu entry; approving needs a step-up, and neither the member nor the
 *   filer may approve (ip_security_service.approve_exception). Country rules
 *   added at runtime need GEOIP_ALLOW_COUNTRY_RULE_MANAGEMENT, and the
 *   deploy-time BLOCKED_COUNTRIES are not listed.
 * - Lockout and throttle numbers are MAX_LOGIN_ATTEMPTS,
 *   ACCOUNT_LOCKOUT_DURATION_MINUTES and SUSPICIOUS_IP_* in core/config.py;
 *   the brute-force alert needs a pattern, here one address failing on five
 *   or more members' accounts (accounts_failing_per_address in
 *   services/security_monitoring.py).
 *
 * The step-up, the IP approval, the alert acknowledgement and resolution, and
 * the weekly-report schedule are asserted by body. Nothing toggles the MFA
 * policy. Any write this capture does not expect, and any read none of its
 * routes answers, fails the run at the end. Every name is invented, every
 * email is at example.com, every address is an RFC 5737 documentation
 * address, and the authenticator code is six arbitrary digits.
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
const JORDAN = { id: 'member-3', name: 'Jordan Reyes', username: 'jordan_reyes' };
const CASEY = { id: 'member-4', name: 'Casey Morgan', username: 'casey_morgan' };

/** Six arbitrary digits; the step-up route below accepts only these. */
const AUTHENTICATOR_CODE = '482913';

/** Documentation addresses (RFC 5737). */
const HOTEL_ADDRESS = '198.51.100.24';
const STATION_ADDRESS = '192.0.2.10';
const GUESSER_ADDRESS = '203.0.113.77';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A moment `ms` before now, read when the response is built. */
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const ahead = (ms: number) => new Date(Date.now() + ms).toISOString();

const APPROVAL_NOTE = 'Confirmed with Jordan by phone.';
const RESOLUTION_NOTE = 'Blocked by the per-address throttle; no account was entered.';

// ── IP Security ──

interface Exception {
  id: string;
  ipAddress: string;
  exceptionType: string;
  reason: string;
  description: string | null;
  userId: string;
  organizationId: string;
  requestedDurationDays: number;
  validFrom: string | null;
  validUntil: string;
  approvalStatus: string;
  effectiveStatus: string;
  requestedBy: string;
  requestedAt: string;
  approvedBy: string | null;
  approvedAt: string | null;
  approvalNotes: string | null;
  approvedDurationDays: number | null;
  countryCode: string | null;
  countryName: string | null;
  useCase: string;
  userName: string;
  createdAt: string;
  updatedAt: string;
}

function jordanRequest(): Exception {
  const requested = ago(3 * HOUR);
  return {
    id: 'ipx-1',
    ipAddress: HOTEL_ADDRESS,
    exceptionType: 'allowlist',
    reason: 'Two-week training course away; signing in from the hotel.',
    description: null,
    userId: JORDAN.id,
    organizationId: ORG_ID,
    requestedDurationDays: 14,
    validFrom: null,
    validUntil: new Date(Date.parse(requested) + 14 * DAY).toISOString(),
    approvalStatus: 'pending',
    effectiveStatus: 'pending',
    requestedBy: JORDAN.id,
    requestedAt: requested,
    approvedBy: null,
    approvedAt: null,
    approvalNotes: null,
    approvedDurationDays: null,
    countryCode: null,
    countryName: null,
    useCase: 'travel',
    userName: JORDAN.name,
    createdAt: requested,
    updatedAt: requested,
  };
}

const blockedAttempts = () => [
  {
    id: 'blk-1',
    ipAddress: '203.0.113.140',
    countryCode: 'KP',
    countryName: null,
    userId: null,
    blockReason: 'blocked_country:KP',
    blockDetails: null,
    requestPath: '/api/v1/auth/login',
    requestMethod: 'POST',
    userAgent: null,
    blockedAt: ago(5 * HOUR),
  },
  {
    id: 'blk-2',
    ipAddress: '192.0.2.61',
    countryCode: 'IR',
    countryName: null,
    userId: null,
    blockReason: 'blocked_country:IR',
    blockDetails: null,
    requestPath: '/login',
    requestMethod: 'GET',
    userAgent: null,
    blockedAt: ago(30 * HOUR),
  },
];

// ── Security alerts ──

interface Alert {
  id: string;
  alert_type: string;
  threat_level: string;
  timestamp: string;
  description: string;
  source_ip: string;
  user_id: string | null;
  details: Record<string, unknown>;
  acknowledged: boolean;
  acknowledged_by: string | null;
  acknowledged_at: string | null;
  resolved: boolean;
  resolved_by: string | null;
  resolved_at: string | null;
  resolution_note: string | null;
}

const BRUTE_FORCE_ID = 'alert-bf-1';

const bruteForce = (): Alert => ({
  id: BRUTE_FORCE_ID,
  alert_type: 'brute_force',
  threat_level: 'high',
  timestamp: ago(2 * HOUR),
  description: "One address is failing to sign in to several members' accounts",
  source_ip: GUESSER_ADDRESS,
  user_id: null,
  details: { failed_attempts: 12, accounts_tried: 6, unknown_names_tried: 0, time_window: '1 hour' },
  acknowledged: false,
  acknowledged_by: null,
  acknowledged_at: null,
  resolved: false,
  resolved_by: null,
  resolved_at: null,
  resolution_note: null,
});

// ── State ──

interface WeeklyReport {
  enabled: boolean;
  weekday: number;
  hour: number;
}

interface State {
  /** Whether the session has re-verified; until it has, a sensitive write is refused. */
  steppedUp: boolean;
  stepUps: Record<string, unknown>[];
  /** Writes the step-up refused, by path. */
  refused: string[];
  exception: Exception;
  approvals: { id: string; body: Record<string, unknown> }[];
  alert: Alert;
  acknowledged: string[];
  resolutions: { id: string; body: Record<string, unknown> }[];
  weekly: WeeklyReport;
  weeklySaves: Record<string, unknown>[];
  /** The plain round logo 02-setup-01-organization uploaded, drawn on the app origin. */
  logo: string;
  unexpected: string[];
  unmocked: Set<string>;
}

const state: State = {
  steppedUp: false,
  stepUps: [],
  refused: [],
  exception: jordanRequest(),
  approvals: [],
  alert: bruteForce(),
  acknowledged: [],
  resolutions: [],
  weekly: { enabled: true, weekday: 0, hour: 7 },
  weeklySaves: [],
  logo: '',
  unexpected: [],
  unmocked: new Set(),
};

/** The answer require_stepup gives a session that has not re-verified. */
const stepUpRequired = (route: Route, path: string) => {
  state.refused.push(path);
  return route.fulfill({
    status: 403,
    contentType: 'application/json',
    headers: { 'X-Stepup-Required': 'true' },
    body: JSON.stringify({ detail: 'Please confirm your identity to continue.', code: 'LB-AUTH-013' }),
  });
};

async function ipSecurityRoute(route: Route, request: Request) {
  const method = request.method();
  const path = new URL(request.url()).pathname.replace(/^\/api\/v1\/ip-security\/?/, '');
  const pending = state.exception.approvalStatus === 'pending';
  if (method === 'GET') {
    if (path === 'exceptions/pending') return json(route, pending ? [state.exception] : []);
    if (path === 'exceptions') return json(route, { items: [state.exception], total: 1 });
    if (path === 'blocked-attempts') return json(route, { items: blockedAttempts(), total: 2 });
    if (path === 'blocked-countries') return json(route, []);
    if (path === 'blocked-countries/management') return json(route, { enabled: false });
    state.unmocked.add(`GET /ip-security/${path}`);
    return route.fallback();
  }
  if (method === 'POST' && path === `exceptions/${state.exception.id}/approve` && pending) {
    if (!state.steppedUp) return stepUpRequired(route, `POST /ip-security/${path}`);
    const body = request.postDataJSON() as Record<string, unknown>;
    state.approvals.push({ id: state.exception.id, body });
    const days = typeof body.approved_duration_days === 'number' ? body.approved_duration_days : 14;
    const now = new Date().toISOString();
    state.exception = {
      ...state.exception,
      approvalStatus: 'approved',
      effectiveStatus: 'approved',
      approvedBy: OWNER.id,
      approvedAt: now,
      approvalNotes: typeof body.approval_notes === 'string' ? body.approval_notes : null,
      approvedDurationDays: days,
      validFrom: now,
      validUntil: ahead(days * DAY),
      updatedAt: now,
    };
    return json(route, state.exception);
  }
  state.unexpected.push(`${method} /ip-security/${path}`);
  return json(route, { detail: 'Not in this guide' }, 404);
}

/** GET /security/alerts: the newest alerts in one state, and the whole counts. */
function alertList(which: string) {
  const resolvedBefore = 1;
  const open = state.alert.resolved ? 0 : 1;
  const counts = {
    open,
    unacknowledged: open && !state.alert.acknowledged ? 1 : 0,
    acknowledged: open && state.alert.acknowledged ? 1 : 0,
    resolved: resolvedBefore + (state.alert.resolved ? 1 : 0),
  };
  const inState =
    which === 'resolved'
      ? state.alert.resolved
      : which === 'acknowledged'
        ? open === 1 && state.alert.acknowledged
        : which === 'unacknowledged'
          ? open === 1 && !state.alert.acknowledged
          : open === 1;
  const alerts = inState ? [state.alert] : [];
  return { alerts, total: alerts.length, counts };
}

async function securityRoute(route: Route, request: Request) {
  const method = request.method();
  const url = new URL(request.url());
  const path = url.pathname.replace(/^\/api\/v1\/security\/?/, '');
  if (method === 'GET' && path === 'alerts') return json(route, alertList(url.searchParams.get('state') ?? 'open'));
  if (method === 'GET' && path === 'weekly-report') return json(route, weeklyView());
  if (method === 'PUT' && path === 'weekly-report') {
    const body = request.postDataJSON() as Record<string, unknown>;
    state.weeklySaves.push(body);
    state.weekly = {
      enabled: body.enabled === true,
      weekday: typeof body.weekday === 'number' ? body.weekday : state.weekly.weekday,
      hour: typeof body.hour === 'number' ? body.hour : state.weekly.hour,
    };
    return json(route, weeklyView());
  }
  if (method === 'POST' && path === `alerts/${BRUTE_FORCE_ID}/acknowledge` && !state.alert.acknowledged) {
    state.acknowledged.push(BRUTE_FORCE_ID);
    state.alert = {
      ...state.alert,
      acknowledged: true,
      acknowledged_by: OWNER.username,
      acknowledged_at: new Date().toISOString(),
    };
    return json(route, { status: 'acknowledged', alert_id: BRUTE_FORCE_ID });
  }
  if (method === 'POST' && path === `alerts/${BRUTE_FORCE_ID}/resolve` && !state.alert.resolved) {
    const body = request.postDataJSON() as Record<string, unknown>;
    state.resolutions.push({ id: BRUTE_FORCE_ID, body });
    state.alert = {
      ...state.alert,
      resolved: true,
      resolved_by: OWNER.username,
      resolved_at: new Date().toISOString(),
      resolution_note: typeof body.note === 'string' ? body.note : null,
    };
    return json(route, { status: 'resolved', alert_id: BRUTE_FORCE_ID });
  }
  if (method === 'GET') {
    state.unmocked.add(`GET /security/${path}`);
    return route.fallback();
  }
  state.unexpected.push(`${method} /security/${path}`);
  return json(route, { detail: 'Not in this guide' }, 404);
}

/** The report's last run: the latest Monday, 7:00 on the department's clock, that has passed. */
function lastScheduledRun(): string {
  for (let back = 0; back < 8; back += 1) {
    const day = zoneDay(-back);
    const run = zoned(day, 7, 0);
    if (day.getUTCDay() === 1 && run.getTime() < Date.now()) return run.toISOString();
  }
  throw new Error('no Monday in the last eight days');
}

const weeklyView = () => ({
  ...state.weekly,
  last_sent_at: lastScheduledRun(),
  timezone: ZONE,
  recipient_count: 1,
  recipients_are_fallback: false,
});

// ── Audit log ──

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

/** The department's log as it stands when the page asks, newest first. */
function auditEntries(): AuditEntry[] {
  const dana = { user_id: OWNER.id, username: OWNER.username, ip_address: STATION_ADDRESS };
  const now = Date.now();
  const recent = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  const rows: AuditEntry[] = [];
  let id = 4120;
  const add = (entry: Omit<AuditEntry, 'id'>) => rows.push({ id: id--, ...entry });
  if (state.weeklySaves.length > 0) {
    add({
      timestamp: recent(1),
      event_type: 'security_weekly_report_updated',
      event_category: 'security',
      severity: 'info',
      ...dana,
      event_data: { ...state.weekly },
    });
  }
  if (state.alert.resolved) {
    add({
      timestamp: recent(2),
      event_type: 'security_alert_resolved',
      event_category: 'security',
      severity: 'info',
      ...dana,
      event_data: {
        alert_id: BRUTE_FORCE_ID,
        resolved_by: OWNER.username,
        resolution_note: state.alert.resolution_note,
      },
    });
  }
  if (state.alert.acknowledged) {
    add({
      timestamp: recent(2),
      event_type: 'security_alert_acknowledged',
      event_category: 'security',
      severity: 'info',
      ...dana,
      event_data: { alert_id: BRUTE_FORCE_ID, acknowledged_by: OWNER.username },
    });
  }
  if (state.approvals.length > 0) {
    add({
      timestamp: recent(3),
      event_type: 'ip_exception_approved',
      event_category: 'security',
      severity: 'warning',
      ...dana,
      event_data: { exception_id: state.exception.id, ip_address: HOTEL_ADDRESS, approved_duration_days: null },
    });
  }
  if (state.steppedUp) {
    add({
      timestamp: recent(3),
      event_type: 'stepup_verified',
      event_category: 'authentication',
      severity: 'info',
      ...dana,
      event_data: { method: 'totp' },
    });
  }
  add({
    timestamp: recent(12),
    event_type: 'login',
    event_category: 'authentication',
    severity: 'info',
    ...dana,
    event_data: { method: 'password+totp' },
  });
  add({
    timestamp: recent(120),
    event_type: 'brute_force_detected',
    event_category: 'security',
    severity: 'critical',
    user_id: null,
    username: null,
    ip_address: GUESSER_ADDRESS,
    event_data: { alert_type: 'brute_force', failed_attempts: 12, time_window: '1 hour', threshold: 10 },
  });
  add({
    timestamp: recent(180),
    event_type: 'ip_exception_requested',
    event_category: 'security',
    severity: 'info',
    user_id: JORDAN.id,
    username: JORDAN.username,
    ip_address: '198.51.100.9',
    event_data: { exception_id: state.exception.id, ip_address: HOTEL_ADDRESS, requested_duration_days: 14 },
  });
  add({
    timestamp: recent(26 * 60),
    event_type: 'login_failed',
    event_category: 'authentication',
    severity: 'warning',
    user_id: CASEY.id,
    username: CASEY.username,
    ip_address: '192.0.2.44',
    event_data: { reason: 'invalid_credentials' },
  });
  add({
    timestamp: recent(27 * 60),
    event_type: 'audit_log_queried',
    event_category: 'security',
    severity: 'info',
    ...dana,
    event_data: { filters: { event_category: 'roles' }, results_count: 2 },
  });
  add({
    timestamp: recent(28 * 60),
    event_type: 'user_roles_replaced',
    event_category: 'roles',
    severity: 'warning',
    ...dana,
    event_data: { user_id: CASEY.id, role_names: ['Regular Member', 'Training Officer', 'Safety Officer'] },
  });
  add({
    timestamp: recent(29 * 60),
    event_type: 'role_updated',
    event_category: 'roles',
    severity: 'info',
    ...dana,
    event_data: { role_id: 'role-training_officer', role_name: 'Training Officer' },
  });
  return rows;
}

async function auditRoute(route: Route, request: Request) {
  const method = request.method();
  const url = new URL(request.url());
  const path = url.pathname.replace(/^\/api\/v1\/audit-logs\/?/, '');
  if (method !== 'GET') {
    state.unexpected.push(`${method} /audit-logs/${path}`);
    return json(route, { detail: 'Not in this guide' }, 404);
  }
  const all = auditEntries();
  if (path === 'stats') {
    const tally = (key: (e: AuditEntry) => string) =>
      all.reduce<Record<string, number>>((acc, e) => ({ ...acc, [key(e)]: (acc[key(e)] ?? 0) + 1 }), {});
    return json(route, {
      total: all.length,
      by_severity: tally((e) => e.severity),
      by_category: tally((e) => e.event_category),
    });
  }
  if (path === '') {
    const q = url.searchParams;
    const search = (q.get('search') ?? '').toLowerCase();
    const logs = all.filter(
      (e) =>
        (!q.get('severity') || e.severity === q.get('severity')) &&
        (!q.get('event_category') || e.event_category === q.get('event_category')) &&
        (!search || e.event_type.includes(search) || (e.username ?? '').toLowerCase().includes(search))
    );
    const skip = Number(q.get('skip') ?? 0);
    const limit = Number(q.get('limit') ?? 50);
    return json(route, { logs: logs.slice(skip, skip + limit), total: logs.length, skip, limit });
  }
  state.unmocked.add(`GET /audit-logs/${path}`);
  return route.fallback();
}

// ── Dana's own record, and what the settings screens read about the department ──

const OWNER_RECORD = {
  ...TEST_USER,
  id: OWNER.id,
  organization_id: ORG_ID,
  username: OWNER.username,
  email: OWNER.email,
  first_name: OWNER.first,
  last_name: OWNER.last,
  full_name: `${OWNER.first} ${OWNER.last}`,
  display_name: `${OWNER.first} ${OWNER.last}`,
  membership_number: 'OFD-0100',
  phone: '(217) 555-0140',
  status: 'active',
  membership_type: 'active',
  rank: 'lieutenant',
  mfa_enabled: true,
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

/** As 02-setup-01-organization entered it. */
const PROFILE = {
  name: DEPARTMENT,
  short_name: '',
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

const RANKS = [
  ['fire_chief', 'Chief'],
  ['deputy_chief', 'Deputy Chief'],
  ['assistant_chief', 'Assistant Chief'],
  ['captain', 'Captain'],
  ['lieutenant', 'Lieutenant'],
  ['engineer', 'Driver Operator'],
  ['firefighter', 'Firefighter'],
  ['emt', 'EMT'],
  ['firefighter_ii', 'Firefighter II'],
].map(([code = '', name = ''], i) => ({
  id: `rank-${code}`,
  organization_id: ORG_ID,
  rank_code: code,
  display_name: name,
  description: null,
  sort_order: i,
  is_active: true,
  eligible_positions: null,
  default_permission_count: code === 'firefighter_ii' ? 0 : 1,
  is_built_in: code !== 'firefighter_ii',
  created_at: '2026-12-01T15:00:00Z',
  updated_at: '2026-12-01T15:00:00Z',
}));

// ── Organization settings, as setup saved them ──

const ORGANIZATION_SETTINGS = {
  contact_info_visibility: { enabled: false, show_email: false, show_phone: false, show_mobile: false },
  email_service: {
    enabled: true,
    platform: 'other',
    smtp_host: 'mail.example.org',
    smtp_port: 587,
    smtp_encryption: 'tls',
    use_tls: true,
    from_email: 'notices@example.org',
    from_name: DEPARTMENT,
  },
  file_storage: { platform: 'local' },
  auth: { provider: 'local' },
  appearance: { navigation_layout: 'left' },
  forms: { embed_allowed_origins: [] },
};

const ENABLED_MODULES = [
  'members',
  'events',
  'documents',
  'roles',
  'settings',
  'training',
  'inventory',
  'scheduling',
  'apparatus',
  'minutes',
  'forms',
  'elections',
  'reports',
];

async function mockSecurity(page: Page) {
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
  await page.route('**/api/v1/ip-security/**', (route) => ipSecurityRoute(route, route.request()));
  await page.route('**/api/v1/security/**', (route) => securityRoute(route, route.request()));
  await page.route(
    (url) => url.pathname === '/api/v1/audit-logs' || url.pathname.startsWith('/api/v1/audit-logs/'),
    (route) => auditRoute(route, route.request())
  );
  await page.route('**/api/v1/auth/step-up', (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    state.stepUps.push(body);
    if (body.code !== AUTHENTICATOR_CODE)
      return json(route, { detail: 'Verification failed', code: 'LB-AUTH-004' }, 400);
    state.steppedUp = true;
    return json(route, { verified: true, valid_for_minutes: 10 });
  });
  await page.route('**/api/v1/auth/mfa/policy', (route) => {
    if (route.request().method() !== 'GET') {
      state.unexpected.push(`${route.request().method()} /auth/mfa/policy`);
      return json(route, { detail: 'Not in this guide' }, 404);
    }
    return json(route, { mfa_required: false, passkeys_enabled: true });
  });
  await page.route('**/api/v1/auth/mfa/status', (route) =>
    json(route, { mfa_enabled: true, passkey_count: 0, recovery_codes_remaining: 10 })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/auth/passkeys',
    (route) => json(route, { passkeys: [], max_passkeys: 3, available: true, allowed: true })
  );
  await page.route('**/api/v1/station-sign-in/pin', (route) =>
    json(route, { state: 'none', set_at: null, stations_take_cards: false })
  );
  await page.route(`**/api/v1/users/${OWNER.id}/with-roles`, (route) => json(route, OWNER_RECORD));
  await page.route('**/api/v1/users/me/email-choices**', (route) =>
    json(route, { email_notifications: true, choices: [], always_sent: [] })
  );
  await page.route('**/api/v1/organization/profile', (route) => {
    if (route.request().method() !== 'GET') {
      state.unexpected.push(`${route.request().method()} /organization/profile`);
      return json(route, { detail: 'Not in this guide' }, 404);
    }
    return json(route, PROFILE);
  });
  await page.route(
    (url) => url.pathname === '/api/v1/operational-ranks',
    (route) => json(route, RANKS)
  );
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route(
    (url) => url.pathname === '/api/v1/organization/settings',
    (route) => json(route, ORGANIZATION_SETTINGS)
  );
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { enabled_modules: ENABLED_MODULES, module_settings: {}, configured: true })
  );
  await page.route('**/api/v1/organization/setup-checklist', (route) =>
    json(route, { items: [], completed_count: 6, total_count: 15, enabled_modules: ENABLED_MODULES })
  );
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
  await page.route('**/api/v1/auth/me', (route) =>
    json(route, {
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
      // An authenticator app and no passkey: the step-up asks for a code.
      mfa_enabled: true,
      passkey_count: 0,
    })
  );
  await page.route('**/api/v1/auth/branding', (route) =>
    json(route, { name: DEPARTMENT, logo: state.logo, navigation_layout: 'left' })
  );

  // ── The dashboard's personal reads, answered as for an account with no
  // shifts, events, training, gear or hours yet. ──
  await page.route('**/api/v1/dashboard/work', (route) => json(route, NOTHING_WAITING));
  await page.route('**/api/v1/scheduling/my-hours-history**', (route) =>
    json(route, { current_month: { hours: 0, shifts: 0, calls: 0 }, months: [], years: [], all_time: { hours: 0 } })
  );
  await page.route('**/api/v1/scheduling/my-shifts**', (route) => json(route, { shifts: [], total: 0 }));
  await page.route('**/api/v1/scheduling/shifts/open**', (route) => json(route, []));
  await page.route('**/api/v1/scheduling/eligibility/positions**', (route) =>
    json(route, { positions: [], is_excluded: false })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/events',
    (route) => json(route, [])
  );
  await page.route('**/api/v1/training/module-config/my-training**', (route) =>
    json(route, { hours_summary: { hours_this_month: 0, total_hours: 0 }, certifications: [] })
  );
  await page.route('**/api/v1/training/programs/enrollments/me**', (route) => json(route, []));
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
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/training/module-config/config', (route) =>
    json(route, { organization_id: ORG_ID, practical_skills_method: 'skills_testing' })
  );
  // The shell's own reads: no notices, the shipped session limits, and
  // scheduling as setup left it, with nothing stored yet.
  await page.route('**/api/v1/system-notices', (route) => json(route, []));
  await page.route('**/api/v1/auth/session-settings', (route) =>
    json(route, {
      session_timeout_minutes: 15,
      password_max_age_days: 90,
      session_ends_at: ahead(11 * HOUR),
      is_kiosk: false,
      kiosk_available: true,
    })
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
  await page.route('**/api/v1/scheduling/shift-settings', (route) => json(route, { settings: {}, stored: false }));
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

test('capture 03-admin-04-security', async ({ page }) => {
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
  await mockSecurity(page);

  // Off camera: draw the logo on the app origin and plant the session.
  await page.goto('/privacy');
  state.logo = await drawLogo(page);
  await page.evaluate(() => localStorage.setItem('has_session', '1'));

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
  const settingsSection = (name: string) =>
    main.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name, exact: true });
  const authPage = (name: string) =>
    main.getByRole('navigation', { name: 'Authentication pages' }).getByRole('button', { name, exact: true });
  const accountSection = (name: string) =>
    main.getByRole('navigation', { name: 'Account sections' }).getByRole('button', { name, exact: true });
  const requireSwitch = main.getByRole('switch', { name: 'Require two-factor authentication' });
  const passkeySwitch = main.getByRole('switch', { name: 'Allow passkeys' });
  const confirmDialog = page.getByRole('dialog', { name: "Confirm it's you", exact: true });

  await recordShots(page, '03-admin-04-security', async (shot) => {
    // ── Two-factor sign-in ──

    await shot('intro', async () => {
      await page.waitForTimeout(1500);
    });

    await shot('mfa-open', async () => {
      await centre(page, nav.getByText('Administration', { exact: true }));
      await page.waitForTimeout(600);
      await openGroup('Organization Settings');
      await tap(page, navButton('Organization'));
      await page.waitForURL('**/settings**');
      await main.getByRole('heading', { name: 'Organization Settings', level: 1 }).waitFor();
      await settle(page);
      await tap(page, settingsSection('Authentication'));
      await tap(page, authPage('MFA Policy'));
      await expect(requireSwitch).toHaveAttribute('aria-checked', 'false');
      await centre(page, requireSwitch);
    });

    await shot('mfa-floor', async () => {
      await expect(main.getByText(/When on, members must set up a passkey or an authenticator app/)).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('mfa-switch', async () => {
      const box = await requireSwitch.boundingBox();
      if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
      await page.waitForTimeout(1500);
      // Left as it was: nothing writes the policy.
      await expect(requireSwitch).toHaveAttribute('aria-checked', 'false');
    });

    await shot('passkeys', async () => {
      await centre(page, passkeySwitch);
      await expect(passkeySwitch).toHaveAttribute('aria-checked', 'true');
      await expect(main.getByText(/Turning this off stops new passkeys being added/)).toBeVisible();
    });

    // ── A member's own two-factor ──

    await shot('my-security', async () => {
      await tap(page, navButton('My Account'));
      await page.waitForURL('**/account**');
      await tap(page, accountSection('Security'));
      await main.getByRole('heading', { name: 'Two-Factor Authentication', level: 2 }).waitFor();
      await expect(main.getByText(/You have no passkeys/)).toBeVisible();
      await expect(main.getByText('Authenticator app is')).toContainText('10 recovery codes left');
      await settle(page);
    });

    await shot('recovery', async () => {
      await tap(page, main.getByRole('button', { name: 'Regenerate recovery codes', exact: true }));
      await expect(
        main.getByText('This replaces your existing recovery codes — the old ones stop working.')
      ).toBeVisible();
      await page.waitForTimeout(3500);
      // Backed out of: a new set is not made on camera.
      await tap(page, main.getByRole('button', { name: 'Cancel', exact: true }));
    });

    // ── Passwords and sessions ──

    await shot('password', async () => {
      await tap(page, accountSection('Password'));
      await main.getByRole('heading', { name: 'Change Password', level: 2 }).waitFor();
      const rules = main.getByText('Password must contain:');
      await centre(page, rules);
      await expect(main.getByText('At least 12 characters')).toBeVisible();
    });

    await shot('sessions', async () => {
      await page.waitForTimeout(1000);
    });

    // ── IP Security ──

    await shot('ip-open', async () => {
      // No menu reaches it, so the address is opened inside the running app.
      await page.evaluate(() => {
        window.history.pushState({}, '', '/ip-security');
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
      await main.getByRole('heading', { name: 'IP Security', level: 1 }).waitFor();
      await settle(page);
      await expect(main.getByText('Review IP exception requests and manage blocked countries')).toBeVisible();
    });

    const jordanRow = () => main.locator('tr').filter({ hasText: JORDAN.name });

    await shot('ip-pending', async () => {
      await expect(main.getByRole('button', { name: /^Pending Requests/ })).toContainText('1');
      await centre(page, jordanRow());
      await expect(jordanRow()).toContainText(HOTEL_ADDRESS);
      await expect(jordanRow()).toContainText('Travel');
      await expect(jordanRow()).toContainText('14 days');
    });

    await shot('ip-approve', async () => {
      await tap(page, main.getByRole('button', { name: `Approve ${HOTEL_ADDRESS} for ${JORDAN.name}`, exact: true }));
      const dialog = page.getByRole('dialog', { name: 'Approve Exception' });
      await dialog.waitFor();
      await expect(dialog.getByText(HOTEL_ADDRESS)).toBeVisible();
      const notes = dialog.getByLabel('Notes (optional)');
      await tap(page, notes);
      await notes.pressSequentially(APPROVAL_NOTE, { delay: 45 });
      await tap(page, dialog.getByRole('button', { name: 'Approve', exact: true }));
      await confirmDialog.waitFor();
      expect(state.refused).toEqual([`POST /ip-security/exceptions/${state.exception.id}/approve`]);
      const code = confirmDialog.getByLabel('Authenticator code');
      await tap(page, code);
      await code.pressSequentially(AUTHENTICATOR_CODE, { delay: 140 });
      await page.waitForTimeout(400);
      await tap(page, confirmDialog.getByRole('button', { name: 'Confirm', exact: true }));
      await expect.poll(() => state.stepUps).toEqual([{ code: AUTHENTICATOR_CODE }]);
      await expect.poll(() => state.approvals).toEqual([{ id: 'ipx-1', body: { approval_notes: APPROVAL_NOTE } }]);
      await expect(dialog).toHaveCount(0);
      await expect(confirmDialog).toHaveCount(0);
      await expect(main.getByText('No requests are waiting for review.')).toBeVisible();
    });

    await shot('ip-approved', async () => {
      await tap(page, main.getByRole('button', { name: 'All Exceptions', exact: true }));
      await expect(jordanRow()).toContainText('Approved');
      await expect(jordanRow()).toContainText('Expires');
      await expect(main.getByRole('button', { name: `Revoke ${HOTEL_ADDRESS} for ${JORDAN.name}` })).toBeVisible();
      await centre(page, jordanRow());
    });

    await shot('ip-countries', async () => {
      await tap(page, main.getByRole('button', { name: 'Blocked Attempts', exact: true }));
      await expect(main.getByText('blocked_country:KP')).toBeVisible();
      await page.waitForTimeout(3000);
      await tap(page, main.getByRole('button', { name: 'Blocked Countries', exact: true }));
      await expect(main.getByText('No countries have been blocked here.')).toBeVisible();
      await expect(
        main.getByText("Countries blocked in the server's BLOCKED_COUNTRIES setting are not listed.")
      ).toBeVisible();
    });

    // ── Security alerts ──

    const alertCard = () => main.locator('li').filter({ hasText: 'Brute-force sign-in' });

    await shot('alerts', async () => {
      await openGroup('Organization Settings');
      await tap(page, navButton('Security Alerts'));
      await page.waitForURL('**/admin/security-alerts');
      await main.getByRole('heading', { name: 'Security Alerts', level: 1 }).waitFor();
      await settle(page);
      await expect(alertCard()).toContainText("One address is failing to sign in to several members' accounts");
      await expect(alertCard()).toContainText('failed attempts: 12');
      await centre(page, alertCard());
    });

    await shot('lockout', async () => {
      await page.waitForTimeout(1500);
    });

    await shot('resolve', async () => {
      await tap(page, alertCard().getByRole('button', { name: 'Acknowledge', exact: true }));
      await expect.poll(() => state.acknowledged).toEqual([BRUTE_FORCE_ID]);
      await expect(alertCard()).toContainText(`Acknowledged by ${OWNER.username}`);
      await page.waitForTimeout(800);
      await tap(page, alertCard().getByRole('button', { name: 'Resolve', exact: true }));
      const dialog = page.getByRole('dialog', { name: 'Resolve security alert' });
      await dialog.waitFor();
      const note = dialog.getByLabel('What did you find?');
      await tap(page, note);
      await note.pressSequentially(RESOLUTION_NOTE, { delay: 35 });
      await tap(page, dialog.getByRole('button', { name: 'Resolve alert', exact: true }));
      await expect.poll(() => state.resolutions).toEqual([{ id: BRUTE_FORCE_ID, body: { note: RESOLUTION_NOTE } }]);
      await expect(dialog).toHaveCount(0);
      await expect(main.getByText('Nothing waiting')).toBeVisible();
    });

    await shot('weekly', async () => {
      await tap(page, navButton('Organization'));
      await page.waitForURL('**/settings**');
      await main.getByRole('heading', { name: 'Organization Settings', level: 1 }).waitFor();
      await tap(page, settingsSection('Authentication'));
      await tap(page, authPage('Security Report'));
      const reportSwitch = main.getByRole('switch', { name: 'Email a weekly security report' });
      await expect(reportSwitch).toHaveAttribute('aria-checked', 'true');
      await expect(main.getByText('Sent to 1 person holding the IT Manager position.')).toBeVisible();
      await expect(main.getByLabel('Day')).toHaveValue('0');
      const time = main.getByLabel(`Time (${ZONE})`);
      await expect(time).toHaveValue('7');
      await page.waitForTimeout(1500);
      await choose(page, time, '6');
      await tap(page, main.getByRole('button', { name: 'Save', exact: true }));
      await expect.poll(() => state.weeklySaves).toEqual([{ enabled: true, weekday: 0, hour: 6 }]);
      await expect(main.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    });

    // ── Audit log ──

    await shot('audit', async () => {
      await tap(page, navButton('Audit Log'));
      await page.waitForURL('**/admin/audit-log');
      await main.getByRole('heading', { name: 'Audit Log', level: 1 }).waitFor();
      await settle(page);
      await expect(main.getByRole('button', { name: 'security_weekly_report_updated', exact: true })).toBeVisible();
      await page.waitForTimeout(1000);
    });

    await shot('audit-filter', async () => {
      await choose(page, main.getByLabel('Filter by category'), 'security');
      await expect(main.getByRole('button', { name: 'role_updated', exact: true })).toHaveCount(0);
      const approved = main.getByRole('button', { name: 'ip_exception_approved', exact: true });
      await tap(page, approved);
      await expect(approved).toHaveAttribute('aria-expanded', 'true');
      await expect(
        main.getByRole('region', { name: 'Audit log entries' }).locator('pre').filter({ hasText: HOTEL_ADDRESS })
      ).toBeVisible();
    });

    await shot('audit-export', async () => {
      const exportButton = main.getByRole('button', { name: 'Export', exact: true });
      await centre(page, exportButton);
      const box = await exportButton.boundingBox();
      if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
      await page.waitForTimeout(1500);
    });

    await shot('outro', async () => {
      await centre(page, main.getByRole('heading', { name: 'Audit Log', level: 1 }));
      await settle(page);
      // One re-verification covered every write: only the approval was refused.
      expect(state.refused).toHaveLength(1);
    });
  });

  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
