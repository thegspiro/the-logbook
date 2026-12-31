import { expect, test, type Locator, type Page } from '@playwright/test';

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
import { attentionButton, openAttention } from '../../lib/adminHub';
import { dashboardWork, workRow } from '../../lib/dashboardWork';
import { menuEntry } from '../../lib/sideMenu';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Secretary & Administrative Officer, Chapter 8 — "The Secretary's Weekly
 * Workflow", on a landscape tablet. An overview: each stop is a brief callback
 * to a chapter that films it in depth.
 *
 * Signed in with exactly the Secretary position's grants, the dashboard opens
 * on My Department, whose "Your work as Secretary" lists two overdue minutes
 * action items and a public request. The overdue row opens Action Items on those two;
 * Mark complete on Riley Park's is asserted to PUT `{status: 'completed'}` to
 * its minutes, and Open then lists everything still to do. Events
 * then shows the coming business meeting. Minutes
 * shows last meeting's minutes circulated for review (Pending Approval 1) and
 * the one before adopted.
 *
 * Then the weekly stops — the roster filtered to active members, Events Administration's Needs attention, a department-built
 * Records Request form's submissions, and the suggestion Review tab — and the
 * monthly and yearly ones: the Meeting Minutes folder in Documents and the
 * Meeting Attendance dashboard over three, then twelve, months.
 *
 * The dashboard, dashboard-widget, minutes, meetings, forms, documents and
 * user schemas serialize snake_case; the suggestion and admin-hub schemas
 * camelCase. Every name and number is invented and emails are at example.com.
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

// ── Members ──────────────────────────────────────────────────────────────────

const MEMBER_ROLE = {
  id: 'role-member',
  organization_id: ORG,
  name: 'Member',
  slug: 'member',
  description: null,
  permissions: [],
  priority: 10,
  mirrors_rank: false,
  is_system: true,
  kind: 'system',
  created_at: STAMP,
  updated_at: STAMP,
};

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
  status = 'active',
  standing = 'regular'
) {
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
    status,
    membership_type: standing === 'regular' ? 'active' : standing,
    member_class: 'operational',
    member_status: standing,
    compliance_exempt: false,
    hire_date: standing === 'probationary' ? dayKey(zoneDay(-150)) : `${2004 + n}-03-04`,
    rank,
    station: n % 2 ? 'Station 1' : 'Station 2',
    platoon: null,
    roles: [MEMBER_ROLE],
  };
}

const ROSTER = [
  member(1, 'u-brooks', 'Avery', 'Brooks', 'fire_chief'),
  member(2, ME, 'Alex', 'Tester', 'lieutenant'),
  member(3, 'u-smith', 'John', 'Smith', 'captain'),
  member(4, 'u-smithers', 'Kara', 'Smithers', 'firefighter'),
  member(5, 'u-park', 'Riley', 'Park', 'firefighter'),
  member(6, 'u-reyes', 'Jordan', 'Reyes', 'firefighter'),
  member(7, 'u-nguyen', 'Casey', 'Nguyen', 'probationary_firefighter', 'probationary', 'probationary'),
  // On leave: an active account that is not cleared to staff.
  { ...member(8, 'u-okafor', 'Sam', 'Okafor', 'firefighter'), cleared_to_staff: false },
  member(9, 'u-kim', 'Drew', 'Kim', 'captain', 'dropped_voluntary', 'life'),
];
/** ACTIVE_ACCOUNT_STATUSES: active and probationary, as the dashboard counts them. */
const nameOf = (id: string) => ROSTER.find((m) => m.id === id)?.full_name ?? '';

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

const FUNDRAISER = 'Report on the pancake breakfast fundraiser account.';
const KEYS = 'Collect the Station 2 key holder list.';
const ITEMS: Item[] = [
  item('ai-fundraiser', 'minutes', MINUTES.prev, FUNDRAISER, 'u-smithers', -12, 'pending', 'medium'),
  item('ai-keys', 'minutes', MINUTES.prev, KEYS, 'u-park', -5, 'pending', 'low'),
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

const PULSE_IDS = ['dues', 'budget_threshold', 'grant_deadlines', 'campaign_progress', 'public_requests'];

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
    ],
  };
}

