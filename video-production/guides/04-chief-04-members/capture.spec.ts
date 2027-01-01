import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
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
 * Fire Chief & Department Leadership, Chapter 4 — "Member Oversight", on a
 * landscape tablet.
 *
 * Signed in as Avery Brooks with exactly the seeded Chief position's grants
 * (the same 114 names as 04-chief-01-dashboard). The secretary's chapters
 * already film the roster, adding and editing a member, and recording a leave
 * of absence; the member's chapter films one's own profile. This one keeps to
 * what the chief's grants add:
 *
 * - A colleague's profile, read as leadership: training compliance and
 *   certifications (training.manage), shift and call history
 *   (scheduling.report), assigned gear (inventory.manage), emergency contacts
 *   (members.manage, which also makes GET /users/{id}/with-roles record the
 *   disclosure in the audit log), membership, service history, Reports To,
 *   qualifications and voting eligibility (elections.manage).
 * - A leave request decided: Leave Requests (1) in the menu, the request with
 *   its reason and tally, a note and Approve (asserted: the vote body), the
 *   decided request, then the department leave calendar and its export card.
 * - A departure: Preview property return (read-only), then Change status to
 *   Dropped (voluntary) with the effective date and a reason (asserted: the
 *   PATCH body), and the profile afterwards with the undo-drop notice. The
 *   mocked PATCH answers 200 at once, so the "Confirm it's you" step-up the
 *   real endpoint can ask for is not filmed.
 * - The organizational chart: the diagram, a shared position and non-member
 *   names, the outline, and the vacant Quartermaster linked to the
 *   Quartermaster role (asserted: the PUT body), then a search.
 *
 * The browser's clock is fixed at 10 AM on the render day. Users, leave and
 * status endpoints serialize snake_case; the org chart is camelCase. Every
 * name and place is invented, every email is at an RFC 2606 domain, and every
 * phone number is in the 555-01xx range set aside for fiction.
 */

const SCREEN = { width: 1180, height: 820 };
const ORG = 'org-1';
const ME = TEST_USER.id;
const TODAY = zoneDay(0);
const iso = (d: Date) => d.toISOString();
const at = (offset: number, hour: number, minute = 0) => iso(zoned(zoneDay(offset), hour, minute));
const day = (offset: number) => dayKey(zoneDay(offset));
const STAMP = at(-200, 10);
const MORNING = zoned(TODAY, 10, 0);
const THIS_MONTH = day(0).slice(0, 7);
const YEAR = Number(day(0).slice(0, 4));
const MONTH = Number(day(0).slice(5, 7));

/** The Chief position's grants (DEFAULT_POSITIONS["fire_chief"] in backend/app/core/permissions.py). */
const CHIEF_PERMISSIONS = [
  'users.view',
  'users.view_contact',
  'members.view',
  'positions.view',
  'organization.view',
  'settings.view',
  'legal.propose',
  'training.view',
  'training.view_all',
  'compliance.view',
  'scheduling.view',
  'inventory.check_view',
  'inventory.check_submit',
  'inventory.view',
  'storefront.view',
  'storefront.order',
  'meetings.view',
  'elections.view',
  'fundraising.view',
  'audit.view',
  'events.view',
  'apparatus_events.signup',
  'locations.view',
  'forms.view',
  'minutes.view',
  'documents.view',
  'apparatus.view',
  'analytics.view',
  'notifications.view',
  'reports.view',
  'prospective_members.view',
  'prospective_members.view_all',
  'users.create',
  'users.edit',
  'users.delete',
  'users.update_positions',
  'members.manage',
  'members.manage_id_cards',
  'members.check_in',
  'prospective_members.manage',
  'members.assign_positions',
  'members.create',
  'positions.create',
  'positions.edit',
  'positions.update',
  'positions.delete',
  'positions.manage_permissions',
  'organization.edit',
  'organization.update_settings',
  'settings.edit',
  'settings.manage',
  'legal.publish',
  'orgchart.manage',
  'security.manage',
  'settings.manage_contact_visibility',
  'training.manage',
  'training.configure',
  'training.view_analytics',
  'compliance.manage',
  'scheduling.manage',
  'scheduling.assign',
  'scheduling.swap',
  'scheduling.report',
  'inventory.check_manage',
  'inventory.manage',
  'inventory.view_medical',
  'inventory.manage_medical',
  'storefront.manage',
  'meetings.manage',
  'elections.manage',
  'fundraising.manage',
  'audit.export',
  'audit.manage',
  'events.create',
  'events.edit',
  'events.delete',
  'events.manage',
  'apparatus_events.manage',
  'crr.record',
  'crr.view_contact',
  'youth_firesetter.manage',
  'events.reopen_attendance',
  'locations.create',
  'locations.edit',
  'locations.delete',
  'locations.manage',
  'forms.manage',
  'minutes.manage',
  'documents.manage',
  'apparatus.create',
  'apparatus.edit',
  'apparatus.delete',
  'apparatus.maintenance',
  'apparatus.manage',
  'apparatus.approve_driver_exception',
  'facilities.create',
  'facilities.edit',
  'facilities.delete',
  'facilities.maintenance',
  'facilities.manage',
  'facilities.view_sensitive',
  'integrations.manage',
  'notifications.manage',
  'suggestions.manage',
  'links.view',
  'links.manage',
  'evaluations.configure',
  'evaluations.manage',
  'evaluations.conduct',
  'evaluations.view_all',
  'evaluations.delete',
  'admin.access',
  'apparatus.manage_nfc_tags',
  'locations.manage_nfc_tags',
];

/** The chief, as GET /auth/me reports them. */
const CHIEF = {
  ...TEST_USER,
  username: 'abrooks',
  email: 'avery.brooks@example.com',
  first_name: 'Avery',
  last_name: 'Brooks',
  rank: 'fire_chief',
  membership_type: 'active',
  permissions: CHIEF_PERMISSIONS,
};

// ── Modules ──────────────────────────────────────────────────────────────────

/** ModuleSettings' defaults with Elections and Grants on, as in 04-chief-01. */
const MODULE_SETTINGS = {
  training: true,
  inventory: true,
  scheduling: true,
  apparatus: true,
  minutes: true,
  reports: true,
  notifications: true,
  forms: true,
  integrations: true,
  facilities: true,
  prospective_members: true,
  public_info: true,
  communications: false,
  elections: true,
  mobile: false,
  incidents: false,
  hr_payroll: false,
  grants: true,
  storefront: false,
  medical_supplies: false,
  finance: false,
  medical_screening: false,
  testing: false,
  history: false,
  links: false,
};
const MODULES = {
  enabled_modules: [
    'members',
    'events',
    'documents',
    'roles',
    'settings',
    ...Object.entries(MODULE_SETTINGS)
      .filter(([, on]) => on)
      .map(([key]) => key),
  ],
  module_settings: MODULE_SETTINGS,
  configured: true,
};

