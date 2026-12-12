import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, dayKey, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Secretary & Administrative Officer, Chapter 2 — "Adopting and Publishing
 * Minutes", on a landscape tablet. Follows 07-secretary-01, which records the
 * meeting and writes its minutes, so it starts from a finished draft.
 *
 * The secretary (the E2E fixture user) opens the draft minutes of last
 * month's business meeting from its meeting card, which reads Draft, and
 * circulates them (the POST to submit is asserted to carry no body). Being the
 * one who circulated them, they are shown the waiting notice and no Adopt
 * Minutes. Off camera the session becomes Kara Smithers, another officer; the
 * page now offers Adopt Minutes and says that this month's meeting passed a
 * motion accepting them. The adoption dialog opens filled in from that motion
 * (the vote at that meeting's start, the meeting, as presented, Riley Park
 * and Avery Brooks); adopting is asserted to POST exactly that. The minutes
 * read Adopted, Download PDF is asserted to fetch the printable copy, and the
 * meeting's card reads Approved with no delete button. Publish to Documents
 * is asserted to POST no body; View in Documents leads to the Meeting
 * Minutes folder, where the formatted copy opens in the preview. Last, a
 * search for "hose" finds a section, a motion and an action item.
 *
 * Month names in titles follow the capture date, as the app's own "Minutes:"
 * titles do. Every name, amount and document is invented; addresses use
 * example.org, and the PDF is a few bytes of placeholder.
 */

const SCREEN = { width: 1180, height: 820 };
const ORG = 'org-demo';
const SECRETARY = TEST_USER.id;
const OFFICER = 'u-kara';

const PERMISSIONS = [...TEST_USER.permissions, 'meetings.view', 'meetings.manage', 'minutes.view', 'minutes.manage'];

// This month's meeting (three days ago) accepted last month's minutes; last
// month's fell on the tenth, so the two are always in different months.
const THIS_MEETING = zoneDay(-3);
const monthBack = (n: number) => new Date(Date.UTC(THIS_MEETING.getUTCFullYear(), THIS_MEETING.getUTCMonth() - n, 10));
const monthName = (day: Date) => day.toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });
const longDate = (day: Date) =>
  day.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const at7pm = (day: Date) => zoned(day, 19, 0).toISOString();
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

interface MeetingDef {
  meeting: string;
  minutes: string;
  day: Date;
}

const DEFS: MeetingDef[] = [
  { meeting: 'm-this', minutes: 'mn-this', day: THIS_MEETING },
  { meeting: 'm-last', minutes: 'mn-last', day: monthBack(1) },
  { meeting: 'm-two', minutes: 'mn-two', day: monthBack(2) },
  { meeting: 'm-three', minutes: 'mn-three', day: monthBack(3) },
];
const titleOf = (day: Date) => `${monthName(day)} Business Meeting`;
const LAST = DEFS[1] as MeetingDef;
const THIS = DEFS[0] as MeetingDef;
const LAST_TITLE = titleOf(LAST.day);
const LAST_MINUTES = `Minutes: ${LAST_TITLE}`;
const THIS_MINUTES = `Minutes: ${titleOf(THIS.day)}`;
const DOC_ID = 'doc-mn-last';

const ROLL: [string, string, string, string | null][] = [
  ['u-john', 'John Smith', 'present', 'President'],
  [OFFICER, 'Kara Smithers', 'present', 'Vice President'],
  [SECRETARY, 'Alex Tester', 'present', 'Secretary'],
  ['u-avery', 'Avery Brooks', 'present', 'Treasurer'],
  ['u-riley', 'Riley Park', 'present', null],
  ['u-taylor', 'Taylor Quinn', 'late', null],
  ['u-jordan', 'Jordan Vellacott', 'present', null],
  ['u-priya', 'Priya Halvorsen', 'excused', null],
  ['u-marcus', 'Marcus Oyelaran', 'present', null],
  ['u-tess', 'Tess Brannagan', 'absent', null],
];

const ATTENDEES = ROLL.map(([user_id, name, status, role]) => ({
  user_id,
  name,
  role,
  status,
  present: ['present', 'late', 'left_early'].includes(status),
}));