/** GET /dashboard/work for the Secretary: events and minutes lead, then members. */
function secretaryWork() {
  const waiting = operations().sections[0]?.items.find((i) => i.key === 'minutes_action_items');
  const overdue = waiting?.count ?? 0;
  const urgent = { severity: 'critical' } as const;
  const [request] = EVENTS_HUB.attention;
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
              {
                ...urgent,
                detail: `Oldest has waited ${String(waiting.oldest_age_days)} days`,
              }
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
        { ...urgent, detail: request?.detail ?? '' }
      ),
    ]
  );
}

// ── Forms ────────────────────────────────────────────────────────────────────

const RECORDS = 'form-records';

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

function field(id: string, label: string, type: string, order: number, extra: Record<string, unknown> = {}) {
  return {
    id,
    form_id: RECORDS,
    label,
    field_type: type,
    placeholder: null,
    help_text: null,
    default_value: null,
    required: false,
    min_length: null,
    max_length: null,
    min_value: null,
    max_value: null,
    validation_pattern: null,
    options: null,
    condition_field_id: null,
    condition_operator: null,
    condition_value: null,
    sort_order: order,
    width: 'full',
    is_sensitive: false,
    applicant_field: null,
    created_at: STAMP,
    updated_at: STAMP,
    ...extra,
  };
}

const FIELDS = [
  field('fld-need', 'What do you need?', 'select', 0, {
    required: true,
    options: [
      { value: 'minutes', label: 'A copy of meeting minutes' },
      { value: 'attendance', label: 'An attendance letter' },
      { value: 'membership', label: 'Proof of membership' },
    ],
  }),
  field('fld-details', 'Details', 'textarea', 1),
];

function submission(n: number, userId: string, need: string, details: string, daysAgo: number) {
  const at = iso(zoned(zoneDay(-daysAgo), 18, 10 + n * 7));
  const m = ROSTER.find((r) => r.id === userId);
  return {
    id: `sub-${n}`,
    organization_id: ORG,
    form_id: RECORDS,
    submitted_by: userId,
    submitted_at: at,
    data: { 'fld-need': need, 'fld-details': details },
    submitter_name: m?.full_name ?? '',
    submitter_email: m?.email ?? '',
    is_public_submission: false,
    integration_processed: false,
    integration_result: null,
    created_at: at,
    sensitive_answers: null,
    sensitive_withheld: false,
  };
}

const SUBMISSIONS = [
  submission(1, 'u-reyes', 'attendance', 'For my employer, covering this year.', 1),
  submission(2, 'u-nguyen', 'membership', 'Needed for a college scholarship application.', 3),
  submission(3, 'u-smithers', 'minutes', `The ${month(PREV_DAY)} minutes, for the fundraiser report.`, 6),
];

const FORMS = [
  form(RECORDS, 'Records Request', 'Ask the secretary for a copy of a department record.', 'administration', {
    field_count: FIELDS.length,
    submission_count: SUBMISSIONS.length,
  }),
  form(
    'form-inspection',
    'Apparatus Inspection Checklist',
    'Daily walk-around check for each apparatus.',
    'operations',
    {
      submission_count: 41,
    }
  ),
  form('form-hall', 'Hall Rental Request', 'Book the meeting hall for a member event.', 'administration', {
    submission_count: 2,
  }),
];

// ── Suggestions (camelCase) ──────────────────────────────────────────────────

const STATION_BOX = {
  id: 'box-station',
  name: 'Station concerns',
  description: 'Something at the station worrying you? No name is ever recorded. Read by the Secretary.',
  anonymityMode: 'required',
  followUpEnabled: true,
  publicBoardEnabled: false,
  intakeQuestions: [],
};
const WISH_BOX = {
  ...STATION_BOX,
  id: 'box-apparatus',
  name: 'Apparatus wish list',
  description: 'Equipment you would like on the trucks. Every request carries your name.',
  anonymityMode: 'disabled',
  followUpEnabled: false,
};

