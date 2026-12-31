import { expect, test, type Locator, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { dashboardWork, workRow } from '../../lib/dashboardWork';
import { SCALE, ZONE, centre, dayKey, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { menuEntry } from '../../lib/sideMenu';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Secretary & Administrative Officer, Chapter 1 — "Introduction — The
 * Administrative Backbone", on a landscape tablet. A tour, not a walkthrough:
 * each later chapter films its own screen in depth.
 *
 * Signed in with exactly the Secretary position's grants, in a department
 * whose modules are configured: the server's defaults plus Elections, which
 * ships switched off. The dashboard opens on My Department. The sidebar's
 * Administration part then offers what those grants open, and nothing more:
 * Members (Prospective Members, Pipeline Settings, Member Management, Scan
 * Member ID, Waivers), Manage Events, Forms & Comms (Photo Use Consent and
 * Forms only), Reports and Organization Settings (Legal Documents only) — no
 * Department Setup, Scheduling Admin, Admin Hours approval, Email Templates or Suggestion Boxes,
 * which is what the "grants" shot asserts and narrates.
 *
 * Each stop is reached from the sidebar: Member Management, Events
 * Administration, Minutes and Elections under Governance, Documents, and
 * Forms. A group header is tapped only when its aria-expanded says it is shut.
 *
 * The sidebar's own reads (modules, leave requests, waiver attention, crew,
 * assigned applicants, connected integrations) are answered here so the menu
 * is the same on every run. The dashboard, minutes, meetings, forms,
 * documents, elections, role and user schemas serialize snake_case; the
 * admin-hub summaries camelCase. Every name and number is invented; emails
 * are at example.com.
 */

const SCREEN = { width: 1180, height: 820 };
const ORG = 'org-1';
const ME = TEST_USER.id;
const STAMP = zoned(zoneDay(-200), 10, 0).toISOString();
const TODAY = dayKey(zoneDay(0));
const iso = (d: Date) => d.toISOString();
const ago = (days: number) => iso(zoned(zoneDay(-days), 10, 0));

const month = (d: Date) => new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(d);
/** The same date of the month `n` months earlier, kept inside every month. */
const monthsBefore = (d: Date, n: number) =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - n, Math.min(d.getUTCDate(), 28)));

/** The Secretary position's grants (`secretary` in backend/app/core/permissions.py). */
const SECRETARY_PERMISSIONS = [
  'users.view',
  'users.create',
  'users.view_contact',
  'users.update_positions',
  'members.view',
  'members.manage',
  'members.manage_id_cards',
  'members.check_in',
  'prospective_members.manage',
  'prospective_members.view_all',
  'members.assign_positions',
  'positions.view',
  'organization.view',
  'storefront.view',
  'storefront.order',
  'settings.view',
  'legal.propose',
  'settings.manage_contact_visibility',
  'meetings.view',
  'meetings.manage',
  'compliance.view',
  'compliance.manage',
  'training.view',
  'elections.view',
  'elections.manage',
  'events.view',
  'apparatus_events.signup',
  'events.manage',
  'apparatus_events.manage',
  'crr.record',
  'locations.view',
  'forms.view',
  'forms.manage',
  'minutes.view',
  'minutes.manage',
  'documents.view',
  'documents.manage',
  'apparatus.view',
  'facilities.view',
  'notifications.view',
  'reports.view',
  'reports.manage',
  'members.create',
];

// ── Modules ──────────────────────────────────────────────────────────────────

/**
 * ModuleSettings' defaults (backend/app/schemas/organization.py) with
 * Elections switched on, as GET /organization/modules reports a department
 * that has chosen its modules.
 */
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
  grants: false,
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

// ── Members ──────────────────────────────────────────────────────────────────

const ROLE_BASE = {
  organization_id: ORG,
  description: null,
  priority: 10,
  mirrors_rank: false,
  created_at: STAMP,
  updated_at: STAMP,
};
const MEMBER_ROLE = {
  ...ROLE_BASE,
  id: 'role-member',
  name: 'Member',
  slug: 'member',
  permissions: [] as string[],
  is_system: true,
  kind: 'system',
};
const office = (slug: string, name: string, priority: number, permissions: string[] = []) => ({
  ...ROLE_BASE,
  id: `role-${slug}`,
  name,
  slug,
  permissions,
  priority,
  is_system: true,
  kind: 'office',
});
const SECRETARY_ROLE = office('secretary', 'Secretary', 75, SECRETARY_PERMISSIONS);
const PRESIDENT_ROLE = office('president', 'President', 90);
const TREASURER_ROLE = office('treasurer', 'Treasurer', 80);
const ROLES = [MEMBER_ROLE, PRESIDENT_ROLE, TREASURER_ROLE, SECRETARY_ROLE];

const RANKS = [
  ['fire_chief', 'Fire Chief'],
  ['captain', 'Captain'],
  ['lieutenant', 'Lieutenant'],
  ['firefighter', 'Firefighter'],
  ['probationary_firefighter', 'Probationary Firefighter'],
].map(([code, name], i) => ({
  id: `rank-${code}`,
  organization_id: ORG,
  rank_code: code,
  display_name: name,
  description: null,
  sort_order: i,
  is_active: true,
  eligible_positions: null,
  default_permission_count: 0,
}));

