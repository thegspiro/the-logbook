import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre as centreOn, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { menuEntry } from '../../lib/sideMenu';

/**
 * Member Guide, Chapter 6 — "Documents, Directory & Elections", on a landscape
 * tablet.
 *
 * Serves the department's document folders, its member directory, two open
 * elections (one the member may vote in, one they may not), a year of meeting
 * minutes, an urgent message waiting for acknowledgment, and the member's own
 * email choices. The ballot remembers the vote, so the second load shows the
 * member as having voted, with the receipt still on screen, as in the app.
 *
 * The member holds only what the member position grants. Every name, number and
 * receipt is invented; the document download is a few bytes of placeholder text.
 */

const SCREEN = { width: 1180, height: 820 };
const ME = 'e2e-user-id'; // signIn's fixture user
const DAY = 86_400_000;

const NOW = zoned(zoneDay(0), 10, 0);
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY).toISOString();
const dateAgo = (n: number) => daysAgo(n).slice(0, 10);
const inDays = (n: number) => new Date(NOW.getTime() + n * DAY).toISOString();

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });

// ── Documents ────────────────────────────────────────────────────────────────

const FOLDERS = [
  ['f-sop', 'SOPs', 'Standard operating procedures', 14],
  ['f-policy', 'Policies', 'Department policies and bylaws', 11],
  ['f-training', 'Training Materials', 'Handouts, slides and drills', 22],
  ['f-forms', 'Forms', 'Blank forms to print or fill in', 9],
  ['f-station', 'Station Information', 'Maps, contacts and station rules', 6],
  ['f-meetings', 'Meeting Records', 'Agendas and reports', 18],
].map(([id, name, description, count]) => ({
  id,
  organization_id: 'org-1',
  name,
  description,
  parent_id: null,
  document_count: count,
  color: '',
  visibility: 'organization',
  allowed_roles: null,
  is_system: false,
  created_at: daysAgo(400),
  updated_at: daysAgo(10),
}));

const SOP_ROWS: [name: string, description: string, uploader: string, ago: number, version: number][] = [
  ['SOP 101 — Apparatus Response', 'Which units respond to which call types', 'Capt. Dana Smith', 12, 3],
  ['SOP 104 — Structure Fire Operations', 'First-in engine and truck assignments', 'Chief Pat Morgan', 40, 5],
  ['SOP 112 — Mayday Procedures', 'Calling, and answering, a mayday', 'Chief Pat Morgan', 60, 2],
  ['SOP 120 — Hazmat First Response', 'Isolate, deny entry, and call it in', 'Lt. Taylor Brooks', 95, 1],
  ['SOP 131 — Rehab on the Fireground', 'When rehab is set up and who staffs it', 'Capt. Dana Smith', 130, 2],
  ['SOP 140 — Vehicle Extrication', 'Stabilise, gain access, disentangle', 'Lt. Taylor Brooks', 160, 4],
  ['SOP 152 — Water Supply', 'Hydrant, tanker shuttle and drafting', 'Riya Patel', 210, 1],
];

const SOPS = SOP_ROWS.map(([name, description, uploader, ago, version], i) => ({
  id: `doc-${i + 1}`,
  organization_id: 'org-1',
  folder_id: 'f-sop',
  name,
  description,
  file_name: `${name.split(' — ')[0]?.replace(' ', '-')}.pdf`,
  file_size: 180_000 + i * 73_000,
  file_type: 'application/pdf',
  has_file: true,
  status: 'active',
  version,
  tags: null,
  created_at: daysAgo(ago + 200),
  updated_at: daysAgo(ago),
  uploaded_by: 'u-smith',
  uploader_name: uploader,
  source_type: null,
  source_id: null,
}));

async function mockDocuments(page: Page) {
  await page.route('**/api/v1/documents/stats/summary**', (route) =>
    json(route, {
      total_documents: 80,
      total_folders: FOLDERS.length,
      total_size_bytes: 412_000_000,
      documents_this_month: 4,
    })
  );
  await page.route('**/api/v1/documents/folders**', (route) => {
    const parent = new URL(route.request().url()).searchParams.get('parent_id');
    const folders = parent ? [] : FOLDERS;
    return json(route, { folders, total: folders.length, skip: 0, limit: 12 });
  });
  await page.route('**/api/v1/documents/*/download**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/pdf',
      headers: { 'content-disposition': 'attachment; filename="SOP-112.pdf"' },
      body: '%PDF-1.4\n% placeholder for the video\n',
    })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/documents',
    (route) => {
      const params = new URL(route.request().url()).searchParams;
      const folder = params.get('folder_id');
      const search = (params.get('search') ?? '').toLowerCase();
      const docs = SOPS.filter(
        (d) =>
          (!folder || d.folder_id === folder) &&
          (!search || d.name.toLowerCase().includes(search) || d.description.toLowerCase().includes(search))
      );
      return json(route, {
        documents: docs,
        total: docs.length,
        skip: 0,
        limit: 50,
      });
    }
  );
}

