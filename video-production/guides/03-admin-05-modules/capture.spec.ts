import { expect, test, type Page, type Request, type Route } from '@playwright/test';

import { TEST_USER, mockApi } from '../../../frontend/src/e2e/helpers';
import { NOTHING_WAITING } from '../../lib/dashboardWork';
import { mockPastMeetings } from '../../lib/pastMeetings';
import { SCALE, ZONE, centre, choose, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { menuEntry } from '../../lib/sideMenu';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * IT Manager Guide, Chapter 6 — "Module Configuration", on a landscape tablet.
 *
 * Oakville Fire Department as 03-admin-04-security left it. Dana Whitfield,
 * the System Owner, holds IT Manager (`*`).
 *
 * Followed as the app runs it, not as the script first wrote it:
 * - The switch is Organization Settings → Modules (SettingsPage.tsx; PATCH
 *   /organization/modules). Switching a module off hides its menu entries
 *   (useEnabledModules), puts a "not enabled" page on its routes
 *   (ModuleGate in ProtectedRoute.tsx), and refuses every signed-in request
 *   to its routers with a 403 (require_module in api/dependencies.py,
 *   module_gate in api/v1/api.py). update_module_settings only writes the
 *   flags, so nothing is deleted. Forms is gated in the UI only, on purpose;
 *   Communications, Incidents and HR & Payroll gate nothing at all.
 * - Event settings has eight sections, not six. The attendance-request
 *   fallback with no position chosen goes to the Secretary, or to every event
 *   manager when there is none (AttendanceSection.tsx).
 * - Training has no expiry-warning thresholds to choose and no certification
 *   categories: the alert tiers are fixed at 90, 60, 30 and 7 days and on
 *   expiry (ALERT_TIERS in services/cert_alert_service.py), behind one switch
 *   on the Expiring Certs page that is off until turned on.
 * - Scheduling Notifications has no "not in effect yet" notice any more: the
 *   inert switches were removed (SchedulingNotificationsPanel.tsx), and every
 *   remaining one is read by its sender. There are no swap rules.
 * - Election settings has six sections; Defaults is where the create form
 *   starts, and each election can still change its own.
 *
 * The certificate-alert switch and the shift-reminder lead time are asserted
 * by body. Nothing toggles a module. Any write this capture does not expect,
 * and any read none of its routes answers, fails the run at the end. Every
 * name is invented and every email is at example.com.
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

const HOUR = 3_600_000;
const ahead = (ms: number) => new Date(Date.now() + ms).toISOString();

// ── Modules, as setup and Chapter 1 left them ──

/** ModuleSettings: seven standard modules and Elections on. */
const MODULE_SETTINGS = {
  training: true,
  inventory: true,
  scheduling: true,
  apparatus: true,
  minutes: true,
  reports: true,
  notifications: false,
  forms: true,
  integrations: false,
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
const ENABLED_MODULES = [
  ...ESSENTIAL_MODULES,
  ...Object.entries(MODULE_SETTINGS)
    .filter(([, on]) => on)
    .map(([key]) => key),
];

// ── People ──

const MEMBERS = [
  ['owner-1', 'Dana', 'Whitfield', 'dwhitfield', 'lieutenant'],
  ['member-3', 'Jordan', 'Reyes', 'jordan_reyes', 'firefighter'],
  ['member-4', 'Casey', 'Morgan', 'casey_morgan', 'captain'],
].map(([id = '', first = '', last = '', username = '', rank = '']) => ({
  ...TEST_USER,
  id,
  organization_id: ORG_ID,
  username,
  email: `${first}.${last}@example.com`.toLowerCase(),
  first_name: first,
  last_name: last,
  full_name: `${first} ${last}`,
  display_name: `${first} ${last}`,
  status: 'active',
  membership_type: 'active',
  rank,
}));

// ── Event settings ──

const POSITIONS = [
  { id: 'pos-secretary', name: 'Secretary', slug: 'secretary' },
  { id: 'pos-training-officer', name: 'Training Officer', slug: 'training_officer' },
  { id: 'pos-captain', name: 'Captain', slug: 'captain' },
];

/** EventModuleSettings, as GET /events/settings returns it. */
const EVENT_SETTINGS = {
  enabled_event_types: [
    'business_meeting',
    'public_education',
    'training',
    'social',
    'fundraiser',
    'ceremony',
    'other',
    'recruitment',
  ],
  visible_event_types: ['business_meeting', 'public_education', 'training', 'other'],
  event_type_labels: {},
  custom_event_categories: [],
  visible_custom_categories: [],
  outreach_event_types: [
    { value: 'fire_safety_demo', label: 'Fire Safety Demo' },
    { value: 'station_tour', label: 'Station Tour' },
    { value: 'other', label: 'Other' },
  ],
  outreach_roles: [
    { value: 'tour_guide', label: 'Tour Guide' },
    { value: 'educator', label: 'Educator' },
  ],
  request_pipeline: {
    min_lead_time_days: 21,
    default_assignee_id: null,
    public_progress_visible: false,
    accept_public_requests: false,
    public_daily_limit: 50,
    tasks: [
      { id: 'review_request', label: 'Review Request', description: 'Review the incoming request details' },
      { id: 'confirm_date', label: 'Confirm Date', description: 'Confirm the event date with the requester' },
    ],
    email_triggers: {
      on_submitted: { enabled: true, notify_assignee: true, notify_requester: true },
      on_assigned: { enabled: true, notify_assignee: true, notify_requester: false },
      on_scheduled: { enabled: true, notify_requester: true },
      days_before_event: { enabled: true, notify_requester: true, days: [7, 1] },
      volunteer_call: { enabled: true },
    },
  },
  defaults: {
    event_type: 'other',
    check_in_window_type: 'flexible',
    check_in_minutes_before: 60,
    check_in_minutes_after: 15,
    require_checkout: false,
    requires_rsvp: false,
    allowed_rsvp_statuses: ['going', 'not_going'],
    allow_guests: false,
    attendee_visibility: 'managers',
    is_mandatory: false,
    send_reminders: true,
    reminder_target: 'going',
    reminder_schedule: [24],
    default_reminder_time: '09:00',
    default_duration_minutes: 120,
  },
  qr_code: { show_event_description: true, show_location_details: true, custom_instructions: '' },
  cancellation: { require_reason: false, notify_attendees: true },
  attendance_request_fallback_positions: { training: 'pos-training-officer' },
  mandatory_rsvp_window_days: 60,
};

const hubSummary = (moduleKey: string, metrics: [string, string, string, string][]) => ({
  moduleKey,
  generatedAt: new Date().toISOString(),
  timezone: ZONE,
  metrics: [
    ...metrics.map(([key, label, value, context]) => ({ key, label, value, context, fixed: false })),
    { key: 'needs_attention', label: 'Needs attention', value: '0', context: 'nothing waiting', fixed: true },
  ],
  attention: [],
});

const EVENTS_SUMMARY = hubSummary('events', [
  ['upcoming_events', 'Upcoming', '3', 'in the next 30 days'],
  ['rsvps_this_week', 'RSVPs this week', '6', '6 going'],
  ['check_ins_logged', 'Check-ins logged', '18', 'logged in the last 30 days'],
]);

// ── Election settings, as the secretary's chapter left them ──

const ATTEND_3_OF_6 = { mode: 'count', min_meetings: 3, of_last_meetings: 6, meeting_types: null };

const ELECTION_RULES = {
  version: 2,
  attendance: { mode: 'none' },
  types: {
    regular: { may_vote: true, wait: null, attendance: [ATTEND_3_OF_6] },
    life: { may_vote: true, wait: null, attendance: [] },
    probationary: { may_vote: true, wait: { months: 12, counted_from: 'joined' }, attendance: [ATTEND_3_OF_6] },
    retired: { may_vote: true, wait: null, attendance: [] },
    honorary: { may_vote: false, wait: null, attendance: [] },
    junior: { may_vote: false, wait: null, attendance: [] },
    prospective: { may_vote: false, wait: null, attendance: [] },
    administrative: { may_vote: true, wait: null, attendance: [] },
    social: { may_vote: false, wait: null, attendance: [] },
  },
};

const VOTER_ROWS = [
  ['regular', 'Regular', 'status'],
  ['life', 'Life', 'status'],
  ['probationary', 'Probationary', 'status'],
  ['retired', 'Retired', 'status'],
  ['honorary', 'Honorary', 'status'],
  ['junior', 'Junior', 'status'],
  ['prospective', 'Prospective', 'status'],
  ['administrative', 'Administrative', 'class'],
  ['social', 'Social', 'class'],
].map(([key, label, decidedBy]) => ({ key, label, decided_by: decidedBy, counts_as: null }));

const ELECTION_SETTINGS = {
  default_voting_method: 'simple_majority',
  default_victory_condition: 'most_votes',
  default_victory_percentage: null,
  default_anonymous_voting: true,
  default_allow_write_ins: false,
  default_quorum_type: 'none',
  default_quorum_value: null,
  proxy_voting_enabled: false,
  max_proxies_per_person: 1,
  nominations_enabled: true,
  paper_ballots_enabled: true,
  reminders_enabled: true,
  auto_open_enabled: true,
  paper_ballot_attestations_required: 2,
  eligibility: {
    rules: ELECTION_RULES,
    default_require_attendance: false,
    default_voter_types: ['all'],
    position_voter_types: {},
  },
  annual_eligibility: null,
  bylaws_eligibility: null,
  special_eligibility: null,
  voter_rows: VOTER_ROWS,
  tier_voting_rules: [],
  security: { vote_signing_key_configured: true, anonymity_salt_auto_destroy: true, vote_chain_hashing: true },
};

// ── Training ──

const TRAINING_SUMMARY = hubSummary('training', [
  ['compliance_rate', 'Compliance', '83%', '5 of 6 members current'],
  ['hours_this_quarter', 'Hours this quarter', '41 hrs', 'this quarter to date'],
  ['active_programs', 'Active programs', '1', '2 members enrolled'],
]);

// ── Scheduling ──

const SCHEDULING_SUMMARY = hubSummary('scheduling', [
  ['shifts_to_close', 'To close out', '0', 'nothing waiting'],
  ['short_staffed', 'Short-staffed', '0', 'next 7 days'],
  ['hours_this_month', 'Hours this month', '0', 'worked'],
]);

// ── State ──

interface CertAlerts {
  enabled: boolean;
  cc_chief_on_escalation: boolean;
  include_personal_email_on_final: boolean;
}

interface State {
  certAlerts: CertAlerts;
  certAlertSaves: Record<string, unknown>[];
  orgSettingsPatches: Record<string, unknown>[];
  orgSettings: Record<string, unknown>;
  logo: string;
  unexpected: string[];
  unmocked: Set<string>;
}

// ── Organization settings, as setup saved them ──

const ORGANIZATION_SETTINGS: Record<string, unknown> = {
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

const state: State = {
  certAlerts: { enabled: false, cc_chief_on_escalation: false, include_personal_email_on_final: false },
  certAlertSaves: [],
  orgSettingsPatches: [],
  orgSettings: { ...ORGANIZATION_SETTINGS },
  logo: '',
  unexpected: [],
  unmocked: new Set(),
};

/** A write this capture does not make: recorded, refused, and failed at the end. */
const refuse = (route: Route, request: Request, path: string) => {
  state.unexpected.push(`${request.method()} ${path}`);
  return json(route, { detail: 'Not in this guide' }, 404);
};

async function eventsRoute(route: Route, request: Request) {
  const path = new URL(request.url()).pathname.replace(/^\/api\/v1\/events\/?/, '');
  if (request.method() !== 'GET') return refuse(route, request, `/events/${path}`);
  if (path === 'settings') return json(route, EVENT_SETTINGS);
  if (path === 'settings/position-options') return json(route, POSITIONS);
  if (path === 'templates') return json(route, []);
  if (path === 'visible-event-types') {
    return json(route, {
      visible_event_types: EVENT_SETTINGS.visible_event_types,
      custom_event_categories: [],
      visible_custom_categories: [],
      membership_types: [],
      mandatory_rsvp_window_days: 14,
    });
  }
  if (path === '') return json(route, []);
  state.unmocked.add(`GET /events/${path}`);
  return route.fallback();
}

async function electionsRoute(route: Route, request: Request) {
  const path = new URL(request.url()).pathname.replace(/^\/api\/v1\/elections\/?/, '');
  if (request.method() !== 'GET') return refuse(route, request, `/elections/${path}`);
  if (path === 'settings') return json(route, ELECTION_SETTINGS);
  if (path === '') return json(route, []);
  state.unmocked.add(`GET /elections/${path}`);
  return route.fallback();
}

async function trainingRoute(route: Route, request: Request) {
  const method = request.method();
  const path = new URL(request.url()).pathname.replace(/^\/api\/v1\/training\/?/, '');
  if (path === 'certifications/alert-settings') {
    if (method === 'PUT') {
      const body = request.postDataJSON() as Record<string, unknown>;
      state.certAlertSaves.push(body);
      state.certAlerts = {
        enabled: body.enabled === true,
        cc_chief_on_escalation: body.cc_chief_on_escalation === true,
        include_personal_email_on_final: body.include_personal_email_on_final === true,
      };
      return json(route, state.certAlerts);
    }
    if (method === 'GET') return json(route, state.certAlerts);
  }
  if (method !== 'GET') return refuse(route, request, `/training/${path}`);
  if (path === 'expiring-certifications') return json(route, []);
  if (path === 'waivers/requests/attention') return json(route, { decides: true, pending: 0 });
  if (path === 'waivers/requests') return json(route, { items: [], total: 0, skip: 0, limit: 1 });
  if (path === 'programs/enrollments/me') return json(route, []);
  if (path === 'module-config/my-training') return json(route, MY_TRAINING);
  if (path === 'dashboard-summary') return json(route, TRAINING_DASHBOARD);
  if (path === 'module-config/config') {
    return json(route, { organization_id: ORG_ID, practical_skills_method: 'skills_testing' });
  }
  state.unmocked.add(`GET /training/${path}`);
  return route.fallback();
}

async function organizationSettingsRoute(route: Route, request: Request) {
  if (request.method() === 'PATCH') {
    const body = request.postDataJSON() as Record<string, unknown>;
    state.orgSettingsPatches.push(body);
    state.orgSettings = { ...state.orgSettings, ...body };
    return json(route, state.orgSettings);
  }
  if (request.method() !== 'GET') return refuse(route, request, '/organization/settings');
  return json(route, state.orgSettings);
}

/** The dashboard's training widgets: a department that has entered nothing yet. */
const TRAINING_DASHBOARD = {
  widget_metadata: {},
  stats: {
    total_members: MEMBERS.length,
    tracked_members: MEMBERS.length,
    active_requirements: 0,
    active_courses: 0,
    training_sessions: 0,
    active_programs: 0,
    graded_members: 0,
    not_applicable_members: MEMBERS.length,
    compliant_members: 0,
    compliance_percentage: null,
    expiring_count: 0,
    completions_last_30_days: 0,
    total_hours_this_year: 0,
    average_hours_per_member: 0,
  },
  expirations: [],
  recent_completions: [],
  requirements: [],
  members_needing_intervention: [],
  upcoming_session_capacity: [],
  pending_validation: { count: 0 },
  requirements_at_risk: [],
};

const MY_TRAINING = {
  visibility: {
    show_training_history: true,
    show_training_hours: true,
    show_certification_status: true,
    show_pipeline_progress: true,
    show_requirement_details: true,
    show_shift_reports: false,
    show_shift_stats: false,
    show_officer_narrative: false,
    show_performance_rating: false,
    show_areas_of_strength: false,
    show_areas_for_improvement: false,
    show_skills_observed: false,
    show_submission_history: true,
    allow_member_report_export: false,
    report_review_required: false,
    report_review_role: '',
    rating_label: '',
    rating_scale_type: '',
  },
  hours_summary: {
    total_records: 0,
    total_hours: 0,
    completed_courses: 0,
    year_to_date_courses: 0,
    year_to_date_hours: 0,
    year: new Date().getUTCFullYear(),
    hours_this_month: 0,
  },
  requirements_summary: { total_requirements: 0, met_requirements: 0, avg_compliance: 0 },
  requirements_detail: [],
  optional_requirements_detail: [],
  leaves_of_absence: [],
  leave_month_rule: '',
  training_records: [],
  certifications: [],
  skill_test_expirations: [],
  enrollments: [],
  shift_stats: null,
  shift_reports: [],
  submissions: [],
};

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

/** As 02-setup-01-organization entered it. */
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

async function mockModules(page: Page) {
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
  // Nothing imported is waiting to be confirmed, so no notice on Elections.
  await mockPastMeetings(page, { pending: [], members: [], confirmed: [] });
  await page.route(
    (url) => url.pathname === '/api/v1/events' || url.pathname.startsWith('/api/v1/events/'),
    (route) => eventsRoute(route, route.request())
  );
  await page.route(
    (url) => url.pathname === '/api/v1/elections' || url.pathname.startsWith('/api/v1/elections/'),
    (route) => electionsRoute(route, route.request())
  );
  await page.route('**/api/v1/training/**', (route) => trainingRoute(route, route.request()));
  await page.route('**/api/v1/apparatus/maintenance-types**', (route) => json(route, []));
  await page.route(
    (url) => url.pathname === '/api/v1/organization/settings',
    (route) => organizationSettingsRoute(route, route.request())
  );
  await page.route('**/api/v1/organization/modules', (route) => {
    if (route.request().method() !== 'GET') return refuse(route, route.request(), '/organization/modules');
    return json(route, { enabled_modules: ENABLED_MODULES, module_settings: MODULE_SETTINGS, configured: true });
  });
  await page.route('**/api/v1/organization/profile', (route) => {
    if (route.request().method() !== 'GET') return refuse(route, route.request(), '/organization/profile');
    return json(route, PROFILE);
  });
  await page.route('**/api/v1/admin-hub/events/summary**', (route) => json(route, EVENTS_SUMMARY));
  await page.route('**/api/v1/admin-hub/training/summary**', (route) => json(route, TRAINING_SUMMARY));
  await page.route('**/api/v1/admin-hub/scheduling/summary**', (route) => json(route, SCHEDULING_SUMMARY));
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    (route) => json(route, MEMBERS)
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
  await page.route('**/api/v1/auth/me', (route) => json(route, OWNER_ME));
  await page.route('**/api/v1/auth/branding', (route) =>
    json(route, { name: DEPARTMENT, logo: state.logo, navigation_layout: 'left' })
  );
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));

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
  // The shell's own reads: no notices, the shipped session limits, and
  // scheduling as setup left it.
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
  await page.route('**/api/v1/scheduling/settings**', (route) => {
    if (route.request().method() !== 'GET') return refuse(route, route.request(), '/scheduling/settings');
    return json(route, {
      platoons_enabled: false,
      require_end_of_shift_checks: false,
      call_tracking: { mode: 'detailed', call_types: [] },
      signup_closes_minutes_before: 0,
      late_signup_grace_minutes: 60,
      open_ended_shift_cushion_hours: 12,
    });
  });
  // Stored, so the settings panel has no browser copy to push up on load.
  await page.route('**/api/v1/scheduling/shift-settings', (route) => {
    if (route.request().method() !== 'GET') return refuse(route, route.request(), '/scheduling/shift-settings');
    return json(route, { settings: {}, stored: true });
  });
  await page.route('**/api/v1/scheduling/summary**', (route) =>
    json(route, {
      shifts_scheduled: 0,
      shifts_scheduled_this_week: 0,
      shifts_scheduled_this_month: 0,
      hours_worked_this_month: 0,
      active_templates: 0,
      active_patterns: 0,
    })
  );
  await page.route('**/api/v1/scheduling/templates**', (route) => json(route, []));
  await page.route('**/api/v1/scheduling/apparatus-options**', (route) =>
    json(route, { options: [], source: 'default' })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/scheduling/apparatus',
    (route) => json(route, [])
  );
  await page.route(
    (url) => url.pathname === '/api/v1/qualifications',
    (route) => json(route, { built_in: [], department: [] })
  );
  // The event and election settings' own lookups: nothing booked, no ranks
  // or roles beyond what setup made, and no request forms or templates yet.
  await page.route(
    (url) => url.pathname === '/api/v1/locations',
    (route) => json(route, [])
  );
  await page.route('**/api/v1/event-requests/outreach-roles', (route) =>
    json(route, { roles: [], staffable_event_types: [] })
  );
  await page.route('**/api/v1/event-requests/email-templates', (route) => json(route, []));
  await page.route('**/api/v1/event-requests/forms**', (route) =>
    json(route, { forms: [], total: 0, skip: 0, limit: 50 })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/meetings',
    (route) => json(route, { meetings: [], total: 0, skip: 0, limit: 100 })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/operational-ranks',
    (route) => json(route, [])
  );
  await page.route(
    (url) => url.pathname === '/api/v1/roles',
    (route) => json(route, [])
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

test('capture 03-admin-05-modules', async ({ page }) => {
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
  await mockModules(page);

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
  const eventSection = (name: string) =>
    main.getByRole('navigation', { name: 'Event settings sections' }).getByRole('button', { name, exact: true });
  const modulesPage = (name: string) =>
    main.getByRole('navigation', { name: 'Modules pages' }).getByRole('button', { name, exact: true });
  /** Open an address no menu reaches, inside the running app. */
  const openAddress = async (path: string) => {
    await page.evaluate((to) => {
      window.history.pushState({}, '', to);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }, path);
  };

  await recordShots(page, '03-admin-05-modules', async (shot) => {
    // ── Turning a module off ──

    await shot('intro', async () => {
      await page.waitForTimeout(1500);
    });

    await shot('modules', async () => {
      await centre(page, nav.getByText('Administration', { exact: true }));
      await page.waitForTimeout(600);
      await openGroup('Organization Settings');
      await tap(page, navButton('Organization'));
      await page.waitForURL('**/settings**');
      await main.getByRole('heading', { name: 'Organization Settings', level: 1 }).waitFor();
      await settle(page);
      await tap(page, settingsSection('Modules'));
      await expect(main.getByText('7 / 12 enabled')).toBeVisible();
      await expect(main.getByRole('button', { name: 'Disable Training & Certification', exact: true })).toBeVisible();
      await expect(main.getByRole('button', { name: 'Enable Facilities Management', exact: true })).toBeVisible();
      await settle(page);
    });

    await shot('off-page', async () => {
      await expect(menuEntry(nav, { name: 'Finance', exact: true })).toHaveCount(0);
      await openAddress('/finance');
      await main.getByRole('heading', { name: 'Finance is not enabled', level: 2 }).waitFor();
      await expect(main.getByRole('link', { name: 'Open module settings', exact: true })).toBeVisible();
      await settle(page);
    });

    await shot('off-server', async () => {
      await page.waitForTimeout(2500);
      await tap(page, main.getByRole('link', { name: 'Open module settings', exact: true }));
      await main.getByRole('heading', { name: 'Organization Settings', level: 1 }).waitFor();
      await expect(main.getByText('7 / 12 enabled')).toBeVisible();
      await settle(page);
    });

    await shot('forms', async () => {
      const forms = main.getByRole('button', { name: 'Disable Custom Forms', exact: true });
      await centre(page, forms);
      const box = await forms.boundingBox();
      if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
    });

    await shot('inert', async () => {
      await page.mouse.move(SCREEN.width - 8, SCREEN.height - 8);
      await tap(page, modulesPage('Additional Modules'));
      await expect(main.getByText('1 / 12 enabled')).toBeVisible();
      await expect(main.getByRole('button', { name: 'Disable Elections & Voting', exact: true })).toBeVisible();
      // Each of the three says so on its own row; no working module does.
      await expect(main.getByText('Not in effect yet', { exact: true })).toHaveCount(3);
      await centre(page, main.getByRole('button', { name: 'Enable HR & Payroll', exact: true }));
    });

    // ── Event settings ──

    await shot('events-open', async () => {
      await tap(page, navButton('Events Administration'));
      await page.waitForURL('**/events/admin**');
      await main.getByRole('heading', { name: 'Events Administration', level: 1 }).waitFor();
      await settle(page);
      await tap(page, main.getByRole('button', { name: 'Event settings', exact: true }));
      await main.getByRole('heading', { name: 'Event Type Visibility', level: 2 }).waitFor();
      await settle(page);
    });

    await shot('events-attendance', async () => {
      await tap(page, eventSection('Attendance'));
      await main.getByRole('heading', { name: 'Attendance requests', level: 3 }).waitFor();
      await expect(main.getByRole('radio', { name: /^Only event managers/ })).toBeChecked();
      await expect(main.getByLabel('Training', { exact: true })).toHaveValue('pos-training-officer');
      await centre(page, main.getByRole('heading', { name: 'Attendance requests', level: 3 }));
    });

    await shot('events-requests', async () => {
      await tap(page, eventSection('Public Requests'));
      await main.getByRole('heading', { name: 'Public Event Requests', level: 2 }).waitFor();
      await expect(main.getByRole('switch', { name: 'Accept public event requests' })).toHaveAttribute(
        'aria-checked',
        'false'
      );
      await expect(main.getByLabel('Minimum Lead Time')).toHaveValue('21');
      await settle(page);
    });

    // ── Training settings ──

    const trainingAreas = main.getByRole('tablist', { name: 'Training admin areas' });

    await shot('training-open', async () => {
      await tap(page, navButton('Training Administration'));
      await page.waitForURL('**/training/admin**');
      await main.getByRole('heading', { name: 'Training Administration', level: 1 }).waitFor();
      await settle(page);
      await tap(page, main.getByRole('tab', { name: 'Expiring Certs', exact: true }));
      await main.getByRole('heading', { name: 'Expiry alert emails', level: 3 }).waitFor();
      await settle(page);
    });

    await shot('cert-alerts', async () => {
      const alerts = main.getByRole('checkbox', { name: /^Email members when a certification is close to expiring/ });
      await centre(page, alerts);
      await expect(alerts).not.toBeChecked();
      await page.waitForTimeout(2500);
      await tap(page, alerts);
      await expect(alerts).toBeChecked();
      await tap(page, main.getByRole('button', { name: 'Save', exact: true }));
      await expect
        .poll(() => state.certAlertSaves)
        .toEqual([{ enabled: true, cc_chief_on_escalation: false, include_personal_email_on_final: false }]);
      await expect(main.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    });

    await shot('training-data', async () => {
      await tap(page, trainingAreas.getByRole('tab', { name: 'Settings & Data', exact: true }));
      const pages = main.getByRole('tablist', { name: 'Settings & Data pages' });
      await expect(pages.getByRole('tab', { name: 'Practical Skills', exact: true })).toBeVisible();
      await expect(pages.getByRole('tab', { name: 'Compliance', exact: true })).toBeVisible();
      await settle(page);
      await centre(page, pages);
    });

    // ── Scheduling settings ──

    const schedulingAreas = main.getByRole('tablist', { name: 'Scheduling admin areas' });
    const settingsPages = main.getByRole('navigation', { name: 'Settings pages' });

    await shot('sched-open', async () => {
      await tap(page, navButton('Scheduling Administration'));
      await page.waitForURL('**/scheduling/admin**');
      await main.getByRole('heading', { name: 'Scheduling Administration', level: 1 }).waitFor();
      await settle(page);
      await tap(page, schedulingAreas.getByRole('tab', { name: 'Settings', exact: true }));
      await expect(page).toHaveURL(/\/scheduling\/admin\/settings\/general$/);
      await expect(settingsPages.getByRole('link', { name: 'Outside Apparatus', exact: true })).toBeVisible();
      await expect(settingsPages.getByRole('link', { name: 'Eligibility Rules', exact: true })).toHaveCount(0);
      await settle(page);
      await centre(page, settingsPages);
    });

    const reminderLead = main.getByLabel('How long before the shift starts:');

    await shot('sched-notifications', async () => {
      await tap(page, settingsPages.getByRole('link', { name: 'Notifications', exact: true }));
      await expect(page).toHaveURL(/\/scheduling\/admin\/settings\/notifications$/);
      await main.getByRole('heading', { name: 'Scheduling Notifications', level: 3 }).waitFor();
      await settle(page);
      await expect(main.getByRole('heading', { name: 'Shift Decline / Drop Alerts', level: 4 })).toBeVisible();
      await expect(main.getByText(/not in effect/i)).toHaveCount(0);
      await page.waitForTimeout(2000);
      await centre(page, main.getByRole('heading', { name: 'Start-of-Shift Reminders', level: 4 }));
    });

    await shot('sched-reminder', async () => {
      await expect(reminderLead).toHaveValue('2');
      await choose(page, reminderLead, '3');
      await expect
        .poll(() => state.orgSettingsPatches)
        .toEqual([{ shift_reminders: { enabled: true, lookahead_hours: 3, send_email: true, cc_emails: [] } }]);
      await expect(reminderLead).toHaveValue('3');
    });

    // ── Election settings ──

    const electionSection = (name: string) =>
      main.getByRole('navigation', { name: 'Election settings sections' }).getByRole('button', { name, exact: true });

    await shot('elections-open', async () => {
      await openGroup('Governance');
      await tap(page, navButton('Elections'));
      await page.waitForURL('**/elections');
      await settle(page);
      await tap(page, main.getByRole('link', { name: 'Settings', exact: true }));
      await page.waitForURL('**/elections/settings');
      await main.getByRole('heading', { name: 'Election Settings', level: 1 }).waitFor();
      await settle(page);
    });

    await shot('elections-features', async () => {
      await tap(page, electionSection('Features'));
      for (const name of ['Nomination phase', 'Paper-ballot entry', 'Non-voter reminders', 'Scheduled opening']) {
        await expect(main.getByRole('switch', { name, exact: true })).toHaveAttribute('aria-checked', 'true');
      }
      await settle(page);
    });

    await shot('elections-defaults', async () => {
      await tap(page, electionSection('Defaults'));
      await expect(main.getByLabel('How is the winner determined?')).toBeVisible();
      await expect(main.getByLabel('Quorum', { exact: true })).toHaveValue('none');
      await settle(page);
    });

    await shot('elections-eligibility', async () => {
      await tap(page, electionSection('Voter Eligibility'));
      await expect(main.getByRole('group', { name: 'Which meetings these rules are for' })).toBeVisible();
      await settle(page);
      await centre(page, main.getByRole('group', { name: 'Which meetings these rules are for' }));
    });

    await shot('outro', async () => {
      await centre(page, main.getByRole('heading', { name: 'Election Settings', level: 1 }));
      await settle(page);
    });
  });

  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
