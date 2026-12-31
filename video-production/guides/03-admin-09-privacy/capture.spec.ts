import { expect, test, type Page, type Request, type Route } from '@playwright/test';

import { TEST_USER, mockApi } from '../../../frontend/src/e2e/helpers';
import { mockClearance } from '../../lib/clearance';
import { NOTHING_WAITING } from '../../lib/dashboardWork';
import { SCALE, ZONE, centre, dayKey, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { menuEntry } from '../../lib/sideMenu';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * IT Manager Guide, Chapter 10 — "Privacy, Retention & Member Data Rights",
 * on a landscape tablet.
 *
 * Oakville Fire Department as 03-admin-08-maintenance left it, its backups
 * since encrypted, so no installation notice remains. Dana Whitfield, the
 * System Owner, holds IT Manager (`*`) and has an authenticator.
 *
 * Followed as the app and the repository run it, not as the script wrote it:
 * - There is no retention screen. The schedule (services/retention_service.py,
 *   RECORD_CLASSES) is read and set only through GET/PUT
 *   /organization/retention-policy (docs/COMPLIANCE.md: "It is API-only").
 *   It has six classes, not three: message_history 90 days (floor 30),
 *   notification_logs forever (30), error_logs 180 (30), form_submissions
 *   forever (90), guest_check_ins forever (90) and practice_skill_tests 365
 *   (30). set_policy refuses a value under the floor; _effective_days raises
 *   one again when the daily retention_enforcement task runs. What is filmed
 *   is the Audit Log, where both appear: retention_policy_updated
 *   (endpoints/organizations.py) and retention_enforcement (the task).
 * - The member's controls are under My Account, Privacy (UserSettingsPage),
 *   not Security. Photo use and the public roster listing are Yes / No
 *   choices; only text messages is a checkbox. A choice is saved at once
 *   (PUT /users/me/consents/{type}?granted=) and audited as consent_updated.
 *   Download my data is GET /users/me/data-export: self-scoped, three an hour
 *   (check_rate_limit), a JSON file with credentials, second factors and
 *   tokens left out (data_export_service._EXCLUDED_COLUMNS).
 * - Anonymize member shows on a dropped or archived member only
 *   (ANONYMIZABLE_STATUSES; retired is not), never on oneself, and the server
 *   applies the account ceiling and a step-up (require_stepup). The capture
 *   types the name and stops short of Anonymize, so the step-up prompt and the
 *   POST are narrated, not filmed. Earlier audit rows keep the identity they
 *   recorded (KNOWN_LIMITATIONS ORU2-35); a History record is untouched
 *   (KNOWN_LIMITATIONS, History, Q-B option A).
 *
 * Every write is asserted, and any write this capture does not expect, and
 * any read none of its routes answers, fails the run at the end. Names are
 * invented; emails are at example.com, addresses from RFC 5737, phone numbers
 * in the 555-01xx range.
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

/** The departed member: archived after clearance, holding no positions beyond the baseline. */
const JESSE = {
  id: 'member-jesse',
  first: 'Jesse',
  last: 'Marlowe',
  name: 'Jesse Marlowe',
  username: 'jmarlowe',
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const ahead = (ms: number) => new Date(Date.now() + ms).toISOString();
const day = (offset: number) => dayKey(zoneDay(offset));
const at = (offset: number, hour: number, minute = 0) => zoned(zoneDay(offset), hour, minute).toISOString();

// ── Modules, as 03-admin-08-maintenance left them ──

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

// ── Audit log: what retention leaves behind ──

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

/** Three years, the period the policy change on screen sets. */
const FORM_SUBMISSION_DAYS = 1095;

const AUDIT: AuditEntry[] = (() => {
  const rows: AuditEntry[] = [];
  let id = 5480;
  const add = (entry: Omit<AuditEntry, 'id'>) => rows.push({ id: id--, ...entry });
  const dana = { user_id: OWNER.id, username: OWNER.username, ip_address: STATION_ADDRESS };
  /** The nightly sweep, run by the scheduler with no actor. */
  const sweep = (daysAgo: number, deleted: Record<string, number>) =>
    add({
      timestamp: at(-daysAgo, 3, 30),
      event_type: 'retention_enforcement',
      event_category: 'security',
      severity: 'info',
      user_id: null,
      username: null,
      ip_address: null,
      event_data: { deleted },
    });
  add({
    timestamp: at(0, 8, 40),
    event_type: 'login',
    event_category: 'authentication',
    severity: 'info',
    ...dana,
    event_data: { method: 'password+totp' },
  });
  sweep(0, { message_history: 41 });
  sweep(1, { message_history: 37, error_logs: 112 });
  sweep(2, { message_history: 29, practice_skill_tests: 6 });
  add({
    timestamp: at(-9, 19, 12),
    event_type: 'retention_policy_updated',
    event_category: 'security',
    severity: 'info',
    ...dana,
    event_data: { record_class: 'form_submissions', days: FORM_SUBMISSION_DAYS },
  });
  add({
    timestamp: at(-12, 19, 40),
    event_type: 'member_status_changed',
    event_category: 'user_management',
    severity: 'info',
    ...dana,
    event_data: {
      target_user_id: JESSE.id,
      previous_status: 'dropped_voluntary',
      new_status: 'archived',
    },
  });
  return rows;
})();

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

const IT_MANAGER = {
  id: 'role-it_manager',
  name: 'IT Manager',
  slug: 'it_manager',
  permissions: ['*'],
  is_system: true,
  priority: 100,
  kind: 'system',
};

const OWNER_RECORD = {
  ...OWNER_ME,
  full_name: `${OWNER.first} ${OWNER.last}`,
  display_name: `${OWNER.first} ${OWNER.last}`,
  membership_number: 'OFD-0100',
  phone: '(217) 555-0140',
  mobile: '(217) 555-0141',
  personal_email: null,
  address_street: '400 Station Street',
  address_city: 'Oakville',
  address_state: 'IL',
  address_zip: '62999',
  status: 'active',
  emergency_contacts: [],
  roles: [IT_MANAGER],
};

// ── The archived member's record, as a members.manage holder receives it ──

const JESSE_SINCE = day(-2200);
const JESSE_LEFT = day(-400);
/** As summarize() reports it: today less the credited days, so a departed member's span reads true. */
const JESSE_CREDITED_DAYS = 1800;
const JESSE_CREDITED_START = day(-JESSE_CREDITED_DAYS);

const JESSE_RECORD = {
  id: JESSE.id,
  organization_id: ORG_ID,
  username: JESSE.username,
  email: 'jesse.marlowe@example.com',
  first_name: JESSE.first,
  middle_name: null,
  last_name: JESSE.last,
  preferred_name: null,
  full_name: JESSE.name,
  display_name: JESSE.name,
  membership_number: 'OFD-0071',
  phone: '(217) 555-0171',
  mobile: null,
  personal_email: null,
  photo_url: null,
  status: 'archived',
  is_active: false,
  mfa_enabled: false,
  rank: 'firefighter',
  member_class: 'operational',
  membership_type: 'active',
  member_status: 'regular',
  hire_date: JESSE_SINCE,
  // service_since() measures a separated member's credit to their last day,
  // so one unbroken stint reads its own start date.
  service_since: JESSE_SINCE,
  station: 'Station 1',
  platoon: null,
  date_of_birth: '1990-05-14',
  address_street: '27 Example Road',
  address_city: 'Oakville',
  address_state: 'IL',
  address_zip: '62999',
  address_country: 'USA',
  emergency_contacts: [
    { name: 'Robin Marlowe', relationship: 'Spouse', phone: '(217) 555-0172', email: null, is_primary: true },
  ],
  notification_preferences: { email_notifications: true, sms_notifications: false },
  profile_visibility: { email: true, personal_email: false, phone: true, mobile: false, address: false },
  roles: [],
  past_positions: [],
  permissions: [],
};

// ── State ──

interface State {
  consents: Record<string, boolean | null>;
  consentPuts: { consent_type: string; granted: string | null }[];
  exports: number;
  auditQueries: { search: string | null; category: string | null }[];
  logo: string;
  unexpected: string[];
  unmocked: Set<string>;
}

const state: State = {
  consents: { photo_use: null, public_roster_listing: null, sms_notifications: null },
  consentPuts: [],
  exports: 0,
  auditQueries: [],
  logo: '',
  unexpected: [],
  unmocked: new Set(),
};

/** A write this capture does not make: recorded, refused, and failed at the end. */
const refuse = (route: Route, request: Request, path: string) => {
  state.unexpected.push(`${request.method()} ${path}`);
  return json(route, { detail: 'Not in this guide' }, 404);
};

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
    // The endpoint matches the search against the actor's username and the event type.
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

/** Everything under /users/…: Dana's own reads, her privacy section, and Jesse's profile. */
function usersRoute(route: Route, request: Request) {
  const url = new URL(request.url());
  const path = url.pathname.replace(/^\/api\/v1\/users\/?/, '');
  const method = request.method();

  if (path.startsWith('me/consents/')) {
    if (method !== 'PUT') return refuse(route, request, `/users/${path}`);
    const type = path.slice('me/consents/'.length);
    const granted = url.searchParams.get('granted');
    state.consentPuts.push({ consent_type: type, granted });
    state.consents[type] = granted === 'true';
    return json(route, { consent_type: type, granted: granted === 'true' });
  }
  if (method !== 'GET') return refuse(route, request, `/users/${path}`);

  if (path === 'me/consents') {
    return json(
      route,
      Object.entries(state.consents).map(([consent_type, granted]) => ({
        consent_type,
        granted,
        updated_at: granted === null ? null : new Date().toISOString(),
      }))
    );
  }
  if (path === 'me/data-export') {
    state.exports += 1;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'Content-Disposition': 'attachment; filename="logbook-personal-data-export.json"' },
      body: JSON.stringify({
        export_format: 'the-logbook/personal-data-export/v1',
        generated_at: new Date().toISOString(),
        profile: { id: OWNER.id, first_name: OWNER.first, last_name: OWNER.last, email: OWNER.email },
      }),
    });
  }
  if (path === 'me/profile-visibility') {
    return json(route, { email: true, personal_email: false, phone: true, mobile: false, address: false });
  }
  if (path === 'contact-info-enabled') {
    return json(route, { enabled: true, show_email: true, show_phone: true, show_mobile: false });
  }
  if (path.startsWith('me/email-choices')) {
    return json(route, { email_notifications: true, choices: [], always_sent: [] });
  }
  if (path === 'me/crew') return json(route, { members: [] });
  if (path === 'membership-tiers/names') return json(route, { tiers: [] });
  if (path === 'leave-requests/summary') {
    return json(route, { requests_enabled: false, to_decide: 0, waiting_on_me: 0 });
  }
  if (path === 'property-return-reminders/overdue') return json(route, { overdue_count: 0, members: [] });
  if (path === `${OWNER.id}/with-roles`) return json(route, OWNER_RECORD);

  const [id = '', ...rest] = path.split('/');
  const sub = rest.join('/');
  if (id === JESSE.id) {
    if (sub === 'with-roles') return json(route, JESSE_RECORD);
    if (sub === 'leaves-of-absence') return json(route, []);
    if (sub === 'qualifications') return json(route, []);
    if (sub === 'supervisor') return json(route, { member_id: JESSE.id, current: null, history: [] });
    if (sub === 'status-change') {
      return json(route, {
        user_id: JESSE.id,
        status: 'archived',
        status_changed_at: at(-12, 19, 40),
        status_change_reason: 'Departure clearance complete; all property returned.',
        allowed_next_statuses: ['active'],
      });
    }
    if (sub === 'service-history') {
      return json(route, {
        user_id: JESSE.id,
        hire_date: JESSE_SINCE,
        periods: [
          {
            id: `sp-${JESSE.id}`,
            start_date: JESSE_SINCE,
            start_is_hire_date: true,
            end_date: JESSE_LEFT,
            separation_status: 'dropped_voluntary',
            counts_toward_service: true,
            notes: null,
            days: JESSE_CREDITED_DAYS,
          },
        ],
        credited_days: JESSE_CREDITED_DAYS,
        credited_years: 4,
        prior_days: 0,
        effective_service_start: JESSE_CREDITED_START,
        is_recorded: true,
        is_estimated: false,
        default_rejoin_credit: 'continue',
      });
    }
  }
  state.unmocked.add(`GET /users/${path}`);
  return route.fallback();
}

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