function suggestion(
  id: string,
  box: typeof STATION_BOX,
  suggestionTitle: string,
  author: string | null,
  disposition: string,
  age: number
) {
  return {
    id,
    boxId: box.id,
    boxName: box.name,
    title: suggestionTitle,
    isAnonymous: author === null,
    submitterName: author,
    disposition,
    messageCount: 0,
    attachmentCount: 0,
    createdAt: ago(age),
    timestampPrecision: author === null ? 'day' : 'exact',
  };
}

const QUEUE = [
  suggestion('sg-lockers', STATION_BOX, 'Turnout lockers are too close to the exhaust', null, 'new', 1),
  suggestion('sg-camera', WISH_BOX, 'Second thermal imaging camera for Engine 2', 'Kara Smithers', 'under_review', 8),
];

// ── Documents ────────────────────────────────────────────────────────────────

const FOLDER_ROWS: [string, string, string, number][] = [
  ['f-minutes', 'Meeting Minutes', 'Published meeting minutes', 0],
  ['f-sop', 'SOPs & Procedures', 'Standard Operating Procedures', 14],
  ['f-policy', 'Policies', 'Department policies and guidelines', 11],
  ['f-forms', 'Forms & Templates', 'Blank forms and document templates', 9],
  ['f-reports', 'Reports', 'Monthly, quarterly, and annual reports', 6],
  ['f-training', 'Training Materials', 'Training manuals and reference materials', 22],
];

/** Minutes are published the morning after the meeting that adopted them. */
function minutesDocument(id: string, meetingDay: Date, publishedDay: Date) {
  const at = iso(zoned(publishedDay, 9, 0));
  return {
    id,
    organization_id: ORG,
    folder_id: 'f-minutes',
    name: `Minutes: ${title(meetingDay)}`,
    description: `Meeting minutes from ${dayKey(meetingDay)}`,
    file_name: null,
    file_size: 9_400,
    file_type: 'text/html',
    has_file: true,
    status: 'active',
    version: 1,
    tags: 'meeting-minutes,business',
    created_at: at,
    updated_at: at,
    uploaded_by: ME,
    uploader_name: 'Alex Tester',
    folder_name: 'Meeting Minutes',
    under_correction_since: null,
    source_type: 'meeting_minutes',
  };
}

const nextMorning = (d: Date) => new Date(d.getTime() + 86_400_000);
const MINUTES_DOCS = [
  minutesDocument('doc-prev', PREV_DAY, nextMorning(LAST_DAY)),
  minutesDocument('doc-oldest', OLDEST_DAY, nextMorning(PREV_DAY)),
];

const FOLDERS = FOLDER_ROWS.map(([id, name, description, count]) => ({
  id,
  organization_id: ORG,
  name,
  description,
  parent_id: null,
  document_count: id === 'f-minutes' ? MINUTES_DOCS.length : count,
  color: '',
  visibility: 'organization',
  allowed_roles: null,
  is_system: true,
  created_at: ago(700),
  updated_at: ago(10),
}));

// ── Meeting attendance ───────────────────────────────────────────────────────

const ATTENDANCE_ROWS: [string, number, number, number, number, string | null][] = [
  // id, attended, waived, on leave, absent, voting refusal
  ['u-brooks', 12, 0, 0, 0, null],
  [ME, 12, 0, 0, 0, null],
  ['u-smith', 11, 1, 0, 0, null],
  ['u-smithers', 10, 1, 0, 1, null],
  ['u-park', 9, 0, 0, 3, null],
  ['u-reyes', 5, 0, 0, 7, 'Meeting attendance is 41.7% over the last 12 months; 50% required to vote'],
  ['u-nguyen', 4, 0, 0, 1, "Membership tier 'Probationary' is not eligible to vote"],
  ['u-okafor', 6, 0, 5, 1, null],
];