const LOCATION = (id: string, name: string, address: string) => ({
  id,
  organization_id: ORG,
  name,
  address,
  city: 'Oakville',
  state: 'IL',
  zip: '60000',
  building: null,
  is_active: true,
  created_at: STAMP,
  updated_at: STAMP,
});
const HALL = LOCATION('loc-hall', 'Station 1 Meeting Hall', '100 Example Street');
const BAY = LOCATION('loc-bay', 'Station 2 Apparatus Bay', '250 Sample Road');

function member(
  n: number,
  id: string,
  first: string,
  last: string,
  rank: string,
  extra: { status?: string; cleared?: boolean; standing?: string; roles?: (typeof MEMBER_ROLE)[] } = {}
) {
  const standing = extra.standing ?? 'regular';
  return {
    id,
    organization_id: ORG,
    username: `${first}_${last}`.toLowerCase(),
    email: `${first}.${last}@example.com`.toLowerCase(),
    first_name: first,
    middle_name: null,
    last_name: last,
    preferred_name: null,
    full_name: `${first} ${last}`,
    display_name: `${first} ${last}`,
    membership_number: `OFD-${String(140 + n).padStart(4, '0')}`,
    phone: `555-01${String(10 + n).padStart(2, '0')}`,
    mobile: null,
    photo_url: null,
    status: extra.status ?? 'active',
    cleared_to_staff: extra.cleared ?? true,
    membership_type: standing === 'regular' ? 'active' : standing,
    member_class: 'operational',
    member_status: standing,
    compliance_exempt: false,
    hire_date: standing === 'probationary' ? dayKey(zoneDay(-150)) : `${2004 + n}-03-04`,
    rank,
    station: n % 2 ? 'Station 1' : 'Station 2',
    platoon: null,
    roles: [MEMBER_ROLE, ...(extra.roles ?? [])],
  };
}

const ROSTER = [
  member(1, 'u-brooks', 'Avery', 'Brooks', 'fire_chief'),
  member(2, ME, 'Alex', 'Tester', 'lieutenant', { roles: [SECRETARY_ROLE] }),
  member(3, 'u-smith', 'John', 'Smith', 'captain', { roles: [PRESIDENT_ROLE] }),
  member(4, 'u-smithers', 'Kara', 'Smithers', 'firefighter', { roles: [TREASURER_ROLE] }),
  member(5, 'u-park', 'Riley', 'Park', 'firefighter'),
  member(6, 'u-reyes', 'Jordan', 'Reyes', 'firefighter'),
  member(7, 'u-nguyen', 'Casey', 'Nguyen', 'probationary_firefighter', {
    status: 'probationary',
    standing: 'probationary',
  }),
  member(8, 'u-okafor', 'Sam', 'Okafor', 'firefighter', { cleared: false }),
  member(9, 'u-kim', 'Drew', 'Kim', 'captain', { status: 'dropped_voluntary', standing: 'life' }),
];
/** ACTIVE_ACCOUNT_STATUSES: active and probationary, as the dashboard counts them. */
const ACTIVE_COUNT = ROSTER.filter((m) => m.status === 'active' || m.status === 'probationary').length;
const nameOf = (id: string) => ROSTER.find((m) => m.id === id)?.full_name ?? '';
const countStatus = (status: string) => ROSTER.filter((m) => m.status === status).length;

/** As admin_hub_service builds the members summary: literal statuses, beside each other. */
const MEMBERS_HUB = {
  moduleKey: 'members',
  generatedAt: new Date().toISOString(),
  timezone: ZONE,
  metrics: [
    {
      key: 'active_members',
      label: 'Active',
      value: String(countStatus('active')),
      context: 'across 1 membership type',
      fixed: false,
    },
    {
      key: 'probationary_members',
      label: 'Probationary',
      value: String(countStatus('probationary')),
      context: 'still on probation',
      fixed: false,
    },
    {
      key: 'not_cleared_members',
      label: 'Not cleared',
      value: String(ROSTER.filter((m) => !m.cleared_to_staff).length),
      context: 'not cleared to staff',
      fixed: false,
    },
  ],
  // The members attention queue is screening, behind medical_screening.view.
  attention: [],
};

// ── Meetings and minutes ─────────────────────────────────────────────────────

const PLACE = HALL.name;
const CALLED_BY = 'Chief Avery Brooks';
const LAST_DAY = zoneDay(-6);
const PREV_DAY = monthsBefore(LAST_DAY, 1);
const OLDEST_DAY = monthsBefore(LAST_DAY, 2);
const title = (d: Date) => `Regular Business Meeting, ${month(d)}`;

const MEETING = { last: 'mtg-last', prev: 'mtg-prev', oldest: 'mtg-oldest' };
const MINUTES = { last: 'mn-last', prev: 'mn-prev', oldest: 'mn-oldest' };