// ── People ──────────────────────────────────────────────────────────────────

interface Person {
  id: string;
  first: string;
  last: string;
  rank: string;
}
const person = (id: string, first: string, last: string, rank = 'firefighter'): Person => ({ id, first, last, rank });
const nameOf = (p: Person) => `${p.first} ${p.last}`;
const emailOf = (p: Person) => `${p.first}.${p.last}@example.com`.toLowerCase();

const AVERY = person(ME, 'Avery', 'Brooks', 'fire_chief');
const CASEY = person('u-morgan', 'Casey', 'Morgan', 'captain');
const TAYLOR = person('u-sato', 'Taylor', 'Sato', 'captain');
const PAT = person('u-moreno', 'Pat', 'Moreno', 'lieutenant');
const DANA = person('u-whitfield', 'Dana', 'Whitfield', 'lieutenant');
const JAMIE = person('u-ellison', 'Jamie', 'Ellison', 'deputy_chief');
const DREW = person('u-vance', 'Drew', 'Vance', 'deputy_chief');
const RILEY = person('u-park', 'Riley', 'Park');
const JORDAN = person('u-reyes', 'Jordan', 'Reyes');
const LEE = person('u-harlan', 'Lee', 'Harlan');
const EVERYONE = [AVERY, JAMIE, DREW, CASEY, TAYLOR, PAT, DANA, RILEY, JORDAN, LEE];

const USERS = EVERYONE.map((p) => ({
  id: p.id,
  organization_id: ORG,
  username: `${p.first[0] ?? ''}${p.last}`.toLowerCase(),
  first_name: p.first,
  last_name: p.last,
  email: emailOf(p),
  rank: p.rank,
  status: 'active',
}));

const RANKS = [
  ['fire_chief', 'Fire Chief'],
  ['deputy_chief', 'Deputy Chief'],
  ['captain', 'Captain'],
  ['lieutenant', 'Lieutenant'],
  ['firefighter', 'Firefighter'],
].map(([rank_code, display_name], i) => ({
  id: `rank-${i}`,
  organization_id: ORG,
  rank_code,
  display_name,
  sort_order: i,
  is_active: true,
}));

/** A position as GET /users/{id}/with-roles lists it. */
const position = (id: string, name: string, kind: string, extra: Record<string, unknown> = {}) => ({
  id,
  organization_id: ORG,
  name,
  slug: id.replace(/^pos-/, ''),
  permissions: [],
  is_system: false,
  priority: 50,
  created_at: STAMP,
  updated_at: STAMP,
  kind,
  mirrors_rank: false,
  ...extra,
});
// The baseline Member position and the rank mirror are sent and then left
// off the header, as utils/positions.ts does for every member.
const BASELINE = [
  position('pos-member', 'Member', 'system', { is_system: true, slug: 'member' }),
  position('pos-firefighter', 'Firefighter', 'system', { is_system: true, mirrors_rank: true }),
];

// ── The two members whose profiles are opened ───────────────────────────────

const REYES_SINCE = day(-2380);
const HARLAN_SINCE = day(-1290);
const DROP_REASON = 'Moving out of the district for a new job.';

const state = {
  approved: false,
  dropped: false,
  linked: false,
  votes: [] as unknown[],
  statusChanges: [] as unknown[],
  chartUpdates: [] as unknown[],
};

/** UserWithRoles, as a members.manage holder receives it: unredacted, with profile_visibility. */
function profile(p: Person): Record<string, unknown> {
  const reyes = p.id === JORDAN.id;
  return {
    id: p.id,
    organization_id: ORG,
    username: `${p.first[0] ?? ''}${p.last}`.toLowerCase(),
    email: emailOf(p),
    first_name: p.first,
    middle_name: null,
    last_name: p.last,
    preferred_name: null,
    full_name: nameOf(p),
    display_name: nameOf(p),
    membership_number: reyes ? '042' : '057',
    phone: reyes ? '555-0142' : '555-0157',
    mobile: reyes ? '555-0143' : null,
    personal_email: null,
    photo_url: null,
    status: !reyes && state.dropped ? 'dropped_voluntary' : 'active',
    is_active: true,
    mfa_enabled: true,
    rank: p.rank,
    member_class: 'operational',
    membership_type: 'active',
    member_status: 'regular',
    hire_date: reyes ? REYES_SINCE : HARLAN_SINCE,
    service_since: reyes ? REYES_SINCE : HARLAN_SINCE,
    station: reyes ? 'Station 2' : 'Station 1',
    platoon: reyes ? 'B' : 'A',
    // Sent to members.manage and never drawn by the profile page.
    date_of_birth: reyes ? '1991-03-09' : '1994-08-22',
    address_street: reyes ? '48 Sample Lane' : '12 Example Court',
    address_city: 'Oakville',
    address_state: 'IL',
    address_zip: '60000',
    address_country: 'USA',
    emergency_contacts: reyes
      ? [
          {
            name: 'Sam Reyes',
            relationship: 'Spouse',
            phone: '555-0177',
            email: 'sam.reyes@example.net',
            is_primary: true,
          },
          { name: 'Ellis Reyes', relationship: 'Parent', phone: '555-0178', email: null, is_primary: false },
        ]
      : [{ name: 'Robin Harlan', relationship: 'Sibling', phone: '555-0181', email: null, is_primary: true }],
    notification_preferences: { email_notifications: true, sms_notifications: false },
    profile_visibility: { email: true, personal_email: false, phone: true, mobile: false, address: false },
    roles: reyes ? [...BASELINE, position('pos-apparatus-committee', 'Apparatus Committee', 'committee')] : BASELINE,
    past_positions: reyes
      ? [
          {
            position_id: 'pos-safety-committee',
            name: 'Safety Committee',
            kind: 'committee',
            started_at: day(-1500),
            ended_at: day(-400),
          },
        ]
      : [],
    permissions: [],
  };
}

const requirement = (id: string, name: string, extra: Record<string, unknown>) => ({
  id,
  name,
  frequency: 'annual',
  required_hours: 0,
  completed_hours: 0,
  progress_percentage: 100,
  is_met: true,
  due_date: null,
  ...extra,
});
const CERT_EXPIRY = day(48);