function attendance(periodMonths: number) {
  // Three months is the last quarter of the year, read off the same rows.
  const scale = periodMonths >= 12 ? 1 : 0.25;
  const members = ATTENDANCE_ROWS.map(([id, attended, waived, leave, absent, refusal]) => {
    const m = ROSTER.find((r) => r.id === id);
    const a = Math.round(attended * scale);
    const w = Math.round(waived * scale);
    const l = Math.round(leave * scale);
    const x = Math.round(absent * scale);
    const eligible = a + x;
    return {
      user_id: id,
      name: m?.full_name ?? '',
      membership_tier: m?.member_status ?? 'regular',
      tier_name: m?.member_status === 'probationary' ? 'Probationary' : 'Regular',
      hire_date: m?.hire_date ?? null,
      attendance_pct: eligible ? Math.round((a / eligible) * 1000) / 10 : 0,
      meetings_attended: a,
      meetings_waived: w,
      meetings_on_leave: l,
      meetings_absent: x,
      total_meetings: eligible + w + l,
      eligible_meetings: eligible,
      voting_eligible: refusal === null,
      voting_blocked_reason: refusal,
    };
  });
  const avg = Math.round((members.reduce((s, m) => s + m.attendance_pct, 0) / members.length) * 10) / 10;
  return {
    generated_at: new Date().toISOString(),
    period_months: periodMonths,
    meeting_type_filter: null,
    total_meetings_in_period: periodMonths >= 12 ? 12 : 3,
    members,
    summary: {
      total_members: members.length,
      avg_attendance_pct: avg,
      voting_eligible_count: members.filter((m) => m.voting_eligible).length,
      voting_blocked_by_attendance: members.filter((m) => m.voting_blocked_reason?.startsWith('Meeting attendance is'))
        .length,
    },
  };
}

const state = {
  completed: [] as { path: string; body: unknown }[],
  periods: [] as number[],
};

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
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
  await page.route('**/api/v1/meetings/attendance/dashboard**', (route) => {
    const months = Number(new URL(route.request().url()).searchParams.get('period_months') ?? 12);
    state.periods.push(months);
    return json(route, attendance(months));
  });
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/minutes-records'),
    (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname.replace('/api/v1/minutes-records', '');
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
      const done = /^\/([^/]+)\/action-items\/([^/]+)$/.exec(path);
      if (done && req.method() === 'PUT') {
        const body = req.postDataJSON() as { status?: string };
        state.completed.push({ path, body });
        const target = ITEMS.find((i) => i.id === done[2] && i.source_id === done[1]);
        if (!target) return json(route, { detail: 'Action item not found' }, 404);
        if (body.status) target.status = body.status;
        return json(route, {
          id: target.id,
          minutes_id: target.source_id,
          description: target.description,
          assignee_id: target.assignee_id,
          assignee_name: target.assignee_name,
          due_date: target.due_date ? `${target.due_date}T00:00:00` : null,
          priority: target.priority,
          status: target.status,
          completed_at: new Date().toISOString(),
          completion_notes: null,
          carried_from_id: null,
          carried_forward_at: null,
          created_at: target.created_at,
          updated_at: new Date().toISOString(),
        });
      }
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
      return route.fallback();
    }
  );
  await page.route(
    (url) => url.pathname === '/api/v1/roles',
    (route) => json(route, [MEMBER_ROLE])
  );
  await page.route(
    (url) => url.pathname === '/api/v1/operational-ranks',
    (route) => json(route, RANKS)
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
    (url) => url.pathname === '/api/v1/forms' || url.pathname.startsWith('/api/v1/forms/'),
    (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname.replace(/^\/api\/v1\/forms\/?/, '');
      if (path === '') return json(route, { forms: FORMS, total: FORMS.length, skip: 0, limit: 50 });
      if (path === 'summary') {
        return json(route, {
          total_forms: FORMS.length,
          published_forms: FORMS.length,
          draft_forms: 0,
          total_submissions: FORMS.reduce((sum, f) => sum + f.submission_count, 0),
          submissions_this_month: SUBMISSIONS.length + 9,
          public_forms: 0,
        });
      }
      const [id = '', sub = ''] = path.split('/');
      const target = FORMS.find((f) => f.id === id);
      if (!target) return json(route, { detail: 'Form not found' }, 404);
      if (sub === '')
        return json(route, {
          ...target,
          fields: id === RECORDS ? FIELDS : [],
          integrations: [],
        });
      if (sub === 'submissions') {
        const skip = Number(url.searchParams.get('skip') ?? 0);
        const limit = Number(url.searchParams.get('limit') ?? 20);
        const list = id === RECORDS ? SUBMISSIONS : [];
        return json(route, { submissions: list.slice(skip, skip + limit), total: list.length, skip, limit });
      }
      return json(route, { detail: 'Not expected in this capture' }, 400);
    }
  );

  // ── Suggestions ──
  const at =
    (p: string) =>
    (url: URL): boolean =>
      url.pathname === `/api/v1/suggestions${p}`;
  await page.route(at('/boxes'), (route) => json(route, [WISH_BOX, STATION_BOX]));
  await page.route(at('/mine'), (route) => json(route, []));
  await page.route(at('/review/summary'), (route) =>
    json(route, { isReviewer: true, openCount: QUEUE.length, boxes: [WISH_BOX, STATION_BOX] })
  );
  await page.route(at('/review'), (route) => json(route, { items: QUEUE, total: QUEUE.length }));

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
    (route) => {
      const folder = new URL(route.request().url()).searchParams.get('folder_id');
      const docs = folder === 'f-minutes' ? MINUTES_DOCS : [];
      return json(route, { documents: docs, total: docs.length, skip: 0, limit: 50 });
    }
  );
}