async function mockPrivacy(page: Page) {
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
    (url) => url.pathname === '/api/v1/audit-logs' || url.pathname.startsWith('/api/v1/audit-logs/'),
    (route) => auditRoute(route, route.request())
  );
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/users/'),
    (route) => usersRoute(route, route.request())
  );
  // Backups have been encrypted and the key confirmed since 03-admin-08.
  await page.route(
    (url) => url.pathname === '/api/v1/system-notices',
    (route) => {
      if (route.request().method() !== 'GET') return refuse(route, route.request(), '/system-notices');
      return json(route, []);
    }
  );
  await page.route('**/api/v1/organization/setup-checklist', (route) =>
    json(route, { items: [], completed_count: 0, total_count: 0, enabled_modules: enabledModules() })
  );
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

  // ── The dashboard's personal reads, answered as for an account with no
  // shifts, events, training, gear or hours of its own. ──
  await page.route('**/api/v1/dashboard/work', (route) => json(route, NOTHING_WAITING));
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
  await page.route('**/api/v1/inventory/users/*/inventory**', (route) =>
    json(route, { permanent_assignments: [], issued_items: [], active_checkouts: [] })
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

  // ── Jesse's profile: the history anonymizing keeps ──
  await page.route(
    (url) => url.pathname === '/api/v1/qualifications',
    (route) => json(route, { built_in: [], department: [] })
  );
  await page.route('**/api/v1/admin-hours/compliance/**', (route) => json(route, []));
  // The profile asks for the member's event attendance requirements (#5474);
  // this department sets none.
  await page.route('**/api/v1/compliance/event-requirements/members/**', (route) => json(route, []));
  await page.route(`**/api/v1/training/compliance-summary/${JESSE.id}**`, (route) =>
    json(route, {
      user_id: JESSE.id,
      requirements_met: 0,
      requirements_total: 0,
      certs_expiring_soon: 0,
      certs_expired: 0,
      compliance_status: 'green',
      compliance_label: 'Not applicable',
      hours_this_year: 0,
      active_certifications: 0,
    })
  );
  await page.route(`**/api/v1/training/module-config/members/${JESSE.id}/requirements**`, (route) =>
    json(route, {
      user_id: JESSE.id,
      as_of: day(0),
      standing: 'green',
      leave_month_rule: 'any_day',
      requirements_summary: { total_requirements: 0, met_requirements: 0, avg_compliance: 100 },
      requirements_detail: [],
      leaves_of_absence: [],
    })
  );
  await page.route('**/api/v1/training/records**', (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('user_id') !== JESSE.id || Number(url.searchParams.get('skip') ?? '0') > 0) {
      return json(route, []);
    }
    const record = (id: string, course: string, type: string, done: number, hours: number) => ({
      id,
      organization_id: ORG_ID,
      user_id: JESSE.id,
      course_name: course,
      training_type: type,
      completion_date: day(done),
      hours_completed: hours,
      status: 'completed',
      created_at: at(done, 18),
      updated_at: at(done, 18),
    });
    return json(route, [
      record('tr-jesse-1', 'Pump Operations Refresher', 'continuing_education', -430, 6),
      record('tr-jesse-2', 'Hose Line Advancement', 'skills_practice', -470, 2),
      record('tr-jesse-3', 'EMT Refresher', 'continuing_education', -520, 8),
    ]);
  });
  await page.route(`**/api/v1/scheduling/members/${JESSE.id}/hours-history**`, (route) => {
    const year = Number(day(0).slice(0, 4));
    const empty = { shifts: 0, hours: 0, calls: 0, pending_shifts: 0, pending_hours: 0 };
    const months = Array.from({ length: 12 }, (_, i) => ({ year, month: i + 1, ...empty }));
    const month = Number(day(0).slice(5, 7));
    return json(route, {
      year,
      earliest_year: year - 6,
      timezone: ZONE,
      months,
      totals: empty,
      all_time: { ...empty, shifts: 212, hours: 2544, calls: 640 },
      current_month: months[month - 1] ?? { year, month, ...empty },
      previous_month: { year: month > 1 ? year : year - 1, month: month > 1 ? month - 1 : 12, ...empty },
      years: [],
    });
  });
  await page.route(`**/api/v1/elections/members/${JESSE.id}/voting-eligibility**`, (route) =>
    json(route, {
      user_id: JESSE.id,
      member_type: 'regular',
      member_type_label: 'Regular',
      type_since: JESSE_SINCE,
      wait_starts: null,
      voting_wait_from: null,
      voting_wait_waived: false,
      voting_wait_override_reason: null,
      outcomes: [],
    })
  );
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