// ── Directory ────────────────────────────────────────────────────────────────

const PEOPLE: [string, string, string, string, string][] = [
  ['Pat', 'Morgan', '001', 'fire_chief', 'active'],
  ['Dana', 'Smith', '014', 'captain', 'active'],
  ['Taylor', 'Brooks', '022', 'lieutenant', 'active'],
  ['Riya', 'Patel', '031', 'engineer', 'active'],
  ['Morgan', 'Kim', '037', 'firefighter', 'active'],
  ['Jordan', 'Lee', '040', 'firefighter', 'active'],
  ['Sam', 'Ortiz', '044', 'firefighter', 'active'],
  ['Chris', 'Reyes', '052', 'firefighter', 'active'],
  ['Ada', 'Okafor', '058', 'firefighter', 'probationary'],
  ['Alex', 'Tester', '100', 'firefighter', 'active'],
  ['Jamie', 'Nguyen', '061', 'emt', 'active'],
  ['Casey', 'Hart', '063', 'firefighter', 'active'],
  ['Robin', 'Diaz', '066', 'firefighter', 'probationary'],
  ['Lee', 'Walsh', '070', 'emt', 'active'],
];

const directory = () =>
  PEOPLE.map(([first, last, number, rank, status]) => ({
    id: number === '100' ? ME : `u-${last.toLowerCase()}`,
    first_name: first,
    last_name: last,
    preferred_name: null,
    display_name: `${first} ${last}`,
    full_name: `${first} ${last}`,
    membership_number: number,
    photo_url: null,
    status,
    rank,
    email: null,
    phone: null,
    mobile: null,
  }));

async function mockDirectory(page: Page) {
  await page.route('**/api/v1/users/directory**', (route) => json(route, directory()));
  await page.route('**/api/v1/users/contact-info-enabled**', (route) =>
    json(route, {
      enabled: false,
      show_email: false,
      show_phone: false,
      show_mobile: false,
    })
  );
  await page.route('**/api/v1/users/membership-tiers/names**', (route) => json(route, { tiers: [] }));
}

// ── Elections ────────────────────────────────────────────────────────────────

const OFFICERS = 'e-officers';
const BYLAWS = 'e-bylaws';

const ITEMS = [
  ['bi-president', 'President'],
  ['bi-vice', 'Vice President'],
  ['bi-secretary', 'Secretary'],
].map(([id, position]) => ({
  id,
  type: 'officer_election',
  title: position,
  position,
  eligible_voter_types: ['all'],
  vote_type: 'candidate_selection',
}));

const CANDIDATES = [
  ['c-1', 'President', 'Dana Smith', 'Twelve years on the line. I want a training night every week, not every month.'],
  ['c-2', 'President', 'Riya Patel', 'Let us finish the Station 2 bay doors before we start anything new.'],
  ['c-3', 'Vice President', 'Taylor Brooks', 'I will keep the fundraising calendar on time and in the open.'],
  ['c-4', 'Vice President', 'Jordan Lee', 'More junior members, and a mentor for every one of them.'],
  ['c-5', 'Secretary', 'Jamie Nguyen', 'Minutes out within a week of every meeting.'],
].map(([id, position, name, statement]) => ({
  id,
  election_id: OFFICERS,
  user_id: null,
  name,
  position,
  statement,
  photo_url: null,
  nomination_date: daysAgo(30),
  nominated_by: null,
  accepted: true,
  is_write_in: false,
  display_order: 0,
  created_at: daysAgo(30),
  updated_at: daysAgo(30),
}));