const SECTIONS = (
  [
    [
      'call_to_order',
      'Call to Order',
      'President John Smith called the meeting to order at 7:00 PM in the Station 1 hall.',
    ],
    ['roll_call', 'Roll Call', 'Eight members present, one excused, one absent. Quorum met.'],
    ['previous_minutes', 'Approval of Previous Minutes', 'The previous minutes were accepted as distributed.'],
    [
      'officer_reports',
      'Officer Reports',
      'Treasurer Avery Brooks reported the pancake breakfast raised $3,180. The apparatus fund stands at $46,500.',
    ],
    [
      'old_business',
      'Old Business',
      'Annual hose testing is complete. Four lengths of 3-inch supply hose failed and were taken out of service.',
    ],
    [
      'new_business',
      'New Business',
      'A motion to buy replacement supply hose carried. Captain Smith will get a quote before the next meeting.',
    ],
    ['adjournment', 'Adjournment', 'Adjourned at 8:41 PM.'],
  ] as [string, string, string][]
).map(([key, title, content], order) => ({ order, key, title, content, format: 'text', required: false }));

const MOTIONS = [
  {
    id: 'mo-hose',
    minutes_id: LAST.minutes,
    order: 0,
    motion_text: 'To buy 600 feet of 3-inch supply hose, not to exceed $9,000.',
    moved_by: 'Riley Park',
    seconded_by: 'Avery Brooks',
    status: 'passed',
    votes_for: 7,
    votes_against: 1,
    votes_abstain: 0,
    created_at: daysAgo(30),
    updated_at: daysAgo(30),
  },
  {
    id: 'mo-breakfast',
    minutes_id: LAST.minutes,
    order: 1,
    motion_text: 'To hold the spring pancake breakfast on the first Saturday in April.',
    moved_by: 'Jordan Vellacott',
    seconded_by: 'Marcus Oyelaran',
    status: 'passed',
    created_at: daysAgo(30),
    updated_at: daysAgo(30),
  },
];

const ACTION_ITEMS = [
  {
    id: 'ai-hose',
    minutes_id: LAST.minutes,
    description: 'Get a quote for replacement supply hose.',
    assignee_id: 'u-john',
    assignee_name: 'John Smith',
    due_date: `${dayKey(zoneDay(14))}T00:00:00Z`,
    priority: 'medium',
    status: 'pending',
    created_at: daysAgo(30),
    updated_at: daysAgo(30),
  },
  {
    id: 'ai-fund',
    minutes_id: LAST.minutes,
    description: 'Report on the fundraiser account at the next meeting.',
    assignee_id: 'u-avery',
    assignee_name: 'Avery Brooks',
    due_date: `${dayKey(zoneDay(14))}T00:00:00Z`,
    priority: 'low',
    status: 'pending',
    created_at: daysAgo(30),
    updated_at: daysAgo(30),
  },
];

/** What the app holds, changed by the writes the officers make on camera. */
const state = {
  status: { 'mn-this': 'draft', 'mn-last': 'draft', 'mn-two': 'approved', 'mn-three': 'approved' } as Record<
    string,
    string
  >,
  meetingStatus: { 'm-this': 'draft', 'm-last': 'draft', 'm-two': 'approved', 'm-three': 'approved' } as Record<
    string,
    string
  >,
  submittedBy: null as string | null,
  adoption: null as Record<string, unknown> | null,
  publishedAt: null as string | null,
  submits: [] as { minutes: string; body: string | null }[],
  approvals: [] as { minutes: string; body: unknown }[],
  publishes: [] as { minutes: string; body: string | null }[],
  pdfs: [] as string[],
};

const minutesListItem = (def: MeetingDef) => ({
  id: def.minutes,
  title: `Minutes: ${titleOf(def.day)}`,
  meeting_type: 'business',
  meeting_date: at7pm(def.day),
  status: state.status[def.minutes] ?? 'draft',
  location: 'Station 1 Hall',
  called_by: 'John Smith',
  meeting_id: def.meeting,
  motions_count: def === LAST ? MOTIONS.length : 2,
  action_items_count: def === LAST ? ACTION_ITEMS.length : 1,
  open_action_items: def === LAST ? ACTION_ITEMS.length : 0,
  created_at: zoned(def.day, 21, 0).toISOString(),
});