test('capture 03-admin-09-privacy', async ({ page }) => {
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
  await mockPrivacy(page);
  await mockClearance(page);

  // Off camera: draw the logo on the app origin and plant the session.
  // The member profile's event attendance requirements. None are set up in
  // this department, so the section stays empty rather than showing a failed read.
  await page.route('**/api/v1/compliance/event-requirements/members/**', (route) => json(route, []));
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
  const auditEvent = (type: string) => main.getByRole('button', { name: type, exact: true });
  const toasts = page.locator('[data-rht-toaster] [role="status"]');
  /** Nothing on screen carries the dev server's address. */
  const noDevOrigin = () => expect(page.locator('body')).not.toContainText(devOrigin);

  await recordShots(page, '03-admin-09-privacy', async (shot) => {
    // ── Records retention ──

    await shot('intro', async () => {
      await page.waitForTimeout(1500);
    });

    await shot('retention-classes', async () => {
      await centre(page, nav.getByText('Administration', { exact: true }));
      await page.waitForTimeout(600);
      await openGroup('Organization Settings');
      await tap(page, navButton('Audit Log'));
      await page.waitForURL('**/admin/audit-log');
      await main.getByRole('heading', { name: 'Audit Log', level: 1 }).waitFor();
      await expect(auditEvent('member_status_changed')).toBeVisible();
      await settle(page);
      const search = main.getByRole('searchbox', { name: 'Search audit log', exact: true });
      await tap(page, search);
      await search.pressSequentially('retention', { delay: 60 });
      await search.press('Enter');
      await expect.poll(() => state.auditQueries.at(-1)).toEqual({ search: 'retention', category: null });
      await expect(auditEvent('retention_enforcement')).toHaveCount(3);
      await expect(auditEvent('retention_policy_updated')).toHaveCount(1);
      await expect(auditEvent('login')).toHaveCount(0);
      await centre(page, main.getByRole('region', { name: 'Audit log entries' }));
    });

    const policyRow = auditEvent('retention_policy_updated');
    await shot('retention-api', async () => {
      await tap(page, policyRow);
      await expect(policyRow).toHaveAttribute('aria-expanded', 'true');
      const region = main.getByRole('region', { name: 'Audit log entries' });
      await expect(region).toContainText('"record_class": "form_submissions"');
      await expect(region).toContainText(`"days": ${FORM_SUBMISSION_DAYS}`);
    });

    await shot('retention-floors', async () => {
      await page.waitForTimeout(1000);
    });

    await shot('retention-nightly', async () => {
      await tap(page, policyRow);
      await expect(policyRow).toHaveAttribute('aria-expanded', 'false');
      const sweep = auditEvent('retention_enforcement').nth(1);
      await tap(page, sweep);
      await expect(sweep).toHaveAttribute('aria-expanded', 'true');
      await expect(main.getByRole('region', { name: 'Audit log entries' })).toContainText('"error_logs": 112');
    });

    await shot('retention-documents', async () => {
      await page.waitForTimeout(1000);
    });

    // ── Member data rights ──

    const choices = main.getByRole('heading', { name: 'Privacy Choices', level: 2 });
    const photoUse = main.getByRole('group', { name: /^Photo use/ });

    await shot('privacy-open', async () => {
      await tap(page, navButton('My Account'));
      await page.waitForURL('**/account**');
      await tap(page, accountSection('Privacy'));
      await choices.waitFor();
      await expect(photoUse).toContainText('(not answered)');
      await expect(main.getByRole('group', { name: /^Public roster listing/ })).toContainText('(not answered)');
      await settle(page);
      await centre(page, choices);
    });

    await shot('privacy-silence', async () => {
      const sms = main.getByRole('checkbox', { name: /^Text message notifications/ });
      await expect(sms).not.toBeChecked();
      const box = await sms.boundingBox();
      if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
      await page.waitForTimeout(800);
    });

    await shot('privacy-answer', async () => {
      await tap(page, photoUse.getByRole('radio', { name: 'Yes', exact: true }));
      await expect.poll(() => state.consentPuts).toEqual([{ consent_type: 'photo_use', granted: 'true' }]);
      await expect(page.getByText('Privacy choice saved')).toBeVisible();
      await expect(photoUse.getByRole('radio', { name: 'Yes', exact: true })).toBeChecked();
      await expect(photoUse).not.toContainText('(not answered)');
    });

    const download = main.getByRole('button', { name: 'Download my data', exact: true });
    await shot('privacy-download', async () => {
      await centre(page, main.getByRole('heading', { name: 'Your Data', level: 2 }));
      await page.mouse.move(SCREEN.width - 8, SCREEN.height - 8);
      await expect(toasts).toHaveCount(0, { timeout: 12_000 });
      const saved = page.waitForEvent('download');
      await tap(page, download);
      await expect.poll(() => state.exports).toBe(1);
      expect((await saved).suggestedFilename()).toBe('logbook-personal-data-export.json');
      await expect(page.getByText('Your data export has been downloaded')).toBeVisible();
    });

    await shot(
      'privacy-export-limits',
      async () => {
        await expect(download).toBeEnabled();
        await page.waitForTimeout(1000);
      },
      async () => {
        await page.goto(`/members/${JESSE.id}?tab=membership`);
        await main.getByRole('heading', { name: JESSE.name, level: 1 }).waitFor({ timeout: 15_000 });
        await main.getByRole('heading', { name: 'Account status', exact: true }).waitFor();
        await settle(page);
      }
    );

    // ── Anonymizing a departed member ──

    const anonymize = main.getByRole('button', { name: 'Anonymize member', exact: true });
    const dialog = page.getByRole('dialog', { name: 'Anonymize Member' });

    await shot('anon-profile', async () => {
      await expect(main.getByRole('button', { name: 'Reactivate member', exact: true }).first()).toBeVisible();
      await expect(anonymize).toBeVisible();
      await centre(page, anonymize);
      await page.waitForTimeout(800);
      const box = await anonymize.boundingBox();
      if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
    });

    await shot('anon-dialog', async () => {
      await tap(page, anonymize);
      await dialog.waitFor();
      await expect(dialog).toContainText('Name, email, phone numbers and address');
      await expect(dialog).toContainText('Their original application');
      await expect(dialog.getByRole('button', { name: 'Anonymize', exact: true })).toBeDisabled();
    });

    await shot('anon-kept', async () => {
      await expect(dialog).toContainText('Training, attendance and hours');
      await expect(dialog).toContainText('Equipment custody and dues history');
      await centre(page, dialog.getByText('Kept', { exact: true }));
    });

    await shot('anon-files', async () => {
      await centre(page, dialog.getByText('Certificates uploaded with their training reports', { exact: true }));
    });

    await shot('anon-documents', async () => {
      await centre(page, dialog.getByText('Their personal Member Files folder and its documents', { exact: true }));
      await expect(dialog).toContainText('Home address and reason for leaving on their separation letters');
    });

    await shot('anon-untouched', async () => {
      await centre(page, dialog.getByText('Audit log and election records, unchanged', { exact: true }));
    });

    await shot('anon-history', async () => {
      await page.waitForTimeout(1000);
    });

    await shot('anon-confirm', async () => {
      const confirm = dialog.getByRole('textbox', { name: `Type ${JESSE.name} to confirm` });
      await centre(page, confirm);
      await tap(page, confirm);
      await confirm.pressSequentially(JESSE.name, { delay: 70 });
      await expect(dialog.getByRole('button', { name: 'Anonymize', exact: true })).toBeEnabled();
    });

    await shot('anon-rules', async () => {
      await page.waitForTimeout(1500);
      await tap(page, dialog.getByRole('button', { name: 'Keep their details', exact: true }));
      await expect(dialog).toBeHidden();
      await expect(anonymize).toBeVisible();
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