const election = (id: string, title: string, items: typeof ITEMS, description: string) => ({
  id,
  organization_id: 'org-1',
  title,
  description,
  election_type: 'general',
  positions: items.map((i) => i.position).filter(Boolean),
  ballot_items: items,
  start_date: daysAgo(2),
  end_date: inDays(5),
  status: 'open',
  anonymous_voting: true,
  allow_write_ins: false,
  max_votes_per_position: 1,
  seats_per_position: 1,
  results_visible_immediately: false,
  email_sent: true,
  voting_method: 'simple_majority',
  victory_condition: 'most_votes',
  enable_runoffs: false,
  runoff_type: 'top_two',
  max_runoff_rounds: 1,
  is_runoff: false,
  runoff_round: 0,
  created_at: daysAgo(40),
  updated_at: daysAgo(2),
  total_votes: null,
  total_voters: null,
  voter_turnout_percentage: null,
});

const BYLAW_ITEMS = [
  {
    id: 'bi-dues',
    type: 'general_vote',
    title: 'Amend Article IV: annual dues',
    position: undefined as unknown as string,
    eligible_voter_types: ['all'],
    vote_type: 'approval',
  },
];

const ELECTIONS = {
  [OFFICERS]: election(OFFICERS, 'Officer Election 2027', ITEMS, 'Annual election of the association officers.'),
  [BYLAWS]: election(BYLAWS, 'Bylaws Amendment: Dues', BYLAW_ITEMS, 'A vote of the voting membership on Article IV.'),
};

let voted = false;
/** One receipt per recorded vote, as the server returns them; invented. */
const RECEIPTS = [
  'a3f91c075be2d84e09c677f12a5de310b6e48c2f9d07a15e3c8b64f20e97d1a5',
  '5c08e2b7f14a9d63e70b2c5a81f4d96e03b7a2c58e1f6d940a3b7c25e8d1f064',
  'e71d4a90c3b65f28d0a7e14c9b32f85a6d01c7e4b98f2a35c60d1e7b4a9f382c',
];

function ballot(id: string) {
  const e = ELECTIONS[id as keyof typeof ELECTIONS];
  const isOfficers = id === OFFICERS;
  return {
    election: e,
    candidates: isOfficers ? CANDIDATES : [],
    items: (e.ballot_items ?? []).map((item) => ({
      ballot_item_id: item.id,
      eligible: isOfficers,
      reason: isOfficers
        ? null
        : 'Your meeting attendance is 40.0% over the last 12 months, below the 50% minimum required to vote on this item.',
      voted: isOfficers && voted,
    })),
    proxy: null,
  };
}

async function mockElections(page: Page) {
  await page.route(
    (url) => url.pathname === '/api/v1/elections',
    (route) =>
      json(
        route,
        Object.values(ELECTIONS).map((e) => ({
          id: e.id,
          title: e.title,
          election_type: e.election_type,
          start_date: e.start_date,
          end_date: e.end_date,
          closed_at: null,
          status: e.status,
          positions: e.positions,
          total_votes: null,
          runoff_round: 0,
        }))
      )
  );
  await page.route(/\/api\/v1\/elections\/e-[a-z]+$/, (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop() ?? '';
    return json(route, ELECTIONS[id as keyof typeof ELECTIONS]);
  });
  await page.route('**/api/v1/elections/*/candidates**', (route) => json(route, CANDIDATES));
  await page.route('**/api/v1/elections/*/ballot/proxies**', (route) =>
    json(route, { proxies: [], unavailable_reason: null })
  );
  await page.route(/\/api\/v1\/elections\/e-[a-z]+\/ballot(\?.*)?$/, (route) => {
    const id = new URL(route.request().url()).pathname.split('/')[4] ?? '';
    if (route.request().method() === 'POST') {
      voted = true;
      return json(route, {
        success: true,
        votes_cast: ITEMS.length,
        abstentions: 0,
        message: 'Your ballot has been cast.',
        receipt_hashes: RECEIPTS,
      });
    }
    return json(route, ballot(id));
  });
}

// ── Minutes ──────────────────────────────────────────────────────────────────

const MEETINGS = [
  ['m-dec', 'December Business Meeting', 'business', 6, 'mn-dec', 'approved'],
  ['m-nov', 'November Business Meeting', 'business', 36, 'mn-nov', 'approved'],
  ['m-novs', 'Special Meeting: Apparatus Purchase', 'special', 50, 'mn-novs', 'approved'],
  ['m-oct', 'October Business Meeting', 'business', 66, 'mn-oct', 'approved'],
  ['m-sep', 'September Business Meeting', 'business', 97, 'mn-sep', 'approved'],
] as const;