function meetingRecord(id: string, day: Date, status: string, attendees: number, actionItems: number) {
  const created = iso(zoned(day, 21, 30));
  return {
    id,
    organization_id: ORG,
    title: title(day),
    meeting_type: 'business',
    meeting_date: dayKey(day),
    start_time: '19:00:00',
    end_time: null,
    location: PLACE,
    called_by: CALLED_BY,
    status,
    agenda: null,
    agenda_items: [],
    notes: null,
    motions: null,
    created_at: created,
    updated_at: created,
    created_by: ME,
    creator_name: 'Alex Tester',
    attendee_count: attendees,
    action_item_count: actionItems,
  };
}

// Adoption approves the meeting; circulating the minutes leaves it a draft.
const MEETINGS = [
  meetingRecord(MEETING.last, LAST_DAY, 'draft', 17, 0),
  meetingRecord(MEETING.prev, PREV_DAY, 'approved', 19, 1),
  meetingRecord(MEETING.oldest, OLDEST_DAY, 'approved', 16, 0),
];

function minutesItem(id: string, meetingId: string, day: Date, status: string, counts: [number, number, number]) {
  return {
    id,
    title: `Minutes: ${title(day)}`,
    meeting_type: 'business',
    meeting_date: iso(zoned(day, 19, 0)),
    status,
    location: PLACE,
    called_by: CALLED_BY,
    meeting_id: meetingId,
    motions_count: counts[0],
    action_items_count: counts[1],
    open_action_items: counts[2],
    created_at: iso(zoned(day, 21, 0)),
  };
}

const MINUTES_LIST = [
  minutesItem(MINUTES.last, MEETING.last, LAST_DAY, 'submitted', [2, 2, 2]),
  minutesItem(MINUTES.prev, MEETING.prev, PREV_DAY, 'approved', [3, 2, 1]),
  minutesItem(MINUTES.oldest, MEETING.oldest, OLDEST_DAY, 'approved', [1, 0, 0]),
];

// ── Action items, as GET /dashboard/action-items/page reports them ──────────

interface Item {
  id: string;
  source: 'meeting' | 'minutes';
  source_id: string;
  description: string;
  assignee_id: string | null;
  assignee_name: string | null;
  due_date: string | null;
  status: string;
  priority: string | null;
  completion_notes: string | null;
  source_title: string | null;
  carried_forward: boolean;
  created_at: string;
}

function item(
  id: string,
  source: 'meeting' | 'minutes',
  sourceId: string,
  description: string,
  assigneeId: string,
  due: number | null,
  status: string,
  priority: string | null
): Item {
  return {
    id,
    source,
    source_id: sourceId,
    description,
    assignee_id: assigneeId,
    assignee_name: nameOf(assigneeId),
    due_date: due === null ? null : dayKey(zoneDay(due)),
    status,
    priority,
    completion_notes: null,
    source_title: source === 'meeting' ? title(PREV_DAY) : null,
    carried_forward: false,
    created_at: source === 'meeting' ? iso(zoned(PREV_DAY, 21, 0)) : iso(zoned(LAST_DAY, 21, 0)),
  };
}

const ITEMS: Item[] = [
  item(
    'ai-fundraiser',
    'minutes',
    MINUTES.prev,
    'Report on the pancake breakfast fundraiser account.',
    'u-smithers',
    -12,
    'pending',
    'medium'
  ),
  item('ai-keys', 'minutes', MINUTES.prev, 'Collect the Station 2 key holder list.', 'u-park', -5, 'pending', 'low'),
  item(
    'ai-hose',
    'minutes',
    MINUTES.last,
    'Get three quotes for replacement hose and report at the next meeting.',
    'u-smith',
    6,
    'in_progress',
    'high'
  ),
  // Meeting items store priority as an integer; the endpoint sends it as "1".
  item('ai-banquet', 'meeting', MEETING.prev, 'Book the hall for the awards banquet.', 'u-brooks', 20, 'open', '1'),
  item('ai-phone', 'minutes', MINUTES.last, 'Update the member phone tree.', ME, null, 'pending', 'low'),
];

const isOpenItem = (i: Item) => !['completed', 'cancelled'].includes(i.status) && !i.carried_forward;
const isOverdue = (i: Item) => isOpenItem(i) && i.due_date !== null && i.due_date < TODAY;