/** MemberRequirementsResponse; the profile reads its certification rows. */
function requirements(p: Person) {
  const reyes = p.id === JORDAN.id;
  const detail = [
    requirement('req-hours', 'Annual Training Hours', {
      requirement_type: 'hours',
      required_hours: 36,
      completed_hours: reyes ? 31.5 : 38,
      progress_percentage: reyes ? 88 : 100,
      is_met: !reyes,
      due_date: `${YEAR}-12-31`,
    }),
    requirement('req-emt', 'EMT Certification', {
      requirement_type: 'certification',
      expiry_date: reyes ? CERT_EXPIRY : day(400),
    }),
    requirement('req-cpr', 'CPR/AED', { requirement_type: 'certification', expiry_date: day(510) }),
    requirement('req-ff2', 'Firefighter II', { requirement_type: 'certification', expiry_date: null }),
  ];
  return {
    user_id: p.id,
    as_of: day(0),
    standing: reyes ? 'yellow' : 'green',
    leave_month_rule: 'any_day',
    requirements_summary: {
      total_requirements: detail.length,
      met_requirements: detail.filter((r) => r.is_met).length,
      avg_compliance: reyes ? 97 : 100,
    },
    requirements_detail: detail,
    leaves_of_absence: [],
  };
}

function compliance(p: Person) {
  const reyes = p.id === JORDAN.id;
  return {
    user_id: p.id,
    requirements_met: reyes ? 4 : 5,
    requirements_total: 5,
    certs_expiring_soon: reyes ? 1 : 0,
    certs_expired: 0,
    compliance_status: reyes ? 'yellow' : 'green',
    compliance_label: reyes ? 'At Risk' : 'Compliant',
    hours_this_year: reyes ? 31.5 : 38,
    active_certifications: 3,
  };
}

const record = (
  p: Person,
  id: string,
  course: string,
  type: string,
  done: number,
  hours: number,
  expires?: string
) => ({
  id,
  organization_id: ORG,
  user_id: p.id,
  course_name: course,
  training_type: type,
  completion_date: day(done),
  ...(expires ? { expiration_date: expires } : {}),
  hours_completed: hours,
  status: 'completed',
  created_at: at(done, 18),
  updated_at: at(done, 18),
});
function trainingRecords(p: Person) {
  const reyes = p.id === JORDAN.id;
  return [
    record(p, `tr-${p.id}-1`, 'Hose Line Advancement', 'skills_practice', -9, 2),
    record(p, `tr-${p.id}-2`, 'EMT Refresher', 'continuing_education', -40, 8, reyes ? CERT_EXPIRY : day(400)),
    record(p, `tr-${p.id}-3`, 'Vehicle Extrication Drill', 'skills_practice', -62, 3),
  ];
}

/** MemberHoursHistory for the department's current year. */
function hoursHistory() {
  const month = (mo: number, shifts: number) => ({
    year: YEAR,
    month: mo,
    shifts,
    hours: shifts * 12,
    calls: shifts > 0 ? shifts * 3 + (mo % 4) : 0,
    pending_shifts: 0,
    pending_hours: 0,
  });
  const months = Array.from({ length: 12 }, (_, i) =>
    month(i + 1, i + 1 < MONTH ? 3 + ((i * 3) % 4) : i + 1 === MONTH ? 2 : 0)
  );
  const totals = { shifts: 0, hours: 0, calls: 0, pending_shifts: 0, pending_hours: 0 };
  for (const x of months) {
    totals.shifts += x.shifts;
    totals.hours += x.hours;
    totals.calls += x.calls;
  }
  return {
    year: YEAR,
    earliest_year: YEAR - 6,
    timezone: ZONE,
    months,
    totals,
    all_time: { ...totals, shifts: totals.shifts + 230, hours: totals.hours + 2760, calls: totals.calls + 690 },
    current_month: months[MONTH - 1] ?? month(MONTH, 0),
    previous_month: MONTH > 1 ? (months[MONTH - 2] ?? month(MONTH - 1, 0)) : month(12, 4),
    years: [],
  };
}

const assignment = (id: string, name: string, serial: string, condition: string, offset: number) => ({
  assignment_id: id,
  item_id: `item-${id}`,
  item_name: name,
  serial_number: serial,
  asset_tag: null,
  condition,
  assigned_date: at(offset, 9),
});
function inventory(p: Person) {
  const reyes = p.id === JORDAN.id;
  return {
    permanent_assignments: reyes
      ? [
          assignment('as-1', 'Structural Firefighting Helmet', 'HLM-20388', 'Good', -900),
          assignment('as-2', 'Turnout Coat', 'TC-41172', 'Good', -900),
          assignment('as-3', 'SCBA Facepiece', 'FP-0921', 'Excellent', -300),
        ]
      : [assignment('as-4', 'Structural Firefighting Helmet', 'HLM-20417', 'Good', -1200)],
    active_checkouts: [],
    issued_items: [],
  };
}

function serviceHistory(p: Person) {
  const reyes = p.id === JORDAN.id;
  const since = reyes ? REYES_SINCE : HARLAN_SINCE;
  const left = !reyes && state.dropped;
  const days = reyes ? 2380 : 1290;
  return {
    user_id: p.id,
    hire_date: since,
    periods: [
      {
        id: `sp-${p.id}`,
        start_date: since,
        start_is_hire_date: true,
        end_date: left ? day(0) : null,
        separation_status: left ? 'dropped_voluntary' : null,
        counts_toward_service: true,
        notes: null,
        days,
      },
    ],
    credited_days: days,
    credited_years: Math.round((days / 365.25) * 10) / 10,
    prior_days: 0,
    effective_service_start: since,
    is_recorded: true,
    is_estimated: false,
    default_rejoin_credit: 'continue',
  };
}

function supervisor(p: Person) {
  const reyes = p.id === JORDAN.id;
  const boss = reyes ? PAT : DANA;
  return {
    member_id: p.id,
    current: {
      id: `sup-${p.id}`,
      supervisor_id: boss.id,
      supervisor_name: nameOf(boss),
      starts_on: day(reyes ? -700 : -420),
      ends_on: null,
      created_at: at(reyes ? -700 : -420, 9),
    },
    history: [],
  };
}

const qualification = (
  p: Person,
  code: string,
  label: string,
  positions: string[],
  extra: Record<string, unknown>
) => ({
  id: `q-${p.id}-${code}`,
  user_id: p.id,
  qualification_code: code,
  label,
  positions,
  granted_on: null,
  expires_on: null,
  notes: null,
  source: 'manual',
  in_force: true,
  ...extra,
});
function qualifications(p: Person) {
  const list = [
    qualification(p, 'firefighter_ii', 'Firefighter II', ['firefighter'], {
      granted_on: day(-1600),
      source: 'training_record',
    }),
  ];
  if (p.id === JORDAN.id) {
    list.push(
      qualification(p, 'driver_operator', 'Driver / Operator', ['driver'], {
        granted_on: day(-500),
        notes: 'Engine 2 and Tanker 2.',
      })
    );
  }
  return list;
}