const meetings = () =>
  MEETINGS.map(([id, title, type, ago]) => ({
    id,
    organization_id: 'org-1',
    title,
    meeting_type: type,
    meeting_date: dateAgo(ago),
    start_time: '19:00:00',
    location: 'Station 1 Hall',
    called_by: null,
    status: 'approved',
    notes: null,
    created_at: daysAgo(ago),
    updated_at: daysAgo(ago),
    attendee_count: 24 - (ago % 5),
    action_item_count: 0,
  }));

const minutesList = () =>
  MEETINGS.map(([meetingId, title, type, ago, id, status]) => ({
    id,
    title: `Minutes: ${title}`,
    meeting_type: type,
    meeting_date: daysAgo(ago),
    status,
    meeting_id: meetingId,
    motions_count: 3,
    action_items_count: 0,
    open_action_items: 0,
    created_at: daysAgo(ago - 1),
  }));

const SECTIONS = [
  [
    'call_to_order',
    'Call to Order',
    'President Dana Smith called the meeting to order at 7:02 PM. Twenty-three members present; quorum met.',
  ],
  ['previous_minutes', 'Previous Minutes', 'The November minutes were accepted as distributed.'],
  [
    'chief_report',
    "Chief's Report",
    'Forty-one calls for the month: twenty-six EMS, nine fire, six service. Engine 1 is back from the pump test.',
  ],
  ['treasurer', "Treasurer's Report", 'The pancake breakfast raised $3,180. The tanker fund stands at $46,500.'],
  [
    'old_business',
    'Old Business',
    'Station 2 bay doors: the second quote came in under budget. Work to start in January.',
  ],
  [
    'new_business',
    'New Business',
    'A motion to buy four new thermal imaging cameras carried. Delivery is expected in March.',
  ],
  ['adjournment', 'Adjournment', 'Adjourned at 8:41 PM.'],
].map(([key, title, content], i) => ({
  order: i + 1,
  key,
  title,
  content,
  format: 'text',
}));

const minutesRecord = (id: string) => {
  const row = minutesList().find((m) => m.id === id) ?? minutesList()[0];
  return {
    ...row,
    organization_id: 'org-1',
    location: 'Station 1 Hall',
    called_by: 'Dana Smith',
    attendees: [],
    quorum_met: true,
    quorum_count: 23,
    event_id: null,
    sections: SECTIONS,
    approved_at: daysAgo(3),
    approved_by: 'u-smith',
    updated_at: daysAgo(3),
    edit_version: 4,
    motions: [
      {
        id: 'mo-1',
        minutes_id: id,
        order: 1,
        motion_text: 'To purchase four thermal imaging cameras, not to exceed $28,000.',
        moved_by: 'Taylor Brooks',
        seconded_by: 'Riya Patel',
        status: 'passed',
        votes_for: 19,
        votes_against: 3,
        votes_abstain: 1,
      },
    ],
    action_items: [],
  };
};

async function mockMinutes(page: Page) {
  await page.route(
    (url) => url.pathname === '/api/v1/meetings',
    (route) =>
      json(route, {
        meetings: meetings(),
        total: MEETINGS.length,
        skip: 0,
        limit: 50,
      })
  );
  await page.route('**/api/v1/meetings/stats/summary**', (route) =>
    json(route, {
      total_meetings: MEETINGS.length,
      meetings_this_month: 1,
      open_action_items: 0,
      pending_approval: 0,
    })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/minutes-records',
    (route) => json(route, minutesList())
  );
  await page.route('**/api/v1/minutes-records/stats**', (route) =>
    json(route, {
      total: MEETINGS.length,
      this_month: 1,
      open_action_items: 0,
      pending_approval: 0,
    })
  );
  await page.route('**/api/v1/minutes-records/action-items/mine**', (route) => json(route, []));
  await page.route('**/api/v1/minutes-records/settings**', (route) => json(route, {}));
  await page.route('**/api/v1/minutes-records/archive-search**', (route) => {
    const q = new URL(route.request().url()).searchParams.get('q') ?? '';
    const hit = (id: string, label: string, before: string, after: string) => {
      const row = minutesList().find((m) => m.id === id);
      return {
        id,
        title: row?.title ?? '',
        meeting_type: row?.meeting_type ?? 'business',
        meeting_date: row?.meeting_date ?? '',
        status: 'approved',
        match_count: 1,
        matches: [
          {
            kind: 'section',
            label,
            parts: [
              { text: before, hit: false },
              { text: q, hit: true },
              { text: after, hit: false },
            ],
          },
        ],
      };
    };
    return json(route, {
      terms: [q],
      hits: [
        hit('mn-dec', 'Old Business', 'Station 2 ', ': the second quote came in under budget.'),
        hit('mn-novs', 'New Business', 'Quotes for the Station 2 ', ' replacement were reviewed.'),
        hit('mn-sep', "Chief's Report", 'Station 2 ', ' motor failed on the 14th.'),
      ],
      searched: MEETINGS.length,
      truncated: false,
    });
  });
  for (const sub of ['suggestions', 'attachments', 'election-results', 'closed-sessions', 'revisions']) {
    await page.route(`**/api/v1/minutes-records/*/${sub}**`, (route) => json(route, []));
  }
  await page.route('**/api/v1/minutes-records/*/signatures**', (route) => json(route, { version: 1, slots: [] }));
  await page.route('**/api/v1/minutes-records/*/verify**', (route) =>
    json(route, { verified: true, changed: [], detail: '' })
  );
  await page.route(/\/api\/v1\/minutes-records\/mn-[a-z]+$/, (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop() ?? '';
    return json(route, minutesRecord(id));
  });
}