function itemPage(params: URLSearchParams) {
  const source = params.get('source');
  const sourceId = params.get('source_id');
  const status = params.get('status_filter');
  const matched = ITEMS.filter(
    (i) =>
      (!source || i.source === source) &&
      (!sourceId || i.source_id === sourceId) &&
      (!status || i.status === status) &&
      (params.get('open_only') !== 'true' || isOpenItem(i)) &&
      (params.get('overdue') !== 'true' || isOverdue(i))
  ).sort((a, b) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999'));
  const limit = Number(params.get('limit') ?? 25);
  const offset = Number(params.get('offset') ?? 0);
  return {
    items: matched.slice(offset, offset + limit),
    total: matched.length,
    open_total: matched.filter(isOpenItem).length,
    overdue_total: matched.filter(isOverdue).length,
    limit,
    offset,
  };
}

const ASSIGNEES = ROSTER.filter((m) => m.status !== 'dropped_voluntary').map((m) => ({ id: m.id, name: m.full_name }));

// ── Events ───────────────────────────────────────────────────────────────────

const NEXT_DAY = zoneDay(24);
const NEXT_TITLE = `${month(NEXT_DAY)} Business Meeting`;

function eventItem(
  id: string,
  eventTitle: string,
  eventType: string,
  day: Date,
  hours: [number, number],
  location: string,
  extra: Record<string, unknown> = {}
) {
  return {
    id,
    title: eventTitle,
    event_type: eventType,
    start_datetime: iso(zoned(day, hours[0], 0)),
    end_datetime: iso(zoned(day, hours[1], 0)),
    location_name: location,
    requires_rsvp: false,
    is_mandatory: false,
    is_cancelled: false,
    is_draft: false,
    allowed_rsvp_statuses: ['going', 'not_going'],
    rsvp_count: 0,
    going_count: 0,
    ...extra,
  };
}

const UPCOMING = [
  eventItem('evt-drill', 'Hose and Ladder Drill', 'training', zoneDay(3), [19, 21], BAY.name, {
    requires_rsvp: true,
    rsvp_count: 14,
    going_count: 12,
  }),
  eventItem('evt-pancake', 'Pancake Breakfast', 'fundraiser', zoneDay(6), [8, 11], HALL.name),
  eventItem('evt-open-house', 'Station Open House', 'public_education', zoneDay(17), [10, 14], HALL.name),
  eventItem('evt-business', NEXT_TITLE, 'business_meeting', NEXT_DAY, [19, 21], HALL.name, {
    requires_rsvp: true,
    is_mandatory: true,
    rsvp_count: 16,
    going_count: 14,
    user_rsvp_status: 'going',
  }),
];

const EVENTS_HUB = {
  moduleKey: 'events',
  generatedAt: new Date().toISOString(),
  timezone: ZONE,
  metrics: [
    {
      key: 'upcoming_events',
      label: 'Upcoming',
      value: String(UPCOMING.length),
      context: 'in the next 30 days',
      fixed: false,
    },
    { key: 'rsvps_this_week', label: 'RSVPs this week', value: '12', context: '9 going', fixed: false },
    {
      key: 'check_ins_logged',
      label: 'Check-ins logged',
      value: '38',
      context: 'logged in the last 30 days',
      fixed: false,
    },
    { key: 'needs_attention', label: 'Needs attention', value: '1', context: 'oldest waiting 2 days', fixed: true },
  ],
  attention: [
    {
      key: 'pending_event_requests',
      title: '1 public event request awaiting a reply',
      detail: 'oldest waiting 2 days',
      actionLabel: 'Open requests',
      href: '/events/admin?tab=requests',
      severity: 'critical',
      count: 1,
      oldestAgeDays: 2,
    },
  ],
};

// ── Dashboard ────────────────────────────────────────────────────────────────

const PULSE_IDS = [
  'dues',
  'cash_flow',
  'budget_threshold',
  'grant_deadlines',
  'application_stages',
  'campaign_progress',
  'community_engagement',
  'public_requests',
];

/** As get_operations_dashboard builds it for the Secretary's grants. */
function operations() {
  const minutesOverdue = ITEMS.filter((i) => i.source === 'minutes' && isOverdue(i));
  const oldest = minutesOverdue.map((i) => i.due_date ?? TODAY).sort()[0];
  const ageDays = oldest ? Math.round((Date.parse(TODAY) - Date.parse(oldest)) / 86_400_000) : null;
  return {
    generated_at: new Date().toISOString(),
    timezone: ZONE,
    sections: [
      {
        key: 'critical_exceptions',
        title: 'Critical exceptions',
        items: [
          {
            key: 'overdue_action_items',
            label: 'Overdue action items',
            severity: 'ok',
            count: 0,
            oldest_age_days: null,
            most_urgent: null,
            href: '/action-items?source=meeting&status=overdue',
          },
          {
            key: 'minutes_action_items',
            label: 'Minutes action items',
            severity: minutesOverdue.length ? 'critical' : 'ok',
            count: minutesOverdue.length,
            oldest_age_days: ageDays,
            most_urgent: minutesOverdue.length ? 'Oldest overdue minutes action item' : null,
            href: '/action-items?source=minutes&status=overdue',
          },
        ],
      },
      {
        key: 'membership_health',
        title: 'Membership health',
        items: [
          {
            key: 'active_members',
            label: 'Active members',
            severity: 'info',
            count: ACTIVE_COUNT,
            oldest_age_days: null,
            most_urgent: null,
            href: '/members?status=active',
          },
        ],
      },
      {
        key: 'upcoming_command_dates',
        title: 'Upcoming command dates',
        items: [
          {
            key: 'command_dates',
            label: 'Next 30 days',
            severity: 'info',
            count: UPCOMING.length,
            oldest_age_days: null,
            // The server sends the first event's local date as isoformat().
            most_urgent: dayKey(zoneDay(3)),
            href: '/events?range=next-30-days',
          },
        ],
      },
    ],
  };
}

/**
 * GET /dashboard/work for the Secretary. Without it the shared default answers,
 * which is another member's work under another member's positions.
 */
function secretaryWork() {
  const waiting = operations().sections[0]?.items.find((i) => i.key === 'minutes_action_items');
  const overdue = waiting?.count ?? 0;
  const urgent = { severity: 'critical' } as const;
  return dashboardWork(
    ['Secretary'],
    ['events', 'members'],
    [
      ...(waiting && overdue
        ? [
            workRow(
              waiting.key,
              'events',
              overdue,
              overdue === 1 ? 'minutes action item overdue' : 'minutes action items overdue',
              'Review items',
              waiting.href,
              { ...urgent, detail: `Oldest has waited ${String(waiting.oldest_age_days)} days` }
            ),
          ]
        : []),
      workRow(
        'events:pending_event_requests',
        'events',
        1,
        'public event request awaiting a reply',
        'Open requests',
        '/events/admin?tab=requests',
        { ...urgent, detail: EVENTS_HUB.attention[0]?.detail ?? '' }
      ),
    ]
  );
}

// ── Elections ────────────────────────────────────────────────────────────────

const ATTEND_3_OF_6 = { mode: 'count', min_meetings: 3, of_last_meetings: 6, meeting_types: null };

/** Version 2 rules, a row per member type, as get_election_settings returns them. */
const VOTER_RULES = {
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
    rules: VOTER_RULES,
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

const ANNUAL_DAY = zoneDay(38);
const SPECIAL_DAY = zoneDay(-35);
const ANNUAL_TITLE = `${ANNUAL_DAY.getUTCFullYear()} Annual Meeting Election`;

/** ElectionListResponse rows (backend/app/schemas/election.py). */
const ELECTIONS = [
  {
    id: 'el-annual',
    title: ANNUAL_TITLE,
    election_type: 'officer',
    start_date: iso(zoned(ANNUAL_DAY, 19, 30)),
    end_date: iso(zoned(ANNUAL_DAY, 21, 0)),
    closed_at: null,
    status: 'draft',
    positions: ['President', 'Treasurer', 'Secretary'],
    total_votes: 0,
    meeting_id: null,
    meeting_title: null,
    meeting_date: null,
    is_runoff: false,
    parent_election_id: null,
    runoff_round: 0,
    enable_runoffs: false,
  },
  {
    id: 'el-special',
    title: 'Special Meeting Election: Lieutenant',
    election_type: 'officer',
    start_date: iso(zoned(SPECIAL_DAY, 19, 30)),
    end_date: iso(zoned(SPECIAL_DAY, 23, 0)),
    // Closed at the end of the meeting, before its scheduled end.
    closed_at: iso(zoned(SPECIAL_DAY, 20, 40)),
    status: 'closed',
    positions: ['Lieutenant'],
    total_votes: 9,
    meeting_id: null,
    meeting_title: null,
    meeting_date: null,
    is_runoff: false,
    parent_election_id: null,
    runoff_round: 0,
    enable_runoffs: false,
  },
];

// ── Forms ────────────────────────────────────────────────────────────────────

function form(id: string, name: string, description: string, category: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    organization_id: ORG,
    name,
    description,
    category,
    status: 'published',
    allow_multiple_submissions: true,
    require_authentication: true,
    notify_on_submission: true,
    notification_emails: null,
    is_public: false,
    allow_embed: false,
    public_slug: null,
    integration_type: null,
    version: 1,
    is_template: false,
    field_count: 0,
    submission_count: 0,
    created_at: STAMP,
    updated_at: STAMP,
    published_at: STAMP,
    created_by: ME,
    ...extra,
  };
}

const FORMS = [
  form('form-records', 'Records Request', 'Ask the secretary for a copy of a department record.', 'administration', {
    field_count: 2,
    submission_count: 3,
  }),
  form(
    'form-inspection',
    'Apparatus Inspection Checklist',
    'Daily walk-around check for each apparatus.',
    'operations',
    { field_count: 14, submission_count: 41 }
  ),
  form('form-hall', 'Hall Rental Request', 'Book the meeting hall for a member event.', 'administration', {
    field_count: 6,
    submission_count: 2,
  }),
];

// ── Documents ────────────────────────────────────────────────────────────────

const FOLDER_ROWS: [string, string, string, number][] = [
  ['f-minutes', 'Meeting Minutes', 'Published meeting minutes', 2],
  ['f-sop', 'SOPs & Procedures', 'Standard Operating Procedures', 14],
  ['f-policy', 'Policies', 'Department policies and guidelines', 11],
  ['f-forms', 'Forms & Templates', 'Blank forms and document templates', 9],
  ['f-reports', 'Reports', 'Monthly, quarterly, and annual reports', 6],
  ['f-training', 'Training Materials', 'Training manuals and reference materials', 22],
];

const FOLDERS = FOLDER_ROWS.map(([id, name, description, count]) => ({
  id,
  organization_id: ORG,
  name,
  description,
  parent_id: null,
  document_count: count,
  color: '',
  visibility: 'organization',
  allowed_roles: null,
  is_system: true,
  created_at: ago(700),
  updated_at: ago(10),
}));

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  // ── The sidebar's own reads, so the menu is the same on every run ──
  await page.route('**/api/v1/organization/modules', (route) => json(route, MODULES));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/prospective-members/my-applicants**', (route) => json(route, []));

  // ── Dashboard (the Personal tab's reads too: it loads behind My Department) ──
  await page.route('**/api/v1/dashboard/pulse-layout', (route) =>
    json(route, {
      layout: { period: null, cards: PULSE_IDS.map((id) => ({ id, visible: true, title: null })) },
      personal: false,
      organization_default: false,
      personal_layout: null,
    })
  );
  // finance.manage and fundraising.view are not the Secretary's, so only the
  // community block comes back (get_main_dashboard_widgets).
  await page.route('**/api/v1/dashboard/widgets**', (route) =>
    json(route, {
      period: 'month',
      period_label: 'This month',
      finance: null,
      fundraising: null,
      community: { public_events: 2, member_attendees: 31, external_attendees: 140, pending_public_requests: 1 },
    })
  );
  await page.route('**/api/v1/dashboard/work', (route) => json(route, secretaryWork()));
  await page.route('**/api/v1/dashboard/operations**', (route) => json(route, operations()));
  await page.route('**/api/v1/dashboard/action-items/page**', (route) =>
    json(route, itemPage(new URL(route.request().url()).searchParams))
  );
  await page.route('**/api/v1/messages/inbox**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return json(route, path.endsWith('/unread-count') ? { unread_count: 0 } : []);
  });
  await page.route('**/api/v1/notifications/my?**', (route) => json(route, { logs: [], total: 0, skip: 0, limit: 10 }));
  await page.route('**/api/v1/notifications/my/unread-count**', (route) => json(route, { unread_count: 0 }));
  await page.route('**/api/v1/notifications/my/unread-by-category**', (route) => json(route, { categories: {} }));
  await page.route('**/api/v1/training/module-config/my-training**', (route) =>
    json(route, { hours_summary: { hours_this_month: 0, total_hours: 0 }, certifications: [] })
  );
  await page.route('**/api/v1/medical-screening/compliance/me**', (route) =>
    json(route, { total_requirements: 0, non_compliant_count: 0, days_until_next_expiration: null })
  );
  await page.route('**/api/v1/prospective-members/my-sign-offs**', (route) => json(route, []));
  await page.route('**/api/v1/training/programs/enrollments/me**', (route) => json(route, []));
  await page.route(`**/api/v1/inventory/users/${ME}/inventory**`, (route) =>
    json(route, { permanent_assignments: [], issued_items: [], active_checkouts: [] })
  );

  // ── Members ──
  await page.route(
    (url) => url.pathname === '/api/v1/users' || url.pathname.startsWith('/api/v1/users/'),
    (route) => {
      const path = new URL(route.request().url()).pathname.replace(/^\/api\/v1\/users\/?/, '');
      if (path === '' || path === 'with-roles') return json(route, ROSTER);
      if (path === 'contact-info-enabled') {
        return json(route, { enabled: false, show_email: false, show_phone: false, show_mobile: false });
      }
      if (path === 'membership-tiers/names') return json(route, { tiers: [] });
      // The sidebar: no leave requests taken, nobody reports to the secretary.
      if (path === 'leave-requests/summary') {
        return json(route, { requests_enabled: false, to_decide: 0, waiting_on_me: 0 });
      }
      if (path === 'me/crew') return json(route, { members: [] });
      return route.fallback();
    }
  );
  await page.route(
    (url) => url.pathname === '/api/v1/roles',
    (route) => json(route, ROLES)
  );
  await page.route(
    (url) => url.pathname === '/api/v1/operational-ranks',
    (route) => json(route, RANKS)
  );
  await page.route('**/api/v1/admin-hub/members/summary**', (route) => json(route, MEMBERS_HUB));

  // ── Meetings and minutes ──
  await page.route(
    (url) => url.pathname === '/api/v1/meetings',
    (route) => json(route, { meetings: MEETINGS, total: MEETINGS.length, skip: 0, limit: 50 })
  );
  await page.route('**/api/v1/meetings/stats/summary**', (route) =>
    json(route, {
      total_meetings: MEETINGS.length,
      meetings_this_month: MEETINGS.filter((m) => m.meeting_date.slice(0, 7) === TODAY.slice(0, 7)).length,
      open_action_items: ITEMS.filter((i) => i.source === 'meeting' && isOpenItem(i)).length,
      pending_approval: 0,
    })
  );
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/minutes-records'),
    (route) => {
      const path = new URL(route.request().url()).pathname.replace('/api/v1/minutes-records', '');
      if (path === '') return json(route, MINUTES_LIST);
      if (path === '/stats') {
        return json(route, {
          total: MINUTES_LIST.length,
          this_month: MINUTES_LIST.filter((m) => m.meeting_date.slice(0, 7) === TODAY.slice(0, 7)).length,
          open_action_items: ITEMS.filter((i) => i.source === 'minutes' && isOpenItem(i)).length,
          pending_approval: MINUTES_LIST.filter((m) => m.status === 'submitted').length,
        });
      }
      if (path === '/action-items/mine') return json(route, []);
      if (path === '/action-item-assignees') return json(route, ASSIGNEES);
      return json(route, { detail: 'Not expected in this capture' }, 400);
    }
  );

  // ── Events ──
  await page.route(
    (url) => url.pathname === '/api/v1/events' || url.pathname.startsWith('/api/v1/events/'),
    (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname.replace(/^\/api\/v1\/events\/?/, '');
      if (path === '') return json(route, url.searchParams.has('end_before') ? [] : UPCOMING);
      if (path === 'missed-mandatory' || path === 'templates') return json(route, []);
      if (path === 'visible-event-types') {
        return json(route, {
          visible_event_types: [
            'business_meeting',
            'public_education',
            'training',
            'social',
            'fundraiser',
            'ceremony',
            'recruitment',
            'other',
          ],
          custom_event_categories: [],
          visible_custom_categories: [],
          membership_types: [
            { value: 'active', label: 'Active' },
            { value: 'probationary', label: 'Probationary' },
          ],
        });
      }
      return route.fallback();
    }
  );
  await page.route('**/api/v1/locations**', (route) => json(route, [HALL, BAY]));
  await page.route('**/api/v1/admin-hub/events/summary**', (route) => json(route, EVENTS_HUB));
  await page.route('**/api/v1/nfc-activity/event-taps**', (route) => json(route, { items: [], total: 0 }));

  // ── Elections ──
  await page.route(
    (url) => url.pathname === '/api/v1/elections' || url.pathname === '/api/v1/elections/settings',
    (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/settings')) return json(route, ELECTION_SETTINGS);
      const status = url.searchParams.get('status_filter');
      return json(
        route,
        ELECTIONS.filter((e) => !status || e.status === status)
      );
    }
  );

  // ── Forms ──
  await page.route(
    (url) => url.pathname === '/api/v1/organization/settings',
    (route) =>
      json(route, {
        contact_info_visibility: { enabled: false, show_email: false, show_phone: false, show_mobile: false },
        forms: { embed_allowed_origins: [] },
      })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/forms' || url.pathname === '/api/v1/forms/summary',
    (route) => {
      if (new URL(route.request().url()).pathname.endsWith('/summary')) {
        return json(route, {
          total_forms: FORMS.length,
          published_forms: FORMS.length,
          draft_forms: 0,
          total_submissions: FORMS.reduce((sum, f) => sum + f.submission_count, 0),
          submissions_this_month: 12,
          public_forms: 0,
        });
      }
      return json(route, { forms: FORMS, total: FORMS.length, skip: 0, limit: 50 });
    }
  );

  // ── Documents ──
  await page.route('**/api/v1/documents/stats/summary**', (route) =>
    json(route, {
      total_documents: FOLDERS.reduce((sum, f) => sum + f.document_count, 0),
      total_folders: FOLDERS.length,
      total_size_bytes: 312_000_000,
      documents_this_month: 1,
    })
  );
  await page.route('**/api/v1/documents/folders**', (route) => {
    const parent = new URL(route.request().url()).searchParams.get('parent_id');
    const list = parent ? [] : FOLDERS;
    return json(route, { folders: list, total: list.length, skip: 0, limit: 12 });
  });
  await page.route(
    (url) => url.pathname === '/api/v1/documents',
    (route) => json(route, { documents: [], total: 0, skip: 0, limit: 50 })
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 07-secretary-00-intro', async ({ page }) => {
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
  // Exactly the Secretary position: the tour shows what it opens, and no more.
  await signIn(page, { permissions: SECRETARY_PERMISSIONS });
  await mock(page);
  await page.goto('/dashboard?tab=department');

  const main = page.getByRole('main');
  const nav = page.getByRole('navigation', { name: 'Side navigation' });
  const section = (key: string) => main.locator(`section[aria-labelledby="operations-${key}"]`);
  const navButton = (name: string) => menuEntry(nav, { name, exact: true });
  // A group's header carries aria-controls naming its submenu (submenuId in
  // SideNavigation.tsx); the top-level Members link, which shares the
  // administration group's label, carries none.
  const group = (id: string) => nav.locator(`button[aria-controls="submenu-${id}"]`);
  /** Open a group, tapping its header only when it says it is shut. */
  const openGroup = async (id: string) => {
    const header = group(id);
    await header.waitFor();
    if ((await header.getAttribute('aria-expanded')) !== 'true') await tap(page, header);
    await expect(header).toHaveAttribute('aria-expanded', 'true');
  };
  const go = async (target: Locator, url: RegExp, ready: Locator) => {
    await tap(page, target);
    await page.waitForURL(url);
    await ready.waitFor({ timeout: 15_000 });
    await settle(page);
  };

  await main.getByRole('heading', { name: 'Your work as Secretary' }).waitFor({ timeout: 15_000 });
  await section('upcoming_command_dates').waitFor();
  await settle(page);

  await recordShots(page, '07-secretary-00-intro', async (shot) => {
    await shot('hook', async () => {
      const tabs = page.getByRole('tablist', { name: 'Dashboard view' });
      await expect(tabs.getByRole('tab', { name: 'My Department' })).toHaveAttribute('aria-selected', 'true');
      await expect(section('membership_health')).toContainText(String(ACTIVE_COUNT));
      await page.waitForTimeout(1500);
      const work = main.getByRole('region', { name: 'Your work as Secretary' });
      await expect(work.getByText(/minutes action items overdue/)).toBeVisible();
      await expect(work.getByText('1 public event request awaiting a reply')).toBeVisible();
      await centre(page, work);
    });

    await shot('sidebar', async () => {
      // Everything the Secretary's grants open under Administration, and
      // nothing that needs settings.manage or another officer's grant.
      await centre(page, nav.getByText('Administration', { exact: true }));
      for (const id of ['Members', 'Forms-Comms']) await expect(group(id)).toBeVisible();
      await expect(navButton('Events Administration')).toBeVisible();
      await expect(navButton('Reports')).toBeVisible();
      for (const absent of ['Department Setup', 'Scheduling Administration', 'Training Administration']) {
        await expect(navButton(absent)).toHaveCount(0);
      }
      await page.waitForTimeout(900);
    });

    await shot('roster', async () => {
      await openGroup('Members');
      for (const name of ['Prospective Members', 'Scan Member ID', 'Waivers']) {
        await expect(navButton(name)).toBeVisible();
      }
      const table = main.getByRole('table', { name: 'Members and their positions' });
      await go(navButton('Members Administration'), /\/members\/admin$/, table);
      await expect(page.getByRole('heading', { name: 'Members Administration' })).toBeVisible();
      await expect(main.getByRole('button', { name: 'Add Member' }).first()).toBeVisible();
      await expect(table.getByRole('button', { name: 'Manage positions for Alex Tester' })).toBeVisible();
      await expect(
        table.getByRole('button', { name: 'Remove Secretary position from Alex Tester', exact: true })
      ).toBeAttached();
      await page.waitForTimeout(600);
      await centre(page, navButton('Waivers'));
    });

    await shot('events', async () => {
      const attention = main.getByRole('button', { name: '1 needs attention' });
      await go(navButton('Events Administration'), /\/events\/admin$/, attention);
      await expect(page.getByRole('heading', { name: 'Events Administration' })).toBeVisible();
      await tap(page, attention);
      await expect(page.getByText('1 public event request awaiting a reply')).toBeVisible();
      await page.waitForTimeout(600);
    });

    await shot('minutes', async () => {
      await openGroup('Governance');
      await go(navButton('Minutes'), /\/minutes$/, main.getByRole('heading', { name: title(LAST_DAY), level: 3 }));
      await expect(main.getByRole('heading', { name: 'Meeting Minutes', level: 1, exact: true })).toBeVisible();
      await expect(main.getByRole('button', { name: 'Record Minutes' }).first()).toBeVisible();
      await expect(main.getByText('Pending Approval', { exact: true }).locator('..')).toContainText('1');
      await expect(navButton('Action Items')).toBeVisible();
    });

    await shot('elections', async () => {
      await openGroup('Governance');
      const annual = main.getByRole('link', { name: new RegExp(ANNUAL_TITLE) });
      await go(navButton('Elections'), /\/elections$/, annual);
      await expect(main.getByRole('heading', { name: 'Elections', level: 1 })).toBeVisible();
      await expect(main.getByText('Create elections, send ballots and publish results')).toBeVisible();
      await expect(main.getByRole('button', { name: 'Create Election' })).toBeVisible();
      await expect(main.getByRole('link', { name: /Special Meeting Election: Lieutenant/ })).toContainText('9 votes');
      await page.waitForTimeout(600);
    });

    await shot('documents', async () => {
      await go(navButton('Documents'), /\/documents$/, main.getByRole('button', { name: /^Meeting Minutes/ }));
      await expect(main.getByRole('heading', { name: 'Documents & Files', level: 1 })).toBeVisible();
      for (const name of ['SOPs & Procedures', 'Policies']) {
        await expect(main.getByRole('button', { name: new RegExp(`^${name}`) })).toBeVisible();
      }
    });

    await shot('forms', async () => {
      await openGroup('Forms-Comms');
      await go(
        navButton('Forms'),
        /\/forms$/,
        main.getByRole('heading', { name: 'Records Request', level: 3, exact: true })
      );
      await expect(
        main.getByRole('heading', { name: 'Apparatus Inspection Checklist', level: 3, exact: true })
      ).toBeVisible();
    });

    await shot('grants', async () => {
      // Forms & Comms holds only what the position opens: no Email Templates
      // (settings.manage), Suggestion Boxes (suggestions.manage) or
      // Department Messages (notifications.manage); and only the secretary's
      // own log, My Admin Hours, appears, not the Admin Hours approval page.
      await openGroup('Forms-Comms');
      await expect(navButton('Photo Use Consent')).toBeVisible();
      for (const absent of ['Email Templates', 'Suggestion Boxes', 'Department Messages', 'Member Emails & Texts']) {
        await expect(navButton(absent)).toHaveCount(0);
      }
      await expect(navButton('Admin Hours')).toHaveCount(0);
      await expect(navButton('My Admin Hours')).toHaveCount(1);
      await centre(page, group('Forms-Comms'));
      await page.waitForTimeout(1500);
      await centre(page, navButton('My Admin Hours'));
    });

    await shot('ahead', async () => {
      await openGroup('Governance');
      await go(navButton('Minutes'), /\/minutes$/, main.getByRole('heading', { name: title(LAST_DAY), level: 3 }));
      await page.waitForTimeout(900);
    });
  });
});