function votingEligibility(p: Person) {
  return {
    user_id: p.id,
    member_type: 'regular',
    member_type_label: 'Regular',
    type_since: p.id === JORDAN.id ? day(-1650) : day(-560),
    wait_starts: null,
    voting_wait_from: null,
    voting_wait_waived: false,
    voting_wait_override_reason: null,
    outcomes: [],
  };
}

const ACTIVE_NEXT = ['probationary', 'suspended', 'dropped_voluntary', 'dropped_involuntary', 'deceased'];
function statusChange(p: Person) {
  const left = p.id === LEE.id && state.dropped;
  return {
    user_id: p.id,
    status: left ? 'dropped_voluntary' : 'active',
    status_changed_at: left ? iso(MORNING) : null,
    status_change_reason: left ? DROP_REASON : null,
    allowed_next_statuses: left ? ['active', 'probationary'] : ACTIVE_NEXT,
  };
}

/** GET /users/{id}/property-return-report: one row per thing held, value per row. */
const PROPERTY_RETURN = {
  member_name: nameOf(LEE),
  item_count: 4,
  total_value: 4099,
  items: [
    {
      type: 'assigned',
      name: 'Structural Firefighting Helmet',
      serial_number: 'HLM-20417',
      asset_tag: '-',
      condition: 'good',
      value: 385,
      quantity: 1,
      assigned_date: '-',
    },
    {
      type: 'checked_out',
      name: 'Portable Radio',
      serial_number: '-',
      asset_tag: 'RAD-0318',
      condition: 'good',
      value: 2200,
      quantity: 1,
      assigned_date: '-',
    },
    {
      type: 'issued',
      name: 'Turnout Coat',
      serial_number: '-',
      asset_tag: '-',
      condition: 'good',
      value: 1450,
      quantity: 1,
      assigned_date: '-',
    },
    {
      type: 'issued',
      name: 'Station Uniform Shirt (x2)',
      serial_number: '-',
      asset_tag: '-',
      condition: 'good',
      value: 64,
      quantity: 2,
      assigned_date: '-',
    },
  ],
  html: '<p>Property return preview.</p>',
};

const PROFILES: Record<string, Person> = { [JORDAN.id]: JORDAN, [LEE.id]: LEE };

// ── Leave ───────────────────────────────────────────────────────────────────

const REQUEST_ID = 'lr-reyes';
// Inside this month where the month allows, so the calendar opens on it.
const LEAVE_FROM = day(3).slice(0, 7) === THIS_MONTH ? 3 : 0;
const LEAVE_START = day(LEAVE_FROM);
const LEAVE_END = day(LEAVE_FROM + 41);
const LEAVE_REASON = 'Knee surgery on the first day, then six weeks of recovery before I can ride again.';
const CASEY_NOTE = 'Glad to cover the Tuesday drills.';
const NOTE = 'Take the time you need. We will see you back on the line.';

const vote = (p: Person, note: string, offset: number) => ({
  voter_id: p.id,
  voter_name: nameOf(p),
  round: 1,
  vote: 'approve',
  on_behalf_of_name: null,
  note,
  created_at: at(offset, 15),
});

/** LeaveRequest, as the to-decide list sends it to an approver. */
function leaveRequest() {
  const approved = state.approved;
  return {
    id: REQUEST_ID,
    user_id: JORDAN.id,
    member_name: nameOf(JORDAN),
    leave_type: 'medical',
    start_date: LEAVE_START,
    end_date: LEAVE_END,
    reason: LEAVE_REASON,
    status: approved ? 'approved' : 'pending',
    decision_rule: 'majority',
    created_at: at(-2, 8, 40),
    decided_at: approved ? iso(MORNING) : null,
    decided_by_name: approved ? nameOf(AVERY) : null,
    leave_id: approved ? 'loa-reyes' : null,
    extends_leave: null,
    awaiting: null,
    proposal: null,
    messages: [],
    vote_round: 1,
    votes: approved ? [vote(CASEY, CASEY_NOTE, -1), vote(AVERY, NOTE, 0)] : [vote(CASEY, CASEY_NOTE, -1)],
    approvals: approved ? 2 : 1,
    denials: 0,
    approver_count: 3,
    approvals_needed: 2,
    routed_to_chief: false,
    can_vote: !approved,
    can_ask: !approved,
    can_answer: false,
    can_respond_to_changes: false,
    my_vote: approved ? 'approve' : null,
  };
}

/** GET /users/leave-requests/calendar for the month asked. */
function leaveCalendar(month: string) {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y ?? YEAR, m ?? MONTH, 0)).getUTCDate();
  return {
    month_start: `${month}-01`,
    month_end: `${month}-${String(last).padStart(2, '0')}`,
    today: day(0),
    entries: [
      {
        id: 'loa-whitfield',
        kind: 'leave',
        member_id: DANA.id,
        member_name: nameOf(DANA),
        leave_type: 'personal',
        start_date: day(-12),
        end_date: day(8),
      },
      {
        id: state.approved ? 'loa-reyes' : REQUEST_ID,
        kind: state.approved ? 'leave' : 'request',
        member_id: JORDAN.id,
        member_name: nameOf(JORDAN),
        leave_type: 'medical',
        start_date: LEAVE_START,
        end_date: LEAVE_END,
      },
    ],
    covers: [],
  };
}

// ── The organizational chart ────────────────────────────────────────────────

const holder = (name: string, userId: string | null = null, fromLink = false) => ({ userId, name, fromLink });
const QM_RESPONSIBILITY = 'Turnout gear, uniforms and station supplies: issue, returns and reorders.';

function chartNode(
  id: string,
  title: string,
  parentId: string | null,
  depth: number,
  sortOrder: number,
  extra: Record<string, unknown> = {}
) {
  return {
    id,
    parentId,
    title,
    responsibility: null,
    holders: [] as ReturnType<typeof holder>[],
    positionId: null,
    rankCode: null,
    linkLabel: null,
    contactEmail: null,
    contactPhone: null,
    sortOrder,
    isPublished: true,
    depth,
    ...extra,
  };
}