// ── Messages and notifications ───────────────────────────────────────────────

let acknowledged: string | null = null;

const MESSAGES = () => [
  {
    id: 'msg-1',
    title: 'Ice on the Route 9 bridge',
    body: 'The Route 9 bridge is iced over every morning this week. Approach from Mill Road for any call east of the river, and stage on the Mill Road side until the highway crew has sanded it.',
    priority: 'urgent',
    target_type: 'all',
    is_pinned: true,
    is_persistent: true,
    requires_acknowledgment: true,
    author_name: 'Chief Pat Morgan',
    created_at: daysAgo(0.2),
    is_read: acknowledged !== null,
    is_acknowledged: acknowledged !== null,
    acknowledged_at: acknowledged,
  },
  {
    id: 'msg-2',
    title: 'Holiday food drive',
    body: 'Drop canned goods in the bin by the watch office through the 20th.',
    priority: 'normal',
    target_type: 'all',
    is_pinned: false,
    is_persistent: false,
    requires_acknowledgment: false,
    author_name: 'Jamie Nguyen',
    created_at: daysAgo(3),
    is_read: true,
    is_acknowledged: false,
  },
  {
    id: 'msg-3',
    title: 'New SOP 112 posted',
    body: 'The revised mayday procedure is in Documents, under SOPs. Read it before Thursday drill.',
    priority: 'important',
    target_type: 'all',
    is_pinned: false,
    is_persistent: false,
    requires_acknowledgment: false,
    author_name: 'Capt. Dana Smith',
    created_at: daysAgo(6),
    is_read: true,
    is_acknowledged: false,
  },
];

const NOTICES = [
  [
    'n-1',
    'events',
    'Reminder: Thursday drill, SCBA confidence course',
    'Tomorrow at 7:00 PM at the training ground.',
    0.1,
    false,
    '/events',
  ],
  [
    'n-2',
    'elections',
    'Voting is open: Officer Election 2027',
    'Cast your ballot in the app before it closes.',
    0.5,
    false,
    `/elections/${OFFICERS}`,
  ],
  [
    'n-3',
    'training',
    'Your CPR certification expires in 30 days',
    'Sign up for a renewal class from the Training page.',
    2,
    true,
    '/training',
  ],
  [
    'n-4',
    'scheduling',
    'Shift change: you are on Engine 1, the 19th',
    'Capt. Dana Smith moved you from the 17th.',
    4,
    true,
    '/scheduling',
  ],
  [
    'n-5',
    'inventory',
    'Your gear request was approved',
    'Structural Gloves, size M, are ready to pick up.',
    7,
    true,
    '/inventory/my-equipment',
  ],
].map(([id, category, subject, message, ago, read, action]) => ({
  id,
  channel: 'in_app',
  category,
  subject,
  message,
  sent_at: daysAgo(Number(ago)),
  read,
  read_at: read ? daysAgo(Number(ago)) : null,
  pinned: false,
  action_url: action,
  metadata: null,
  expires_at: null,
  created_at: daysAgo(Number(ago)),
  delivered: true,
  error: null,
}));