/** The full record of last month's minutes, as GET /minutes-records/{id} returns it. */
function lastMinutes() {
  const status = state.status[LAST.minutes] ?? 'draft';
  const adopted = status === 'approved';
  const a = state.adoption ?? {};
  return {
    ...minutesListItem(LAST),
    organization_id: ORG,
    called_to_order_at: zoned(LAST.day, 19, 0).toISOString(),
    adjourned_at: zoned(LAST.day, 20, 41).toISOString(),
    attendees: ATTENDEES,
    attendance_listing: null,
    attendance_listing_effective: 'all',
    quorum_met: true,
    quorum_count: 8,
    event_id: null,
    template_id: null,
    sections: SECTIONS,
    published_document_id: state.publishedAt ? DOC_ID : null,
    submitted_at: state.submittedBy ? daysAgo(0) : null,
    submitted_by: state.submittedBy,
    approved_at: adopted ? daysAgo(0) : null,
    approved_by: adopted ? OFFICER : null,
    adopted_on: adopted ? (a.adopted_on ?? null) : null,
    adopted_as_amended: adopted ? (a.as_amended ?? null) : null,
    adoption_moved_by: adopted ? (a.moved_by ?? null) : null,
    adoption_seconded_by: adopted ? (a.seconded_by ?? null) : null,
    adopting_minutes_id: adopted ? (a.adopting_minutes_id ?? null) : null,
    adopting_minutes_title: adopted && a.adopting_minutes_id ? THIS_MINUTES : null,
    created_by: SECRETARY,
    updated_at: daysAgo(0),
    edit_version: 6,
    motions: MOTIONS,
    action_items: ACTION_ITEMS,
  };
}

/** The motion this month's meeting passed, accepting last month's minutes as submitted. */
const PROPOSAL = {
  motion_id: 'mo-accept',
  adopted_on: at7pm(THIS.day),
  adopting_minutes_id: THIS.minutes,
  adopting_minutes_title: THIS_MINUTES,
  as_amended: false,
  moved_by: 'Riley Park',
  seconded_by: 'Avery Brooks',
};

const REMINDER_SETTINGS = {
  action_item_reminders: true,
  reminder_days_before_due: 3,
  overdue_repeat_days: 7,
  open_items_digest: false,
  signature_slots: [
    { key: 'secretary', title: 'Recording Secretary', position_slug: 'secretary' },
    { key: 'presiding', title: 'Presiding Officer', position_slug: 'president' },
  ],
  public_posting: false,
  executive_library_publishing: false,
  executive_public_posting: false,
  executive_effective_library: false,
  executive_effective_public: false,
  attendance_listing: 'all',
  auto_file_election_results: false,
  quorum_counts_late: true,
  quorum_counts_left_early: true,
  proxy_attendance: false,
};

/** Hits for the archive search, as search_archive groups them by minutes. */
function archiveHits(q: string) {
  const parts = (before: string, after: string) => [
    { text: before, hit: false },
    { text: q, hit: true },
    { text: after, hit: false },
  ];
  const head = (def: MeetingDef) => ({
    id: def.minutes,
    title: `Minutes: ${titleOf(def.day)}`,
    meeting_type: 'business',
    meeting_date: at7pm(def.day),
    status: state.status[def.minutes] ?? 'draft',
  });
  return {
    terms: [q],
    hits: [
      {
        ...head(LAST),
        match_count: 3,
        matches: [
          {
            kind: 'section',
            label: 'Old Business',
            parts: parts('Annual ', ' testing is complete. Four lengths of 3-inch supply hose failed…'),
          },
          {
            kind: 'motion',
            label: 'Motion',
            parts: parts('To buy 600 feet of 3-inch supply ', ', not to exceed $9,000.'),
          },
          { kind: 'action_item', label: 'Action item', parts: parts('Get a quote for replacement supply ', '.') },
        ],
      },
      {
        ...head(DEFS[3] as MeetingDef),
        match_count: 1,
        matches: [
          {
            kind: 'section',
            label: "Chief's Report",
            parts: parts('Engine 2 is back in service with its ', ' bed reloaded after the pump test.'),
          },
        ],
      },
    ],
    searched: DEFS.length,
    truncated: false,
  };
}