/** GET /org-chart, and every write's answer: the whole chart as it now stands. */
function orgChart() {
  return {
    nodes: [
      chartNode('n-board', 'Board of Fire Commissioners', null, 0, 0, {
        responsibility: 'Sets the budget and appoints the Chief.',
        holders: [holder('Lane Ortiz'), holder('Sam Whitaker'), holder('Robin Hale')],
      }),
      chartNode('n-chief', 'Chief', 'n-board', 1, 0, {
        responsibility: 'Runs the department day to day.',
        holders: [holder(nameOf(AVERY), AVERY.id, true)],
        positionId: 'pos-fire-chief',
        linkLabel: 'Fire Chief',
      }),
      chartNode('n-deputies', 'Deputy Chiefs', 'n-chief', 2, 0, {
        responsibility: 'Operations and administration, shared between them.',
        holders: [holder(nameOf(JAMIE), JAMIE.id), holder(nameOf(DREW), DREW.id)],
      }),
      chartNode('n-captains', 'Station Captains', 'n-deputies', 3, 0, {
        responsibility: 'Each station, its crews and its apparatus.',
        holders: [holder(nameOf(CASEY), CASEY.id, true), holder(nameOf(TAYLOR), TAYLOR.id, true)],
        rankCode: 'captain',
        linkLabel: 'Captain',
      }),
      chartNode('n-training', 'Training Officer', 'n-deputies', 3, 1, {
        responsibility: 'Drills, certifications and the annual training plan.',
        holders: [holder(nameOf(PAT), PAT.id, true)],
        positionId: 'pos-training-officer',
        linkLabel: 'Training Officer',
        contactEmail: 'training@example.org',
      }),
      chartNode('n-quartermaster', 'Quartermaster', 'n-deputies', 3, 2, {
        responsibility: QM_RESPONSIBILITY,
        ...(state.linked
          ? {
              holders: [holder(nameOf(RILEY), RILEY.id, true)],
              positionId: 'pos-quartermaster',
              linkLabel: 'Quartermaster',
            }
          : {}),
      }),
    ],
    canManage: true,
    members: EVERYONE.map((p) => ({ id: p.id, name: nameOf(p) })),
    roles: [
      { value: 'position:pos-fire-chief', label: 'Fire Chief', holders: [holder(nameOf(AVERY), AVERY.id, true)] },
      { value: 'position:pos-quartermaster', label: 'Quartermaster', holders: [holder(nameOf(RILEY), RILEY.id, true)] },
      { value: 'position:pos-secretary', label: 'Secretary', holders: [holder(nameOf(DANA), DANA.id, true)] },
      {
        value: 'position:pos-training-officer',
        label: 'Training Officer',
        holders: [holder(nameOf(PAT), PAT.id, true)],
      },
    ],
    ranks: RANKS.map((r) => ({
      value: `rank:${r.rank_code ?? ''}`,
      label: r.display_name ?? '',
      holders: EVERYONE.filter((p) => p.rank === r.rank_code).map((p) => holder(nameOf(p), p.id, true)),
    })),
  };
}

// ── Mocks ────────────────────────────────────────────────────────────────────