async function mockMessages(page: Page) {
  await page.route('**/api/v1/messages/inbox/unread-count**', (route) =>
    json(route, { unread_count: acknowledged ? 0 : 1 })
  );
  await page.route('**/api/v1/messages/inbox?**', (route) => {
    const includeRead = new URL(route.request().url()).searchParams.get('include_read') !== 'false';
    return json(
      route,
      MESSAGES().filter((m) => includeRead || !m.is_read || (m.requires_acknowledgment && !m.is_acknowledged))
    );
  });
  await page.route(/\/api\/v1\/messages\/inbox\/msg-\d+$/, (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop();
    return json(
      route,
      MESSAGES().find((m) => m.id === id)
    );
  });
  await page.route('**/api/v1/messages/*/read', (route) => json(route, { status: 'ok' }));
  await page.route('**/api/v1/messages/*/acknowledge', (route) => {
    acknowledged = NOW.toISOString();
    return json(route, { status: 'ok' });
  });
  await page.route('**/api/v1/notifications/my/unread-count**', (route) => json(route, { unread_count: 2 }));
  await page.route('**/api/v1/notifications/my/unread-by-category**', (route) =>
    json(route, { categories: { events: 1, elections: 1 } })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/notifications/my',
    (route) =>
      json(route, {
        logs: NOTICES,
        total: NOTICES.length,
        skip: 0,
        limit: 50,
        next_cursor: null,
      })
  );
}

// ── My Account → Notifications ───────────────────────────────────────────────

const ME_RECORD = {
  id: ME,
  organization_id: 'org-1',
  username: 'atester',
  email: 'alex.tester@your-department.invalid',
  personal_email: null,
  first_name: 'Alex',
  last_name: 'Tester',
  middle_name: null,
  preferred_name: null,
  full_name: 'Alex Tester',
  photo_url: null,
  membership_number: '100',
  status: 'active',
  is_active: true,
  rank: 'lieutenant',
  member_class: 'operational',
  membership_type: 'active',
  member_status: 'regular',
  station: 'Station 1',
  platoon: 'B',
  service_since: '2016-04-11',
  phone: null,
  mobile: '555-0142',
  address_street: '12 Mill Road',
  address_city: 'Oakville',
  address_state: 'NY',
  address_zip: '10000',
  address_country: 'USA',
  emergency_contacts: [
    { name: 'Sam Tester', relationship: 'Spouse', phone: '555-0199', email: null, is_primary: true },
  ],
  profile_visibility: { email: true, personal_email: false, phone: true, mobile: true, address: false },
  notification_preferences: { email_notifications: true, sms_notifications: false },
  roles: [],
  past_positions: [],
  permissions: [],
};

async function mockAccount(page: Page) {
  // Without the member's own record the Account section paints empty name
  // fields with "Enter your first name" errors under the email shot.
  await page.route('**/api/v1/users/*/with-roles**', (route) => json(route, ME_RECORD));
  await page.route('**/api/v1/users/*/contact-info**', (route) => json(route, ME_RECORD));
  await page.route('**/api/v1/users/me/email-choices**', (route) =>
    json(route, {
      email_notifications: true,
      // Keys, labels and the required/optional split follow
      // backend/app/services/email_policy.py: a required kind is never a
      // switch, only a line under "Always emailed to you".
      choices: [
        ['event_reminders', 'Event reminders', ['Reminders before events']],
        ['event_changes', 'Event changes and cancellations', ['An event you said you are going to was cancelled']],
        ['training_reminders', 'Training and certification reminders', ['Certifications expiring or expired']],
        ['shift_notices', 'Shift notices', ['Shift reminders', 'Shift assignments']],
        ['inventory_updates', 'Equipment and inventory updates', ['Changes to the gear assigned to you']],
        ['election_notices', 'Election notices', ['Nominations are open', 'You have been nominated']],
      ].map(([key, label, includes]) => ({ key, label, audience: 'members', includes, enabled: true })),
      always_sent: [
        'Account and security',
        'Election ballots',
        'Department messages',
        'Overdue equipment',
        'Changes to your training record',
      ],
    })
  );
  await page.route('**/api/v1/users/me/consents**', (route) =>
    json(
      route,
      route.request().method() === 'GET'
        ? [
            {
              consent_type: 'sms_notifications',
              granted: false,
              updated_at: null,
            },
          ]
        : {}
    )
  );
  await page.route('**/api/v1/users/me/profile-visibility**', (route) =>
    json(route, {
      email: true,
      personal_email: false,
      phone: true,
      mobile: true,
      address: false,
    })
  );
}