/** Every minutes endpoint the Minutes page and the minutes page read or write. */
async function minutes(route: Route) {
  const request = route.request();
  const url = new URL(request.url());
  const path = url.pathname.replace(/^.*\/minutes-records/, '');
  const method = request.method();

  if (path === '' && method === 'GET') return json(route, DEFS.map(minutesListItem));
  if (path === '/stats') {
    return json(route, {
      total: DEFS.length,
      this_month: 1,
      open_action_items: ACTION_ITEMS.length,
      pending_approval: Object.values(state.status).filter((s) => s === 'submitted').length,
    });
  }
  if (path === '/settings') return json(route, REMINDER_SETTINGS);
  if (path === '/action-items/mine') return json(route, []);
  if (path.startsWith('/templates')) return json(route, []);
  if (path === '/archive-search') return json(route, archiveHits(url.searchParams.get('q') ?? ''));

  const match = path.match(/^\/(mn-[a-z]+)(\/[a-z-]+)?$/);
  if (!match || match[1] !== LAST.minutes) return json(route, { detail: `Not mocked: ${method} ${path}` }, 404);
  const id = match[1];
  const sub = match[2] ?? '';

  if (sub === '' && method === 'GET') return json(route, lastMinutes());
  if (sub === '/submit' && method === 'POST') {
    state.submits.push({ minutes: id, body: request.postData() });
    state.status[id] = 'submitted';
    state.submittedBy = SECRETARY;
    return json(route, lastMinutes());
  }
  if (sub === '/adoption-proposal') return json(route, state.status[id] === 'submitted' ? PROPOSAL : null);
  if (sub === '/approve' && method === 'POST') {
    const body = request.postDataJSON() as Record<string, unknown>;
    state.approvals.push({ minutes: id, body });
    state.status[id] = 'approved';
    state.adoption = body;
    // As _approve_linked_meeting does: the meeting is approved with the minutes.
    state.meetingStatus[LAST.meeting] = 'approved';
    return json(route, lastMinutes());
  }
  if (sub === '/publishing') {
    return json(route, {
      library_allowed: true,
      library_published: state.publishedAt !== null,
      library_version: state.publishedAt ? 1 : null,
      library_published_at: state.publishedAt,
      public_allowed: false,
      public_posted: false,
      public_withdrawn: false,
      public_version: null,
      public_posted_at: null,
      public_replaced_version: null,
      public_under_correction: false,
      public_copy_id: null,
    });
  }
  if (sub === '/publish' && method === 'POST') {
    state.publishes.push({ minutes: id, body: request.postData() });
    state.publishedAt = new Date().toISOString();
    const doc = publishedDocument();
    return json(route, {
      id: doc.id,
      organization_id: ORG,
      folder_id: doc.folder_id,
      title: doc.name,
      description: doc.description,
      document_type: 'generated',
      content_html: formattedCopy(),
      mime_type: 'text/html',
      source_type: 'meeting_minutes',
      source_id: id,
      under_correction_since: null,
      tags: ['meeting-minutes', 'business'],
      created_by: OFFICER,
      created_at: state.publishedAt,
      updated_at: state.publishedAt,
      public_allowed: false,
      public_posted: false,
    });
  }
  if (sub === '/pdf') {
    state.pdfs.push(id);
    return route.fulfill({
      status: 200,
      contentType: 'application/pdf',
      headers: { 'content-disposition': `attachment; filename="${LAST_MINUTES}.pdf"` },
      body: '%PDF-1.4\n% placeholder for the video\n',
    });
  }
  if (sub === '/revisions') {
    return json(
      route,
      state.status[id] === 'approved'
        ? [
            {
              id: 'rev-1',
              minutes_id: id,
              version: 1,
              content_hash: 'a3f1c9e07b52d846e1f0c2b9d7a45e3168c0f2d9b4e7a1c5d8f3b6e9a2c4d7f0',
              submitted_by: SECRETARY,
              submitted_by_name: 'Alex Tester',
              approved_by: OFFICER,
              approved_by_name: 'Kara Smithers',
              approved_at: daysAgo(0),
            },
          ]
        : []
    );
  }
  if (sub === '/verify')
    return json(route, { verified: true, version: 1, changed: [], detail: 'Unchanged since adoption.' });
  if (sub === '/signatures') {
    return json(route, {
      version: 1,
      slots: REMINDER_SETTINGS.signature_slots.map((slot) => ({ ...slot, can_sign: false, signature: null })),
    });
  }
  if (
    ['/suggestions', '/attachments', '/election-results', '/closed-sessions', '/importable-elections'].includes(sub)
  ) {
    return json(route, []);
  }
  return json(route, { detail: `Not mocked: ${method} ${path}` }, 404);
}