async function holdToast(page: Page, toast: Locator) {
  const box = await toast.boundingBox();
  if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 07-secretary-09-weekly', async ({ page }) => {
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
  // Exactly the Secretary position: nothing on these pages needs more.
  await signIn(page, { permissions: SECRETARY_PERMISSIONS });
  await mock(page);
  await page.goto('/dashboard?tab=department');

  const main = page.getByRole('main');
  const work = main.locator('section[aria-labelledby="your-work-heading"]');
  const workItem = (text: string) => work.getByRole('listitem').filter({ hasText: text });
  const openDashboard = async () => {
    await workItem('public event request awaiting a reply').waitFor({
      timeout: 15_000,
    });
    await main.getByRole('heading', { name: 'Critical exceptions' }).waitFor();
    await settle(page);
  };
  await openDashboard();

  await recordShots(page, '07-secretary-09-weekly', async (shot) => {
    await shot('dashboard', async () => {
      const tabs = page.getByRole('tablist', { name: 'Dashboard view' });
      await expect(tabs.getByRole('tab', { name: /^My Department/ })).toHaveAttribute('aria-selected', 'true');
      await expect(work.getByRole('heading', { name: 'Your work as Secretary' })).toBeVisible();
      await expect(workItem('2 minutes action items overdue')).toContainText('Oldest has waited 12 days');
      await expect(workItem('1 public event request awaiting a reply')).toContainText('Urgent');
      await expect(main.getByText('1 other check clear')).toBeVisible();
      await page.waitForTimeout(1200);
    });

    const status = main.getByRole('combobox', { name: 'Filter action items by status' });
    const source = main.getByRole('combobox', { name: 'Filter action items by source' });
    const row = (description: string) => main.getByRole('link', { name: new RegExp(description.replace('.', '\\.')) });
    await shot('overdue', async () => {
      await tap(
        page,
        workItem('minutes action items overdue').getByRole('link', {
          name: /^Review items/,
        })
      );
      await page.waitForURL(/\/action-items\?source=minutes&status=overdue$/);
      await row(FUNDRAISER).waitFor({ timeout: 15_000 });
      await settle(page);
      await expect(status).toHaveValue('overdue');
      await expect(source).toHaveValue('minutes');
      await expect(main.getByTestId('action-items-overdue')).toHaveText('2');
      await expect(row(KEYS)).toContainText('Riley Park');
      await page.waitForTimeout(900);
      await tap(page, main.getByRole('button', { name: `Mark ${KEYS} complete` }));
      await expect.poll(() => state.completed.length).toBe(1);
      expect(state.completed[0]).toEqual({
        path: `/${MINUTES.prev}/action-items/ai-keys`,
        body: { status: 'completed' },
      });
      const toast = page.getByText('Marked complete');
      await toast.waitFor();
      await holdToast(page, toast);
      await expect(row(KEYS)).toHaveCount(0);
      await expect(main.getByTestId('action-items-overdue')).toHaveText('1');
      await page.waitForTimeout(600);
    });

    await shot(
      'open',
      async () => {
        await page.mouse.move(10, 10);
        await choose(page, status, 'open');
        await choose(page, source, '');
        await row('Book the hall for the awards banquet.').waitFor();
        await expect(main.getByTestId('action-items-open')).toHaveText('4');
        await expect(row('Book the hall for the awards banquet.')).toContainText('High');
        await expect(row('Update the member phone tree.')).toContainText('No due date');
        await expect(
          main.getByRole('button', {
            name: 'Update status of Get three quotes for replacement hose and report at the next meeting.',
          })
        ).toBeVisible();
        await centre(page, row('Update the member phone tree.'));
        await page.waitForTimeout(900);
      },
      async () => {
        await page.goto('/dashboard?tab=department');
        await openDashboard();
      }
    );

    await shot(
      'meeting',
      async () => {
        const nav = page.getByRole('navigation', { name: 'Side navigation' });
        await tap(page, menuEntry(nav, { name: 'Events', exact: true }));
        await page.waitForURL(/\/events$/);
        const card = main.getByRole('link', { name: new RegExp(`^${NEXT_TITLE}`) });
        await card.waitFor({ timeout: 15_000 });
        await settle(page);
        await expect(card).toContainText('14 going');
        await centre(page, card);
        await page.waitForTimeout(900);
      },
      async () => {
        await page.goto('/minutes');
        await main.getByRole('heading', { name: title(LAST_DAY), level: 3 }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    const meetingCard = (day: Date) =>
      main.locator('div.stat-card').filter({ has: page.getByRole('heading', { name: title(day), level: 3 }) });
    await shot('minutes', async () => {
      await expect(main.getByText('Pending Approval', { exact: true }).locator('..')).toContainText('1');
      const last = meetingCard(LAST_DAY);
      await expect(last.getByRole('link', { name: new RegExp(`Minutes: ${title(LAST_DAY)}`) })).toContainText(
        'Circulated for review'
      );
      await expect(last.getByText('Draft', { exact: true })).toBeVisible();
      await centre(page, last);
      await page.waitForTimeout(1500);
      await centre(page, main.getByRole('button', { name: 'Record Minutes' }).first());
    });

    await shot(
      'after',
      async () => {
        const prev = meetingCard(PREV_DAY);
        await expect(prev.getByText('Approved', { exact: true })).toBeVisible();
        await expect(prev.getByRole('link', { name: new RegExp(`Minutes: ${title(PREV_DAY)}`) })).toContainText(
          'Adopted'
        );
        await centre(page, prev);
        await page.waitForTimeout(1500);
      },
      async () => {
        await page.goto('/members?status=active');
        await main.getByRole('heading', { name: 'Members', exact: true }).waitFor({ timeout: 15_000 });
        await main.getByRole('link', { name: 'Casey Nguyen', exact: true }).waitFor();
        await settle(page);
      }
    );

    await shot(
      'roster',
      async () => {
        const filter = main.getByRole('combobox', { name: 'Filter by status' });
        await expect(filter).toHaveValue('active');
        await expect(main.getByRole('link', { name: 'Drew Kim', exact: true })).toHaveCount(0);
        await centre(page, filter);
        await page.waitForTimeout(1500);
        await centre(page, main.getByRole('link', { name: 'Casey Nguyen', exact: true }));
      },
      async () => {
        await page.goto('/events/admin');
        await attentionButton(page).waitFor();
        await settle(page);
      }
    );

    await shot(
      'requests',
      async () => {
        const figures = main.getByRole('list', { name: 'Headline metrics' });
        await expect(figures.getByRole('listitem').filter({ hasText: 'Upcoming' })).toContainText(
          String(UPCOMING.length)
        );
        await page.waitForTimeout(900);
        await openAttention(page);
        const request = page.getByText('1 public event request awaiting a reply');
        await centre(page, request);
        await expect(page.getByRole('link', { name: 'Open requests' })).toBeVisible();
        await page.waitForTimeout(900);
      },
      async () => {
        await page.goto('/forms');
        await main.getByRole('heading', { name: 'Records Request', level: 3 }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    const formCard = (name: string) =>
      main.locator('div.card-hover').filter({ has: page.getByRole('heading', { name, level: 3, exact: true }) });
    await shot(
      'forms',
      async () => {
        const records = formCard('Records Request');
        await expect(records).toContainText(`${SUBMISSIONS.length} submissions`);
        await centre(page, records);
        await page.waitForTimeout(900);
        await tap(page, records.getByRole('button', { name: 'Submissions', exact: true }));
        await expect(main.locator('#submission-form-select')).toHaveValue(RECORDS);
        const first = main.getByRole('button', { name: 'Submission by Jordan Reyes' });
        await first.waitFor();
        await expect(main.getByRole('button', { name: /^Submission by / })).toHaveCount(SUBMISSIONS.length);
        await settle(page);
      },
      async () => {
        await page.goto('/suggestions');
        await page.getByRole('tab', { name: /^Review/ }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    await shot(
      'suggestions',
      async () => {
        const review = page.getByRole('tab', { name: /^Review/ });
        await expect(review).toHaveText(`Review${QUEUE.length}`);
        await tap(page, review);
        const queue = main.getByRole('list', { name: 'Submissions' });
        await queue.getByRole('button', { name: /Turnout lockers are too close to the exhaust/ }).waitFor();
        await expect(queue.getByRole('button', { name: /Second thermal imaging camera/ })).toBeVisible();
        await settle(page);
        await page.waitForTimeout(900);
      },
      async () => {
        await page.goto('/documents');
        await main.getByRole('button', { name: /^Meeting Minutes/ }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    await shot(
      'documents',
      async () => {
        await tap(page, main.getByRole('button', { name: /^Meeting Minutes/ }));
        await main.getByRole('heading', { name: 'Documents in Meeting Minutes' }).waitFor();
        for (const day of [PREV_DAY, OLDEST_DAY]) {
          await expect(main.getByRole('button', { name: `Minutes: ${title(day)}`, exact: true })).toBeVisible();
        }
        await settle(page);
        await page.waitForTimeout(1200);
      },
      async () => {
        await page.goto('/minutes/attendance');
        await main.getByText('Average attendance').waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    const period = main.locator('#attendance-period');
    await shot('attendance', async () => {
      await expect(main.getByRole('heading', { name: 'Meeting Attendance' })).toBeVisible();
      await expect(period).toHaveValue('12');
      await choose(page, period, '3');
      await expect.poll(() => state.periods.at(-1)).toBe(3);
      await expect(main.getByText('Meetings in period', { exact: true }).locator('..')).toContainText('3');
      const okafor = main.getByRole('row').filter({ hasText: 'Sam Okafor' });
      await centre(page, okafor);
      await page.waitForTimeout(900);
    });

    await shot('year', async () => {
      await centre(page, period);
      await choose(page, period, '12');
      await expect.poll(() => state.periods.at(-1)).toBe(12);
      const reyes = main.getByRole('row').filter({ hasText: 'Jordan Reyes' });
      await expect(reyes).toContainText('Not eligible');
      await expect(reyes).toContainText('50% required to vote');
      await centre(page, reyes);
      await page.waitForTimeout(1500);
    });
  });
});