/** Scroll a target to the middle of the screen, failing fast when it is missing. */
async function centre(page: Page, target: Locator): Promise<void> {
  await target.waitFor({ timeout: 8000 });
  await centreOn(page, target);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 6-member-06-documents', async ({ page }) => {
  // A chapter runs minutes, not the config's two-minute allowance for a short.
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  page.setDefaultTimeout(15_000);
  await page.clock.setFixedTime(NOW);
  await prepare(page);
  // What the member position grants.
  await signIn(page, {
    permissions: [
      'members.view',
      'organization.view',
      'meetings.view',
      'elections.view',
      'minutes.view',
      'documents.view',
    ],
  });
  await mockDocuments(page);
  await mockDirectory(page);
  await mockElections(page);
  await mockMinutes(page);
  await mockMessages(page);
  await mockAccount(page);
  await page.goto('/dashboard');
  await settle(page);

  const main = page.getByRole('main');
  const nav = page.getByRole('navigation', { name: 'Side navigation' });
  const dialog = page.getByRole('dialog');
  const navTo = async (name: string | RegExp, parent?: string) => {
    const target = menuEntry(nav, { name, exact: typeof name === 'string' }).first();
    if (parent && !(await target.isVisible())) await tap(page, menuEntry(nav, { name: parent, exact: true }));
    await centre(page, target);
    await tap(page, target);
    await settle(page);
  };
  const toTop = async () => {
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
    await page.waitForTimeout(600);
  };
  const type = async (field: Locator, text: string) => {
    await tap(page, field);
    await field.pressSequentially(text, { delay: 90 });
  };

  await recordShots(page, '6-member-06-documents', async (shot) => {
    await shot('docs', async () => {
      await page.waitForTimeout(400);
      await navTo('Documents');
      await page.waitForURL('**/documents**');
      await main.getByRole('button', { name: /^SOPs/ }).locator('visible=true').first().waitFor();
      await settle(page);
    });
    await shot('folder', async () => {
      await tap(page, main.getByRole('button', { name: /^SOPs/ }).locator('visible=true').first());
      await main.getByText('SOP 112 — Mayday Procedures').locator('visible=true').first().waitFor();
      await settle(page);
      await centre(page, main.getByText('Documents in SOPs').locator('visible=true').first());
    });
    await shot('search', async () => {
      await toTop();
      await type(page.locator('#doc-search'), 'mayday');
      await page.waitForTimeout(1200);
    });
    await shot('download', async () => {
      const card = main.getByText('SOP 112 — Mayday Procedures').locator('visible=true').first();
      await card.hover();
      const button = main.getByTitle('Download document').locator('visible=true').first();
      await centre(page, button);
      const download = page.waitForEvent('download');
      await tap(page, button);
      await download;
      await page.waitForTimeout(800);
    });
    await shot('directory', async () => {
      await navTo('Members');
      await page.waitForURL('**/members**');
      await main.getByText('Dana Smith').locator('visible=true').first().waitFor();
      await settle(page);
    });
    await shot('find', async () => {
      const search = main
        .getByRole('textbox', { name: /^Search by name/ })
        .locator('visible=true')
        .first();
      await type(search, 'Kim');
      await page.waitForTimeout(1200);
      await search.fill('');
      await page.waitForTimeout(500);
      await main.getByRole('combobox', { name: 'Filter by status' }).selectOption('not_cleared');
      await page.waitForTimeout(1000);
    });
    await shot('elections', async () => {
      await navTo('Elections', 'Governance');
      await page.waitForURL('**/elections');
      await main.getByText('Officer Election 2027').locator('visible=true').first().waitFor();
      await settle(page);
    });
    await shot('ballot', async () => {
      await tap(
        page,
        main
          .getByRole('link', { name: /Officer Election 2027/ })
          .locator('visible=true')
          .first()
      );
      await page.waitForURL(`**/elections/${OFFICERS}**`);
      const heading = main.getByRole('heading', { name: 'Cast Your Vote' });
      await centre(page, heading);
      await page.waitForTimeout(400);
      // A tap goes to coordinates, and the ballot can still be loading in
      // below the heading; tap again until the choice has actually taken.
      for (const name of [/Dana Smith/, /Taylor Brooks/, /Jamie Nguyen/]) {
        const radio = main.getByRole('radio', { name });
        for (let attempt = 0; attempt < 3 && !(await radio.isChecked()); attempt += 1) {
          await centre(page, radio);
          await page.waitForTimeout(300);
          await tap(page, radio);
          await page.waitForTimeout(400);
        }
        if (!(await radio.isChecked())) throw new Error(`could not choose ${name}`);
      }
    });
    await shot('cast', async () => {
      const cast = main.getByRole('button', {
        name: 'Cast Ballot',
        exact: true,
      });
      // The ballot's help line goes once every item is answered, so the page
      // can still be settling; tap again if the first tap landed beside it.
      for (let attempt = 0; attempt < 3 && !(await dialog.isVisible()); attempt += 1) {
        await centre(page, cast);
        await page.waitForTimeout(400);
        await tap(page, cast);
        await dialog.waitFor({ timeout: 3000 }).catch(() => undefined);
      }
      await dialog.waitFor({ timeout: 1000 });
      await page.waitForTimeout(1500);
      await tap(page, dialog.getByRole('button', { name: 'Cast ballot', exact: true }));
    });
    await shot('receipt', async () => {
      const receipt = main.getByTestId('ballot-receipts');
      await centre(page, receipt);
      await page.waitForTimeout(600);
    });
    await shot('ineligible', async () => {
      await toTop();
      await navTo('Elections', 'Governance');
      await tap(
        page,
        main
          .getByRole('link', { name: /Bylaws Amendment/ })
          .locator('visible=true')
          .first()
      );
      await page.waitForURL(`**/elections/${BYLAWS}**`);
      await centre(
        page,
        main
          .getByText(/below the 50% minimum/)
          .locator('visible=true')
          .first()
      );
    });
    await shot('minutes', async () => {
      await toTop();
      await navTo('Minutes', 'Governance');
      await page.waitForURL('**/minutes**');
      await main.getByText('December Business Meeting').locator('visible=true').first().waitFor();
      await settle(page);
    });
    await shot('msearch', async () => {
      await type(page.locator('#minutes-search'), 'bay door');
      await centre(page, main.getByText('Found in the minutes').locator('visible=true').first());
      await page.waitForTimeout(600);
    });
    await shot('mopen', async () => {
      await page.locator('#minutes-search').fill('');
      await page.waitForTimeout(600);
      await toTop();
      const link = main
        .getByRole('link', { name: /Minutes: December Business Meeting/ })
        .locator('visible=true')
        .first();
      await centre(page, link);
      await tap(page, link);
      await page.waitForURL('**/minutes/mn-dec**');
      await main.getByText("Chief's Report").locator('visible=true').first().waitFor();
      await settle(page);
      await centre(page, main.getByText('New Business').locator('visible=true').first());
    });
    await shot('messages', async () => {
      await toTop();
      await navTo('Messages');
      await page.waitForURL('**/messages');
      await main.getByText('Ice on the Route 9 bridge').locator('visible=true').first().waitFor();
      await settle(page);
    });
    await shot('acknowledge', async () => {
      await tap(
        page,
        main
          .getByRole('link', { name: /Ice on the Route 9 bridge/ })
          .locator('visible=true')
          .first()
      );
      const ack = main.getByRole('button', {
        name: 'Acknowledge',
        exact: true,
      });
      await centre(page, ack);
      await page.waitForTimeout(1200);
      await tap(page, ack);
      await main
        .getByText(/^Acknowledged on/)
        .locator('visible=true')
        .first()
        .waitFor();
      await page.waitForTimeout(600);
    });
    await shot('notifications', async () => {
      await toTop();
      await navTo(/^Notifications/);
      await page.waitForURL('**/notifications**');
      await main
        .getByText(/Voting is open/)
        .locator('visible=true')
        .first()
        .waitFor();
      await settle(page);
    });
    await shot('email', async () => {
      await navTo('My Account');
      await page.waitForURL('**/account**');
      await tap(
        page,
        main.getByRole('navigation', { name: 'Account sections' }).getByRole('button', { name: 'Notifications' })
      );
      const master = main.getByRole('switch', { name: 'Email Notifications' });
      await centre(page, master);
      await page.waitForTimeout(800);
      await centre(page, main.getByText('Emails you can turn off').locator('visible=true').first());
      await tap(page, main.getByRole('switch', { name: 'Equipment and inventory updates' }));
      await page.waitForTimeout(600);
    });
    await shot('always', async () => {
      await centre(page, main.getByText('Always emailed to you').locator('visible=true').first());
    });
    await shot('sms', async () => {
      const sms = main.getByRole('switch', { name: /Urgent Text Messages/ });
      await centre(page, sms);
      await page.waitForTimeout(600);
    });
    await shot('outro', async () => {
      await page.waitForTimeout(400);
    });
  });
});