const meetings = (search: string) =>
  DEFS.map((def) => ({
    id: def.meeting,
    organization_id: ORG,
    title: titleOf(def.day),
    meeting_type: 'business',
    meeting_date: dayKey(def.day),
    start_time: '19:00:00',
    location: 'Station 1 Hall',
    called_by: 'John Smith',
    status: state.meetingStatus[def.meeting] ?? 'draft',
    notes: def === LAST ? 'Hose testing results, and replacing the hose that failed.' : null,
    created_at: zoned(def.day, 12, 0).toISOString(),
    updated_at: zoned(def.day, 21, 0).toISOString(),
    creator_name: 'Alex Tester',
    attendee_count: 8,
    action_item_count: 0,
  })).filter(
    // As the meetings service searches: the title, notes and agenda.
    (m) => !search || `${m.title} ${m.notes ?? ''}`.toLowerCase().includes(search.toLowerCase())
  );

// ── Documents ────────────────────────────────────────────────────────────────

const FOLDER_ROWS = [
  ['f-minutes', 'Meeting Minutes', 'Published meeting minutes'],
  ['f-sop', 'SOPs & Procedures', 'Standard Operating Procedures'],
  ['f-policy', 'Policies', 'Department policies and guidelines'],
  ['f-forms', 'Forms & Templates', 'Blank forms and document templates'],
  ['f-reports', 'Reports', 'Monthly, quarterly, and annual reports'],
  ['f-training', 'Training Materials', 'Training manuals and reference materials'],
];

/** The system folders, with the minutes folder's count following what is published. */
const folders = () =>
  FOLDER_ROWS.map(([id, name, description], i) => ({
    id,
    organization_id: ORG,
    name,
    description,
    parent_id: null,
    document_count: id === 'f-minutes' ? minutesDocuments().length : ([14, 11, 9, 6, 22][i - 1] ?? 0),
    color: '',
    visibility: 'organization',
    allowed_roles: null,
    is_system: true,
    created_at: daysAgo(700),
    updated_at: daysAgo(10),
  }));

function publishedDocument() {
  return {
    id: DOC_ID,
    organization_id: ORG,
    folder_id: 'f-minutes',
    name: LAST_MINUTES,
    description: `Meeting minutes from ${dayKey(LAST.day)}`,
    file_name: null,
    file_size: formattedCopy().length + 3,
    file_type: 'text/html',
    has_file: true,
    status: 'active',
    version: 1,
    tags: 'meeting-minutes,business',
    created_at: state.publishedAt ?? daysAgo(0),
    updated_at: state.publishedAt ?? daysAgo(0),
    uploaded_by: OFFICER,
    uploader_name: 'Kara Smithers',
    folder_name: 'Meeting Minutes',
    under_correction_since: null,
    source_type: 'meeting_minutes',
  };
}

/** The department's published minutes, newest first. */
function minutesDocuments() {
  const older = DEFS.slice(2).map((def) => ({
    ...publishedDocument(),
    id: `doc-${def.minutes}`,
    name: `Minutes: ${titleOf(def.day)}`,
    description: `Meeting minutes from ${dayKey(def.day)}`,
    file_size: 9_400,
    created_at: zoned(def.day, 12, 0).toISOString(),
    updated_at: zoned(def.day, 12, 0).toISOString(),
  }));
  return state.publishedAt ? [publishedDocument(), ...older] : older;
}