/** Everything under /users/…: the menu's leave count, the leave pages, and both profiles. */
function users(route: Route) {
  const req = route.request();
  const url = new URL(req.url());
  const path = url.pathname.replace(/^\/api\/v1\/users\//, '');
  const method = req.method();

  if (path === 'leave-requests/summary') {
    return json(route, { requests_enabled: true, to_decide: state.approved ? 0 : 1, waiting_on_me: 0 });
  }
  if (path === 'me/crew') return json(route, { members: [] });
  if (path === 'contact-info-enabled') {
    return json(route, { enabled: true, show_email: true, show_phone: true, show_mobile: false });
  }
  if (path === 'membership-tiers/names') return json(route, { tiers: [] });
  if (path === 'leaves-of-absence/me') return json(route, []);
  if (path === 'leave-requests/config') return json(route, { requests_enabled: true });
  if (path === 'leave-requests/me') return json(route, []);
  if (path === 'leave-requests/covers') {
    return json(route, { covers: [], approvers: [], stand_ins: [], suggested: [], today: day(0) });
  }
  if (path === 'leave-requests/calendar') {
    return json(route, leaveCalendar(url.searchParams.get('month') ?? THIS_MONTH));
  }
  if (path === 'leave-requests' && method === 'GET') {
    // Without include_closed the list holds only what still waits on a decision.
    const all = url.searchParams.get('include_closed') === 'true';
    return json(route, all || !state.approved ? [leaveRequest()] : []);
  }
  if (path === `leave-requests/${REQUEST_ID}/vote` && method === 'POST') {
    state.votes.push(req.postDataJSON());
    state.approved = true;
    return json(route, leaveRequest());
  }

  const [id = '', ...rest] = path.split('/');
  const sub = rest.join('/');
  const who = PROFILES[id];
  if (who) {
    if (sub === 'with-roles') return json(route, profile(who));
    if (sub === 'leaves-of-absence') return json(route, []);
    if (sub === 'service-history') return json(route, serviceHistory(who));
    if (sub === 'supervisor') return json(route, supervisor(who));
    if (sub === 'qualifications') return json(route, qualifications(who));
    if (sub === 'status-change') return json(route, statusChange(who));
    if (sub === 'undo-drop') {
      return json(
        route,
        who.id === LEE.id && state.dropped
          ? { available: true, available_until: at(7, 10), detail: null }
          : { available: false, available_until: null, detail: 'Only a dropped member can be restored.' }
      );
    }
    if (sub === 'property-return-report') return json(route, { ...PROPERTY_RETURN, member_name: nameOf(who) });
    if (sub === 'status' && method === 'PATCH') {
      state.statusChanges.push(req.postDataJSON());
      state.dropped = true;
      return json(route, {
        user_id: who.id,
        previous_status: 'active',
        new_status: 'dropped_voluntary',
        property_return_report: {
          member_name: nameOf(who),
          drop_type: 'voluntary',
          item_count: PROPERTY_RETURN.item_count,
          total_value: PROPERTY_RETURN.total_value,
          return_deadline: day(14),
        },
        document_id: 'doc-property-return-harlan',
        email_sent: true,
      });
    }
  }
  return route.fallback();
}

async function mock(page: Page) {
  await page.route('**/api/v1/auth/me', (route) => json(route, CHIEF));

  // ── The sidebar's own reads, so the menu is the same on every run ──
  await page.route('**/api/v1/organization/modules', (route) => json(route, MODULES));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/integrations/weather/active-alerts', (route) => json(route, []));
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    (route) => json(route, USERS)
  );
  await page.route((url) => url.pathname.startsWith('/api/v1/users/'), users);
  await page.route('**/api/v1/messages/inbox**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return json(route, path.endsWith('/unread-count') ? { unread_count: 0 } : []);
  });
  await page.route('**/api/v1/notifications/my?**', (route) => json(route, { logs: [], total: 0, skip: 0, limit: 10 }));
  await page.route('**/api/v1/notifications/my/unread-count**', (route) => json(route, { unread_count: 0 }));
  await page.route('**/api/v1/notifications/my/unread-by-category**', (route) => json(route, { categories: {} }));
  await page.route('**/api/v1/operational-ranks**', (route) => json(route, RANKS));
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, { shift_reports_enabled: true }));
  await page.route('**/api/v1/scheduling/my-hours-history**', (route) =>
    json(route, { current_month: { hours: 0, shifts: 0, calls: 0 }, months: [], years: [], all_time: { hours: 0 } })
  );
  await page.route('**/api/v1/prospective-members/my-applicants**', (route) => json(route, []));
  await page.route('**/api/v1/prospective-members/my-sign-offs**', (route) => json(route, []));

  // ── A colleague's profile: the reads each section makes for the member shown ──
  const memberOf = (route: Route, pattern: RegExp) => {
    const id = new URL(route.request().url()).pathname.match(pattern)?.[1] ?? '';
    return PROFILES[decodeURIComponent(id)] ?? JORDAN;
  };
  // The profile asks for the member's event attendance requirements (#5474);
  // this department sets none.
  await page.route('**/api/v1/compliance/event-requirements/members/**', (route) => json(route, []));
  await page.route('**/api/v1/training/compliance-summary/**', (route) =>
    json(route, compliance(memberOf(route, /compliance-summary\/([^/]+)/)))
  );
  await page.route('**/api/v1/training/module-config/members/*/requirements**', (route) =>
    json(route, requirements(memberOf(route, /members\/([^/]+)\/requirements/)))
  );
  await page.route('**/api/v1/training/records**', (route) => {
    const url = new URL(route.request().url());
    // The service pages until a short page; everything fits in the first.
    if (Number(url.searchParams.get('skip') ?? '0') > 0) return json(route, []);
    return json(route, trainingRecords(PROFILES[url.searchParams.get('user_id') ?? ''] ?? JORDAN));
  });
  await page.route('**/api/v1/inventory/users/*/inventory**', (route) =>
    json(route, inventory(memberOf(route, /users\/([^/]+)\/inventory/)))
  );
  await page.route('**/api/v1/scheduling/settings**', (route) =>
    json(route, { platoons_enabled: true, call_tracking: { mode: 'detailed', call_types: [] } })
  );
  await page.route('**/api/v1/scheduling/members/*/hours-history**', (route) => json(route, hoursHistory()));
  await page.route('**/api/v1/scheduling/members/*/shift-history**', (route) =>
    json(route, { year: YEAR, department_shifts: [], external_shifts: [], external_total: 0 })
  );
  await page.route('**/api/v1/elections/members/*/voting-eligibility**', (route) =>
    json(route, votingEligibility(memberOf(route, /members\/([^/]+)\/voting-eligibility/)))
  );

  // ── The organizational chart ──
  await page.route('**/api/v1/org-chart**', (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (req.method() === 'PUT' && path.endsWith('/org-chart/nodes/n-quartermaster')) {
      state.chartUpdates.push(req.postDataJSON());
      state.linked = true;
    }
    return json(route, orgChart());
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 04-chief-04-members', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  // Mid-morning on the render day, whenever this is rendered.
  await page.clock.setFixedTime(MORNING);
  // Exactly the Chief position: the chapter shows what it opens, and no more.
  await signIn(page, { permissions: CHIEF_PERMISSIONS });
  // A chief of some years has long since waved off the new-member orientation card.
  await page.evaluate((id) => localStorage.setItem(`logbook.learning-prompt-dismissed.v1.${id}`, '1'), ME);
  await mock(page);
  // The member profile's event attendance requirements. None are set up in
  // this department, so the section stays empty rather than showing a failed read.
  await page.route('**/api/v1/compliance/event-requirements/members/**', (route) => json(route, []));
  await page.goto(`/members/${JORDAN.id}`);

  const main = page.getByRole('main');
  const nav = page.getByRole('navigation', { name: 'Side navigation' });
  const toasts = page.locator('[data-rht-toaster] [role="status"]');
  /** Move off any toast (a hovered one never closes) and wait for them all to go. */
  const toastsGone = async () => {
    await page.mouse.move(SCREEN.width - 8, SCREEN.height - 8);
    await expect(toasts).toHaveCount(0, { timeout: 12_000 });
  };
  const heading = (name: string) => main.getByRole('heading', { name, exact: true });
  const statusButton = (label: string) =>
    main.getByRole('button', { name: `Change status, currently ${label}`, exact: true });
  /** A chart position's card, found by its title. */
  const seat = (scope: Locator, title: string) =>
    scope.locator('.card').filter({ has: page.getByRole('heading', { name: title, exact: true }) });

  await main.getByRole('heading', { name: nameOf(JORDAN), level: 1 }).waitFor({ timeout: 15_000 });
  /** Open one of the profile's tabs and wait for the card that shows it is up. */
  const openTab = async (name: string, card: Locator) => {
    await tap(page, main.getByRole('tab', { name, exact: true }));
    await card.waitFor({ timeout: 15_000 });
    await settle(page);
  };
  await heading('Emergency Contacts').waitFor({ timeout: 15_000 });
  await settle(page);

  await recordShots(page, '04-chief-04-members', async (shot) => {
    // ── A member's profile ──
    await shot('hook', async () => {
      await expect(main.getByText('Firefighter · Regular member', { exact: true })).toBeVisible();
      await expect(main.getByText('Apparatus Committee', { exact: true })).toBeVisible();
      await expect(main.getByText('Earlier positions (1)')).toBeVisible();
      const status = statusButton('Active');
      await expect(status).toBeVisible();
      await expect(main.getByRole('link', { name: 'ID Card' })).toBeVisible();
      await page.waitForTimeout(2500);
      await centre(page, status);
      await page.waitForTimeout(1500);
    });

    await shot('training', async () => {
      const summary = heading('Compliance Summary');
      await openTab('Training', summary);
      await centre(page, summary);
      await expect(main.getByText('At Risk', { exact: true }).locator('visible=true').first()).toBeVisible();
      await expect(main.getByText('4/5', { exact: true }).locator('visible=true').first()).toBeVisible();
      const certs = main.locator('li').filter({ hasText: 'EMT Certification' });
      await expect(certs).toContainText('On file');
      await expect(main.getByText('Expiring soon', { exact: true })).toBeVisible();
      await page.waitForTimeout(1500);
      await centre(page, heading('Certifications'));
      await expect(main.getByRole('link', { name: 'View Full History' })).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('hours', async () => {
      await openTab('Shifts and hours', heading('Shift & Call History'));
      await expect(main.getByText('Year to date', { exact: true })).toBeVisible();
      await page.waitForTimeout(1800);
      await openTab('Equipment', heading('Assigned Inventory'));
      await expect(main.locator('td[data-label="Item"]')).toContainText([
        'Structural Firefighting Helmet',
        'Turnout Coat',
        'SCBA Facepiece',
      ]);
      await page.waitForTimeout(1500);
    });

    await shot('private', async () => {
      const contacts = heading('Emergency Contacts');
      await openTab('Overview', contacts);
      await centre(page, contacts);
      await expect(main.getByText('Sam Reyes', { exact: true })).toBeVisible();
      await expect(main.getByText('Primary', { exact: true })).toBeVisible();
      await expect(main.getByText('Ellis Reyes', { exact: true })).toBeVisible();
      await page.waitForTimeout(3500);
    });

    await shot('standing', async () => {
      await openTab('Membership', heading('Reports To'));
      await expect(
        main.getByText(
          'You see this because you manage members. Other members see a status only when it is not Active.'
        )
      ).toBeVisible();
      await page.waitForTimeout(1500);
      await centre(page, heading('Reports To'));
      await expect(main.getByText(nameOf(PAT), { exact: true }).locator('visible=true').first()).toBeVisible();
      await page.waitForTimeout(1200);
      await openTab('Training', heading('Qualifications'));
      await centre(page, heading('Qualifications'));
      await expect(main.getByText('Driver / Operator').locator('visible=true').first()).toBeVisible();
      await page.waitForTimeout(1200);
      await openTab('Voting', heading('Voting eligibility'));
      await page.waitForTimeout(1500);
    });

    // ── Leave requests ──
    const toDecide = main.locator('section[aria-labelledby="to-decide-heading"]');
    const request = toDecide.locator('li').filter({ hasText: nameOf(JORDAN) });
    await shot('leave', async () => {
      const menuItem = menuEntry(nav, { name: 'Leave Requests (1)', exact: true });
      await expect(menuItem).toBeVisible();
      await page.waitForTimeout(600);
      await tap(page, menuItem);
      await request.waitFor({ timeout: 15_000 });
      await settle(page);
      await expect(request).toContainText(`Medical: `);
      await expect(request).toContainText(`Reason: ${LEAVE_REASON}`);
      await expect(request.getByText('1 of 2 approvals needed (3 approvers).', { exact: true })).toBeVisible();
      await expect(request).toContainText(`${nameOf(CASEY)} approved: “${CASEY_NOTE}”`);
      await centre(page, request);
      await page.waitForTimeout(2000);
    });

    await shot(
      'approve',
      async () => {
        await expect(request.getByRole('button', { name: 'Ask a question', exact: true })).toBeVisible();
        await expect(request.getByRole('button', { name: 'Approve with changes', exact: true })).toBeVisible();
        await page.waitForTimeout(1500);
        const note = request.locator(`#note-${REQUEST_ID}`);
        await tap(page, note);
        await note.pressSequentially(NOTE, { delay: 30 });
        await tap(page, request.getByRole('button', { name: 'Approve', exact: true }));
        await expect.poll(() => state.votes.length).toBe(1);
        expect(state.votes).toEqual([{ vote: 'approve', note: NOTE }]);
        await expect(toasts.filter({ hasText: 'Approved. The leave is now recorded.' })).toBeVisible();
        await expect(toDecide.getByText('Nothing is waiting on a decision.', { exact: true })).toBeVisible();
        await expect(menuEntry(nav, { name: 'Leave Requests', exact: true })).toBeVisible();
        await page.waitForTimeout(1500);
      },
      toastsGone
    );

    await shot(
      'calendar',
      async () => {
        const decided = toDecide.getByRole('checkbox', { name: 'Show decided requests' });
        await tap(page, decided);
        await expect(decided).toBeChecked();
        await expect(request.getByText(/^Approved by Avery Brooks on /)).toBeVisible();
        await expect(request).toContainText(`${nameOf(AVERY)} approved: “${NOTE}”`);
        await page.waitForTimeout(1500);
        const calendar = main
          .getByRole('group', { name: 'View', exact: true })
          .getByRole('button', { name: 'Calendar', exact: true });
        await tap(page, calendar);
        await expect(calendar).toHaveAttribute('aria-pressed', 'true');
        const grid = main.getByRole('grid', { name: /^Leave in / });
        await grid.waitFor({ timeout: 15_000 });
        await expect(
          grid
            .getByRole('gridcell')
            .filter({ hasText: nameOf(JORDAN) })
            .first()
        ).toBeVisible();
        await expect(
          grid
            .getByRole('gridcell')
            .filter({ hasText: nameOf(DANA) })
            .first()
        ).toBeVisible();
        await centre(page, grid);
        await page.waitForTimeout(2000);
        const exportCard = main.locator('section[aria-labelledby="leave-export-heading"]');
        await centre(page, exportCard);
        await expect(exportCard).toContainText('never includes the reasons members gave.');
        await page.waitForTimeout(1500);
      },
      async () => {
        await page.goto(`/members/${LEE.id}`);
        await main.getByRole('heading', { name: nameOf(LEE), level: 1 }).waitFor({ timeout: 15_000 });
        await heading('Emergency Contacts').waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    // ── When someone leaves ──
    const preview = page.getByRole('dialog', { name: `Property return — ${nameOf(LEE)}` });
    await shot('property', async () => {
      await expect(statusButton('Active')).toBeVisible();
      await page.waitForTimeout(900);
      const open = main.getByRole('button', { name: 'Preview property return', exact: true });
      await openTab('Membership', open);
      await tap(page, open);
      await preview.waitFor();
      await expect(preview.locator('td[data-label="Item"]')).toContainText([
        'Structural Firefighting Helmet',
        'Portable Radio',
        'Turnout Coat',
        'Station Uniform Shirt (x2)',
      ]);
      await expect(preview.locator('td[data-label="How held"]')).toHaveText([
        'Assigned',
        'Checked out',
        'Issued',
        'Issued',
      ]);
      await expect(preview).toContainText('This is a preview: nothing is saved, sent or changed.');
      await expect(preview).toContainText('4 items · Total');
      await page.waitForTimeout(2500);
      await tap(page, preview.getByRole('button', { name: 'Close modal' }));
      await expect(preview).toBeHidden();
    });

    const statusDialog = page.getByRole('dialog', { name: 'Change Member Status' });
    await shot('change', async () => {
      const status = statusButton('Active');
      await centre(page, status);
      await tap(page, status);
      await statusDialog.waitFor();
      await choose(page, statusDialog.locator('#status-new-status'), 'dropped_voluntary');
      const effective = statusDialog.locator('#status-separation-date');
      await expect(effective).toHaveValue(day(0));
      await expect(
        statusDialog.getByText('The day they left. Their service history ends on this date.', { exact: true })
      ).toBeVisible();
      const reason = statusDialog.locator('#status-reason');
      await tap(page, reason);
      await reason.pressSequentially(DROP_REASON, { delay: 30 });
      await expect(
        statusDialog.getByText(
          'Dropping a member creates a property return report and may send an email notification.',
          { exact: true }
        )
      ).toBeVisible();
      await page.waitForTimeout(1200);
    });

    await shot('dropped', async () => {
      await tap(page, statusDialog.getByRole('button', { name: 'Update Status', exact: true }));
      await expect.poll(() => state.statusChanges.length).toBe(1);
      // The dialog never sends send_property_return_email or return_deadline_days:
      // the server's defaults (email it, fourteen days) apply.
      expect(state.statusChanges).toEqual([
        { new_status: 'dropped_voluntary', reason: DROP_REASON, separation_date: day(0) },
      ]);
      await expect(statusDialog).toBeHidden();
      await expect(statusButton('Dropped (voluntary)')).toBeVisible();
      await page.waitForTimeout(1200);
      const undo = main.getByTestId('undo-drop');
      await centre(page, heading('Account status'));
      await expect(main.getByTestId('status-change-reason')).toContainText(DROP_REASON);
      await expect(undo).toContainText('Dropped by mistake? You can undo this drop until');
      await expect(main.getByRole('button', { name: 'Preview property return' })).toHaveCount(0);
      await expect(main.getByRole('button', { name: 'Anonymize member' })).toBeVisible();
      await centre(page, undo);
      await page.waitForTimeout(2500);
    });

    // ── Who runs what ──
    const diagram = main.getByRole('region', { name: 'Organizational chart diagram' });
    await shot('orgchart', async () => {
      const governance = nav.locator('button[aria-controls="submenu-Governance"]');
      await governance.waitFor();
      if ((await governance.getAttribute('aria-expanded')) !== 'true') await tap(page, governance);
      await expect(governance).toHaveAttribute('aria-expanded', 'true');
      await tap(page, menuEntry(nav, { name: 'Org Chart', exact: true }));
      await heading('Organizational Chart').waitFor({ timeout: 15_000 });
      await diagram.waitFor({ timeout: 15_000 });
      await settle(page);
      await expect(main.getByRole('button', { name: 'Show the chart as a diagram', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true'
      );
      await expect(seat(diagram, 'Chief')).toContainText(nameOf(AVERY));
      await page.waitForTimeout(1500);
      await centre(page, seat(diagram, 'Deputy Chiefs'));
      await page.waitForTimeout(1500);
    });

    await shot('seats', async () => {
      const deputies = seat(diagram, 'Deputy Chiefs');
      await expect(deputies).toContainText(nameOf(JAMIE));
      await expect(deputies).toContainText(nameOf(DREW));
      await centre(page, deputies);
      await page.waitForTimeout(1800);
      const board = seat(diagram, 'Board of Fire Commissioners');
      for (const name of ['Lane Ortiz', 'Sam Whitaker', 'Robin Hale']) await expect(board).toContainText(name);
      await centre(page, board);
      await page.waitForTimeout(1800);
    });

    await shot('outline', async () => {
      const list = main.getByRole('button', { name: 'Show the chart as a list', exact: true });
      await tap(page, list);
      await expect(list).toHaveAttribute('aria-pressed', 'true');
      await expect(diagram).toHaveCount(0);
      await expect(main.getByRole('button', { name: 'Add position' })).toBeVisible();
      await page.waitForTimeout(1500);
      await centre(page, seat(main, 'Training Officer'));
      await expect(seat(main, 'Training Officer')).toContainText('Linked to Training Officer');
      await page.waitForTimeout(1800);
    });

    const editor = page.getByRole('dialog', { name: 'Edit Quartermaster' });
    await shot('link', async () => {
      const quartermaster = seat(main, 'Quartermaster');
      await centre(page, quartermaster);
      await expect(quartermaster).toContainText('Vacant');
      await page.waitForTimeout(900);
      await tap(page, main.getByRole('button', { name: 'Edit Quartermaster', exact: true }));
      await editor.waitFor();
      await expect(editor.locator('#org-node-title')).toHaveValue('Quartermaster');
      await expect(editor.locator('#org-node-link')).toHaveValue('');
      await choose(page, editor.locator('#org-node-link'), 'position:pos-quartermaster');
      const named = editor.getByRole('status').filter({ hasText: 'holds Quartermaster in this application' });
      await expect(named).toContainText(nameOf(RILEY));
      await page.waitForTimeout(1800);
    });

    await shot(
      'linked',
      async () => {
        await tap(page, editor.getByRole('button', { name: 'Save position', exact: true }));
        await expect.poll(() => state.chartUpdates.length).toBe(1);
        // Every field the form owns, so a cleared one is a null and not an omission.
        expect(state.chartUpdates).toEqual([
          {
            title: 'Quartermaster',
            responsibility: QM_RESPONSIBILITY,
            contactEmail: null,
            contactPhone: null,
            isPublished: true,
            positionId: 'pos-quartermaster',
            rankCode: null,
            holders: [],
          },
        ]);
        await expect(editor).toBeHidden();
        await expect(toasts.filter({ hasText: 'Position updated' })).toBeVisible();
        const quartermaster = seat(main, 'Quartermaster');
        await expect(quartermaster).toContainText(nameOf(RILEY));
        await expect(quartermaster).toContainText('Linked to Quartermaster');
        await centre(page, quartermaster);
        await page.waitForTimeout(2000);
      },
      toastsGone
    );

    await shot('outro', async () => {
      const search = main.getByRole('textbox', { name: 'Search the organizational chart' });
      await centre(page, search);
      await tap(page, search);
      await search.pressSequentially('Riley', { delay: 60 });
      await expect(heading('Training Officer')).toHaveCount(0);
      await expect(heading('Station Captains')).toHaveCount(0);
      await expect(heading('Quartermaster')).toBeVisible();
      await expect(heading('Board of Fire Commissioners')).toBeVisible();
      await page.waitForTimeout(2500);
    });
  });
});