/** The formatted copy, laid out the way DocumentService._generate_minutes_html lays one out. */
function formattedCopy(): string {
  const h4 = (text: string) =>
    `<h4 style="color:#1e3a5f; border-bottom:1px solid #ddd; padding-bottom:4px;">${text}</h4>`;
  const listed = (status: string, label: string) => {
    const names = ROLL.filter(([, , s]) => s === status).map(([, name]) => name);
    return names.length
      ? `<p style="font-size:13px;"><strong>${label} (${names.length}):</strong> ${names.join(', ')}</p>`
      : '';
  };
  const a = state.adoption ?? {};
  return [
    '<div class="minutes-document" style="font-family:Georgia, serif; color:#222; padding:24px;">',
    '<div class="minutes-header" style="text-align:center; border-bottom:2px solid #1e3a5f; padding-bottom:16px; margin-bottom:24px;">',
    '<h1 style="margin:0; font-size:24px; color:#1e3a5f;">Oakville Fire Department</h1>',
    '<h2 style="margin:4px 0 0; font-size:16px; color:#666; font-weight:normal;">Official Meeting Minutes</h2>',
    '</div>',
    '<div class="minutes-info" style="margin-bottom:24px;">',
    `<h3 style="margin:0 0 8px; font-size:20px; color:#1e3a5f;">${LAST_MINUTES}</h3>`,
    `<p style="color:#444; font-size:14px; margin:4px 0;"><strong>Type:</strong> Business &nbsp;|&nbsp; <strong>Date:</strong> ${longDate(LAST.day)} &nbsp;|&nbsp; <strong>Location:</strong> Station 1 Hall &nbsp;|&nbsp; <strong>Called by:</strong> John Smith</p>`,
    `<p style="font-size:13px; color:#666;">Adopted ${longDate(THIS.day)} ${a.as_amended ? 'as amended' : 'as presented'} at ${THIS_MINUTES}. Moved by Riley Park, seconded by Avery Brooks.</p>`,
    '<p style="font-size:13px; color:#666;">Called to order: 07:00 PM</p>',
    '<p style="font-size:13px; color:#666;">Adjourned: 08:41 PM</p>',
    '</div>',
    '<div class="minutes-attendees" style="margin-bottom:24px;">',
    h4('Attendance'),
    listed('present', 'Present'),
    listed('late', 'Late'),
    listed('excused', 'Excused'),
    listed('absent', 'Absent'),
    '<p style="font-size:13px;"><strong>Quorum met (8)</strong></p>',
    '</div>',
    ...SECTIONS.flatMap((s) => [h4(s.title), `<p style="font-size:14px; line-height:1.5;">${s.content}</p>`]),
    h4('Motions'),
    ...MOTIONS.map(
      (m, i) =>
        `<p style="font-size:14px;"><strong>Motion ${i + 1}:</strong> ${m.motion_text}<br><span style="color:#666; font-size:13px;">Moved by ${m.moved_by}, seconded by ${m.seconded_by}. Passed.</span></p>`
    ),
    h4('Action Items'),
    ...ACTION_ITEMS.map(
      (item) =>
        `<p style="font-size:14px;">${item.description} <span style="color:#666; font-size:13px;">Assigned to ${item.assignee_name}.</span></p>`
    ),
    '</div>',
  ].join('');
}

async function mock(page: Page) {
  await page.route(/\/api\/v1\/minutes-records(\/|\?|$)/, minutes);
  await page.route(
    (url) => url.pathname === '/api/v1/meetings',
    (route) => {
      const list = meetings(new URL(route.request().url()).searchParams.get('search') ?? '');
      return json(route, { meetings: list, total: list.length, skip: 0, limit: 50 });
    }
  );
  await page.route('**/api/v1/meetings/stats/summary**', (route) =>
    json(route, { total_meetings: DEFS.length, meetings_this_month: 1, open_action_items: 0, pending_approval: 0 })
  );
  await page.route('**/api/v1/documents/stats/summary**', (route) =>
    json(route, {
      total_documents: 66,
      total_folders: FOLDER_ROWS.length,
      total_size_bytes: 312_000_000,
      documents_this_month: 3,
    })
  );
  await page.route('**/api/v1/documents/folders**', (route) => {
    const parent = new URL(route.request().url()).searchParams.get('parent_id');
    const list = parent ? [] : folders();
    return json(route, { folders: list, total: list.length, skip: 0, limit: 12 });
  });
  await page.route(
    (url) => url.pathname === '/api/v1/documents',
    (route) => {
      const folder = new URL(route.request().url()).searchParams.get('folder_id');
      const docs = folder === 'f-minutes' ? minutesDocuments() : [];
      return json(route, { documents: docs, total: docs.length, skip: 0, limit: 50 });
    }
  );
  await page.route(`**/api/v1/documents/${DOC_ID}/download**`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      headers: { 'content-disposition': `attachment; filename="${LAST_MINUTES}.html"` },
      body: formattedCopy(),
    })
  );
}

/** Another officer's session: the same page, read by someone who did not circulate the minutes. */
async function becomeOfficer(page: Page) {
  await page.route('**/api/v1/auth/me', (route) =>
    json(route, {
      ...TEST_USER,
      id: OFFICER,
      username: 'ksmithers',
      email: 'kara.smithers@example.org',
      first_name: 'Kara',
      last_name: 'Smithers',
      permissions: PERMISSIONS,
    })
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 07-secretary-02-publishing', async ({ page }) => {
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
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto('/minutes');

  const main = page.getByRole('main');
  const card = (title: string) =>
    main.locator('div.stat-card').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  const minutesLink = main.getByRole('link', { name: new RegExp(`^${LAST_MINUTES}`) });
  const badge = (label: string) => main.getByText(label, { exact: true }).first();
  await card(LAST_TITLE).waitFor({ timeout: 15_000 });
  await settle(page);

  await recordShots(page, '07-secretary-02-publishing', async (shot) => {
    await shot('open', async () => {
      await expect(card(LAST_TITLE).getByText('Draft', { exact: true })).toBeVisible();
      await expect(minutesLink).toContainText('Draft');
      await centre(page, card(LAST_TITLE));
      await page.waitForTimeout(1200);
      await tap(page, minutesLink);
      await page.waitForURL(`**/minutes/${LAST.minutes}`);
      await main.getByRole('button', { name: 'Circulate for Review' }).waitFor({ timeout: 15_000 });
      await settle(page);
    });
    await shot(
      'circulate',
      async () => {
        await tap(page, main.getByRole('button', { name: 'Circulate for Review' }));
        await expect.poll(() => state.submits.length).toBe(1);
        expect(state.submits[0]).toEqual({ minutes: LAST.minutes, body: null });
        await page.getByText('Minutes circulated for review').first().waitFor();
        await expect(badge('Circulated for review')).toBeVisible();
        const waiting = main.getByText(/^Waiting for another officer to adopt them\./);
        await centre(page, waiting);
        await expect(main.getByRole('button', { name: 'Adopt Minutes' })).toHaveCount(0);
      },
      async () => {
        await becomeOfficer(page);
        await page.reload();
        await main.getByRole('button', { name: 'Adopt Minutes' }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );
    await shot('second', async () => {
      const note = main.getByText(
        /accepted these minutes as submitted, moved by Riley Park, seconded by Avery Brooks\./
      );
      await expect(note).toBeVisible();
      await expect(main.getByRole('button', { name: 'Return for Changes' })).toBeVisible();
      await centre(page, main.getByRole('button', { name: 'Adopt Minutes' }));
    });
    await shot('dialog', async () => {
      await tap(page, main.getByRole('button', { name: 'Adopt Minutes' }));
      const dialog = page.getByRole('dialog', { name: 'Adopt these minutes' });
      await dialog.waitFor();
      await expect(dialog.getByText(`Filled in from the motion recorded at ${THIS_MINUTES}.`)).toBeVisible();
      await expect(dialog.getByLabel('At which meeting')).toHaveValue(THIS.minutes);
      await expect(dialog.getByRole('radio', { name: 'As presented' })).toBeChecked();
      await expect(dialog.getByLabel('Moved by')).toHaveValue('Riley Park');
      await expect(dialog.getByLabel('Seconded by')).toHaveValue('Avery Brooks');
      await settle(page);
    });
    await shot('adopted', async () => {
      const dialog = page.getByRole('dialog', { name: 'Adopt these minutes' });
      await tap(page, dialog.getByRole('button', { name: 'Adopt Minutes' }));
      await expect.poll(() => state.approvals.length).toBe(1);
      expect(state.approvals[0]).toEqual({
        minutes: LAST.minutes,
        body: {
          adopted_on: at7pm(THIS.day),
          adopting_minutes_id: THIS.minutes,
          as_amended: false,
          moved_by: 'Riley Park',
          seconded_by: 'Avery Brooks',
        },
      });
      await page.getByText('Minutes adopted').first().waitFor();
      await dialog.waitFor({ state: 'detached' });
      await expect(badge('Adopted')).toBeVisible();
      await expect(main.getByText(/ as presented at/).first()).toBeVisible();
      await expect(main.getByRole('link', { name: THIS_MINUTES })).toBeVisible();
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(600);
    });
    await shot(
      'pdf',
      async () => {
        await tap(page, main.getByRole('button', { name: 'Download PDF' }));
        await expect.poll(() => state.pdfs).toEqual([LAST.minutes]);
        await expect(main.getByRole('button', { name: 'Download PDF' })).toBeEnabled();
      },
      async () => {
        await page.goto('/minutes');
        await card(LAST_TITLE).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );
    await shot(
      'meeting',
      async () => {
        const last = card(LAST_TITLE);
        await expect(last.getByText('Approved', { exact: true })).toBeVisible();
        await expect(minutesLink).toContainText('Adopted');
        await expect(main.getByRole('button', { name: `Delete ${LAST_TITLE}`, exact: true })).toHaveCount(0);
        // This month's meeting is still a draft, and still has its delete button.
        await expect(main.getByRole('button', { name: `Delete ${titleOf(THIS.day)}`, exact: true })).toBeVisible();
        await centre(page, last);
      },
      async () => {
        await page.goto(`/minutes/${LAST.minutes}`);
        await main.getByRole('button', { name: 'Publish to Documents' }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );
    await shot('publish', async () => {
      await expect(
        main.getByText('Not posted publicly. The department has public posting off for these minutes.')
      ).toBeVisible();
      await tap(page, main.getByRole('button', { name: 'Publish to Documents' }));
      await expect.poll(() => state.publishes.length).toBe(1);
      expect(state.publishes[0]).toEqual({ minutes: LAST.minutes, body: null });
      await page.getByText('Minutes published to Documents').first().waitFor();
      await expect(main.getByText(/^Filed in Documents \(version 1\)/)).toBeVisible();
      await expect(main.getByRole('button', { name: 'Re-publish to Documents' })).toBeVisible();
      await centre(page, main.getByRole('link', { name: 'View in Documents' }));
    });
    await shot(
      'documents',
      async () => {
        await tap(page, main.getByRole('link', { name: 'View in Documents' }));
        await page.waitForURL('**/documents');
        const folder = main.getByRole('button', { name: /^Meeting Minutes/ });
        await folder.waitFor({ timeout: 15_000 });
        await settle(page);
        await tap(page, folder);
        await main.getByRole('heading', { name: 'Documents in Meeting Minutes' }).waitFor();
        const copy = main.getByRole('button', { name: LAST_MINUTES, exact: true });
        await copy.waitFor();
        await settle(page);
        await tap(page, copy);
        const preview = page.getByRole('dialog', { name: LAST_MINUTES });
        await preview.waitFor();
        await expect(preview.getByTitle(`Preview of ${LAST_MINUTES}`)).toBeVisible();
        await expect(
          preview.frameLocator('iframe').getByRole('heading', { name: 'Oakville Fire Department' })
        ).toBeVisible();
      },
      async () => {
        await page.goto('/minutes');
        await card(LAST_TITLE).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );
    await shot('search', async () => {
      const search = main.getByRole('textbox', { name: 'Search meetings' });
      await tap(page, search);
      await search.pressSequentially('hose', { delay: 120 });
      const found = main.getByRole('region', { name: 'Found in the minutes' });
      await found.getByText('2 sets of minutes, newest first.').waitFor({ timeout: 15_000 });
      await expect(found.getByText('Action item', { exact: true })).toBeVisible();
      await expect(found.getByText('Motion', { exact: true })).toBeVisible();
      await expect(found.locator('mark').first()).toHaveText('hose');
      await centre(page, found);
      await page.waitForTimeout(800);
    });
  });
});
