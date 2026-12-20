import { createHash } from 'node:crypto';

import { expect, test, type Page, type Request, type Route } from '@playwright/test';

import { mockApi } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, dayKey, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Elections Deep Dive, Chapter 8 — "The Voting Experience", on a landscape
 * tablet.
 *
 * Picks up where 12-elections-03-voters ends: Riverbend Fire Department's
 * annual officer election is open, its roll frozen, and ballots were emailed
 * to nine members. The browser clock is fixed at 7:10 PM on the meeting day,
 * half an hour after voting opened. Drew Vance, a life member, votes from his
 * emailed link; Casey Lindqvist, a probationary firefighter holding only the
 * baseline Member position's grants, votes in the app and then tries her
 * emailed link.
 *
 * Followed as the app runs it, not as the script wrote it:
 * - Every item starts with no selection (useBallotChoices, W50-25), not on
 *   Abstain; Submit stays disabled until each has a choice or Abstain.
 * - The ballot email's subject is the template's "Ballot Available: <title>"
 *   (DEFAULT_BALLOT_NOTIFICATION_SUBJECT) when the secretary typed none. The
 *   email below reproduces the default template's wording, rendered by
 *   EmailService.render_ballot_notification, with the link on a .invalid host.
 * - A plain position with no ballot item (Treasurer) is served on both
 *   ballots as an item of its own (position_ballot_items), last; it has no
 *   candidate, so Abstain is its only choice.
 * - Write-ins are off in this election (allow_write_ins false), so none are
 *   offered; an Approve/Deny item never offers one (itemAllowsWriteIn).
 * - Abstaining records nothing (submit_ballot_with_token). On the emailed
 *   link the token is then spent; in the app an abstained item stays open
 *   (submit_member_ballot), and an all-abstain in-app ballot is refused.
 * - A receipt is SHA-256 hex, one per recorded vote. Verify reports the
 *   office and the time, which an anonymous election keeps to the hour
 *   (_apply_vote_signature).
 * - The in-app reason for an item is check_voter_eligibility's.
 *
 * Every write is asserted; any write this capture does not expect, and any
 * read none of its routes answers, fails the run at the end. Names are
 * invented, emails are at example.com, and the ballot link is on a .invalid
 * host with a code that is not a token.
 */

const SCREEN = { width: 1180, height: 820 };

const DEPARTMENT = 'Riverbend Fire Department';
const ORG_ID = 'org-1';
const APP_HOST = 'https://logbook.riverbend.invalid';

const iso = (d: Date) => d.toISOString();
const STAMP = iso(zoned(zoneDay(-200), 10, 0));

// ── Meeting night, as 12-elections-03-voters left it ──

const MEETING_DAY = zoneDay(30);
const YEAR = Number(dayKey(MEETING_DAY).slice(0, 4));
const OPENED = zoned(MEETING_DAY, 18, 40);
/** The browser's clock: half an hour into the vote. */
const NOW = zoned(MEETING_DAY, 19, 10);
const START = zoned(MEETING_DAY, 19, 0);
const END = zoned(MEETING_DAY, 21, 0);
/** An anonymous vote keeps only the hour it was cast. */
const VOTED_HOUR = zoned(MEETING_DAY, 19, 0);

/** "January 12, 2027 at 07:00 PM CST", ZONED_DATE_TIME_FORMAT in the department's zone. */
function emailDate(d: Date): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: ZONE,
      month: 'long',
      day: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
      timeZoneName: 'short',
    })
      .formatToParts(d)
      .map((p) => [p.type, p.value])
  );
  return `${parts.month} ${parts.day}, ${parts.year} at ${parts.hour}:${parts.minute} ${parts.dayPeriod} ${parts.timeZoneName}`;
}

const MEMBER_PERMISSIONS = [
  'members.view',
  'organization.view',
  'training.view',
  'scheduling.view',
  'scheduling.swap',
  'inventory.check_submit',
  'inventory.view',
  'storefront.view',
  'storefront.order',
  'meetings.view',
  'elections.view',
  'events.view',
  'apparatus_events.signup',
  'forms.view',
  'minutes.view',
  'documents.view',
  'locations.view',
  'finance.request',
];

const MODULE_SETTINGS: Record<string, boolean> = {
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

const enabledModules = () => [
  'members',
  'events',
  'documents',
  'roles',
  'settings',
  ...Object.entries(MODULE_SETTINGS)
    .filter(([, on]) => on)
    .map(([key]) => key),
];

// ── The members who appear ──

const SECRETARY = { name: 'Quinn Hollister', email: 'quinn.hollister@example.com' };
const DREW = { name: 'Drew Vance', email: 'drew.vance@example.com' };
const CASEY_ID = '3e9c6d85-4f7b-4a1d-8b54-8dbfa06b4c04';
const CASEY_RECORD = {
  id: CASEY_ID,
  organization_id: ORG_ID,
  username: 'clindqvist',
  email: 'casey.lindqvist@example.com',
  first_name: 'Casey',
  last_name: 'Lindqvist',
  full_name: 'Casey Lindqvist',
  is_active: true,
  status: 'active',
  membership_type: 'probationary',
  rank: 'firefighter',
  timezone: ZONE,
  roles: [],
  positions: [],
  permissions: MEMBER_PERMISSIONS,
};

// ── The election, its ballot and its candidates ──

const ELECTION_ID = '6f1d2c3b-8a4e-4b7f-9c21-0e5d7a9b3c11';
const TITLE = `${YEAR} Annual Officer Election`;
const DESCRIPTION = 'President, vice president and treasurer, elected at the annual meeting.';
const OFFICES = ['President', 'Vice President', 'Treasurer'];
const MESSAGE = 'Voting is open until nine tonight. Ask the secretary if your link does not work.';

interface BallotItem {
  id: string;
  type: string;
  title: string;
  description?: string;
  position?: string;
  eligible_voter_types: string[];
  vote_type: string;
  require_attendance: boolean;
  victory_condition?: string | null;
  victory_percentage?: number | null;
}

const PRESIDENT_TITLE = 'Election for President';
const VICE_TITLE = 'Election for Vice President';
const CAMERA_TITLE = 'Purchase a thermal imaging camera';
const BYLAW_TITLE = 'Bylaw Amendment: Station 2 Response Area';
const STORED_ITEMS: BallotItem[] = [
  {
    id: 'item_1_president',
    type: 'officer_election',
    title: PRESIDENT_TITLE,
    description: 'Vote for the President position.',
    position: 'President',
    eligible_voter_types: ['all'],
    vote_type: 'candidate_selection',
    require_attendance: true,
  },
  {
    id: 'item_2_vice',
    type: 'officer_election',
    title: VICE_TITLE,
    description: 'Vote for the Vice President position.',
    position: 'Vice President',
    eligible_voter_types: ['all'],
    vote_type: 'candidate_selection',
    require_attendance: true,
  },
  {
    id: 'item_3_camera',
    type: 'general_vote',
    title: CAMERA_TITLE,
    description: 'Up to $9,500 from the equipment reserve, for Engine 2.',
    eligible_voter_types: ['regular', 'life'],
    vote_type: 'approval',
    require_attendance: true,
  },
  {
    id: 'item_4_bylaw',
    type: 'general_vote',
    title: BYLAW_TITLE,
    description: 'Vote on the proposed bylaw amendment regarding Station 2 Response Area.',
    eligible_voter_types: ['regular', 'life'],
    vote_type: 'approval',
    require_attendance: true,
    victory_condition: 'supermajority',
    victory_percentage: 67,
  },
];

/** Treasurer, a plain position, served as an item the way position_ballot_items builds it. */
const TREASURER_ID = `position-${createHash('sha256').update('Treasurer').digest('hex').slice(0, 24)}`;
const TREASURER: BallotItem = {
  id: TREASURER_ID,
  type: 'officer_election',
  title: 'Treasurer',
  position: 'Treasurer',
  vote_type: 'candidate_selection',
  eligible_voter_types: ['all'],
  require_attendance: false,
};
const ALL_ITEMS = [...STORED_ITEMS, TREASURER];
const [PRESIDENT, VICE, CAMERA, BYLAW] = STORED_ITEMS as [BallotItem, BallotItem, BallotItem, BallotItem];

const DANA_ID = '0d1c7e52-6a3b-4f8e-9b14-2c5a8e7f3d01';
const LUIS_ID = '1e2d8f63-7b4c-4a9f-8c25-3d6b9f8a4e02';
const PRIYA_ID = '2f3e9a74-8c5d-4b1a-9d36-4e7cab9b5f03';

const BALLOT_DAY_STAMP = iso(zoned(zoneDay(0), 9, 30));
const candidate = (id: string, name: string, position: string, order: number, statement: string | null = null) => ({
  id,
  election_id: ELECTION_ID,
  name,
  position,
  statement,
  photo_url: null,
  display_order: order,
  nomination_date: BALLOT_DAY_STAMP,
  merged_into_candidate_id: null,
  accepted: true,
  is_write_in: false,
  created_at: BALLOT_DAY_STAMP,
  updated_at: BALLOT_DAY_STAMP,
});

/** BallotCandidateResponse rows, as the ballot reads return them, ordered by position. */
const CANDIDATES = [
  candidate(
    DANA_ID,
    'Dana Morales',
    'President',
    0,
    'Eight years on the board and two as vice president. I want to finish the Station 2 renovation and keep dues where they are.'
  ),
  candidate(LUIS_ID, 'Luis Ortega', 'President', 1),
  candidate(PRIYA_ID, 'Priya Nandakumar', 'Vice President', 0),
  // The Approve and Deny rows each approval item is voted through, created at open.
  candidate('3a4fab85-9d6e-4c2b-8e47-5f8dbcac6a04', 'Approve', CAMERA.id, 0),
  candidate('4b5abc96-ae7f-4d3c-9f58-6a9ecdbd7b05', 'Deny', CAMERA.id, 1),
  candidate('5c6bcda7-bf8a-4e4d-8a69-7bafdece8c06', 'Approve', BYLAW.id, 0),
  candidate('6d7cdeb8-ca9b-4f5e-9b7a-8cbaefdf9d07', 'Deny', BYLAW.id, 1),
];

/** BallotElectionResponse: only what a ballot needs, nothing from the roster. */
const ballotElection = (items: BallotItem[]) => ({
  id: ELECTION_ID,
  title: TITLE,
  description: DESCRIPTION,
  election_type: 'general',
  meeting_date: iso(START),
  start_date: iso(OPENED),
  end_date: iso(END),
  status: 'open',
  positions: OFFICES,
  ballot_items: items,
  allow_write_ins: false,
  voting_method: 'simple_majority',
  max_votes_per_position: 1,
  seats_per_position: 1,
});

/** ElectionResponse for the open election, as the election page reads it. */
const ELECTION = {
  ...ballotElection(STORED_ITEMS),
  organization_id: ORG_ID,
  position_eligibility: null,
  eligibility_rules: null,
  eligibility_override_reason: null,
  meeting_kind: 'annual',
  meeting_id: 'meeting-annual',
  meeting_title: 'Annual Meeting',
  meeting_type: 'annual',
  event_id: null,
  attendees: [],
  anonymous_voting: true,
  results_visible_immediately: false,
  eligible_voters: null,
  victory_condition: 'majority',
  victory_threshold: null,
  victory_percentage: null,
  enable_runoffs: true,
  runoff_type: 'top_two',
  max_runoff_rounds: 3,
  quorum_type: 'percentage',
  quorum_value: 51,
  auto_open: false,
  reminder_hours_before_close: null,
  reminder_sent_at: null,
  nomination_deadline: null,
  nominations_closed_at: null,
  ballots_must_be_resent: false,
  ballots_resend_reason: null,
  nominations_announcement: null,
  tie_policy: 'co_winners',
  created_by: 'e2e-user-id',
  closed_at: null,
  closed_by: null,
  closed_by_name: null,
  results_revisions: null,
  created_at: STAMP,
  updated_at: iso(OPENED),
  email_sent: true,
  email_sent_at: iso(OPENED),
  email_recipients: null,
  is_runoff: false,
  parent_election_id: null,
  runoff_round: 0,
  total_votes: 0,
  total_voters: 0,
  voter_turnout_percentage: null,
};

/** The election as the elections list reads it. */
const ELECTION_LIST_ITEM = {
  id: ELECTION_ID,
  title: TITLE,
  election_type: 'general',
  start_date: iso(OPENED),
  end_date: iso(END),
  closed_at: null,
  status: 'open',
  positions: OFFICES,
  total_votes: 0,
  meeting_id: 'meeting-annual',
  meeting_title: 'Annual Meeting',
  meeting_date: iso(START),
  is_runoff: false,
  parent_election_id: null,
  runoff_round: 0,
  enable_runoffs: true,
};

// ── Ballot links: a .invalid host, and codes that are not tokens ──

const DREW_LINK_CODE = 'sample-code-not-a-real-ballot-token';
const DREW_LINK = `${APP_HOST}/ballot#token=${DREW_LINK_CODE}`;
const CASEY_LINK_CODE = 'sample-code-for-casey-not-a-token';
const CLOSED_CODE = 'sample-code-after-close';
const EXPIRED_CODE = 'sample-code-expired';
const REPLACED_CODE = 'sample-code-replaced';

/** Four receipts for Drew's four votes and two for Casey's: SHA-256 hex of a fixed phrase. */
const receipt = (n: number) => createHash('sha256').update(`video receipt ${n}`).digest('hex');
const DREW_RECEIPTS = [1, 2, 3, 4].map(receipt);
const CASEY_RECEIPTS = [5, 6].map(receipt);

// ── State ──

const state = {
  signedIn: false,
  drewSubmitted: false,
  lookups: [] as string[],
  tokenBallots: [] as unknown[],
  receiptChecks: [] as unknown[],
  memberBallots: [] as unknown[],
  caseyVoted: [] as string[],
  unexpected: [] as string[],
  unmocked: new Set<string>(),
  logo: '',
};

/** A write this capture does not make: recorded, refused, and failed at the end. */
const refuse = (route: Route, request: Request, path: string) => {
  state.unexpected.push(`${request.method()} ${path}`);
  return json(route, { detail: 'Not in this guide' }, 404);
};

/** Drew may vote on every item; Casey, probationary, on the offices only (her token's snapshot). */
const DREW_ITEMS = ALL_ITEMS;
const CASEY_TOKEN_ITEMS = [PRESIDENT, VICE, TREASURER];
const ballotCandidates = (items: BallotItem[]) =>
  CANDIDATES.filter((c) => items.some((i) => (i.position ?? i.id) === c.position));

const ITEM_TYPE_REASON =
  'This ballot item requires one of these voter types: regular, life. Your current membership type (probationary) does not qualify.';

/** GET /elections/{id}/ballot for Casey: every item, with her standing on each. */
function memberBallot() {
  return {
    election: ballotElection(ALL_ITEMS),
    candidates: CANDIDATES,
    items: ALL_ITEMS.map((item) => {
      const eligible = item.vote_type !== 'approval';
      return {
        ballot_item_id: item.id,
        eligible,
        reason: eligible ? null : ITEM_TYPE_REASON,
        voted: state.caseyVoted.includes(item.id),
      };
    }),
    proxy: null,
  };
}

function lookupAnswer(token: string): { status: number; body: unknown } {
  if (token === DREW_LINK_CODE) {
    if (state.drewSubmitted) return { status: 400, body: { detail: 'This ballot has already been fully submitted' } };
    return {
      status: 200,
      body: { election: ballotElection(DREW_ITEMS), candidates: ballotCandidates(DREW_ITEMS), is_test: false },
    };
  }
  if (token === CASEY_LINK_CODE) {
    return {
      status: 200,
      body: {
        election: ballotElection(CASEY_TOKEN_ITEMS),
        candidates: ballotCandidates(CASEY_TOKEN_ITEMS),
        is_test: false,
      },
    };
  }
  if (token === CLOSED_CODE) return { status: 400, body: { detail: 'Voting has closed' } };
  if (token === EXPIRED_CODE) return { status: 400, body: { detail: 'Voting token has expired' } };
  if (token === REPLACED_CODE) {
    return { status: 400, body: { detail: 'This link was replaced by a newer ballot email' } };
  }
  return { status: 400, body: { detail: 'Invalid voting token' } };
}

function electionsRoute(route: Route, request: Request) {
  const url = new URL(request.url());
  const path = url.pathname.replace(/^\/api\/v1\/elections\/?/, '');
  const method = request.method();

  if (path === '' && method === 'GET' && state.signedIn) return json(route, [ELECTION_LIST_ITEM]);
  if (path === 'ballot/lookup' && method === 'POST') {
    const { token } = request.postDataJSON() as { token: string };
    state.lookups.push(token);
    const { status, body } = lookupAnswer(token);
    return json(route, body, status);
  }
  if (path === 'ballot/vote/bulk' && method === 'POST') {
    const body = request.postDataJSON() as { token: string; votes: { choice?: string }[] };
    state.tokenBallots.push(body);
    if (body.token === DREW_LINK_CODE && !state.drewSubmitted) {
      state.drewSubmitted = true;
      return json(
        route,
        {
          success: true,
          votes_cast: 4,
          abstentions: 1,
          message: 'Ballot submitted successfully. 4 vote(s) cast, 1 abstention(s).',
          receipt_hashes: DREW_RECEIPTS,
        },
        201
      );
    }
    // Casey voted on President in the app: the bulk submit refuses the first item it finds voted.
    if (body.token === CASEY_LINK_CODE && state.caseyVoted.includes(PRESIDENT.id)) {
      return json(route, { detail: `You have already voted on: ${PRESIDENT_TITLE}` }, 400);
    }
    return refuse(route, request, `/elections/${path}`);
  }

  const [id = '', ...rest] = path.split('/');
  const sub = rest.join('/');
  if (id !== ELECTION_ID) {
    if (method !== 'GET') return refuse(route, request, `/elections/${path}`);
    state.unmocked.add(`GET /elections/${path}`);
    return route.fallback();
  }

  if (sub === 'verify-receipt' && method === 'POST') {
    const body = request.postDataJSON() as { receipt: string };
    state.receiptChecks.push(body);
    if (body.receipt === DREW_RECEIPTS[0]) {
      return json(route, {
        verified: true,
        counted: true,
        message: 'Your vote has been recorded and is counted',
        voted_at: iso(VOTED_HOUR),
        position: 'President',
      });
    }
    return json(route, { verified: false, counted: false, message: 'No matching vote found for this receipt' });
  }
  if (!state.signedIn) return refuse(route, request, `/elections/${path}`);
  if (sub === '' && method === 'GET') return json(route, ELECTION);
  if (sub === 'ballot' && method === 'GET') return json(route, memberBallot());
  if (sub === 'ballot/proxies' && method === 'GET') return json(route, { proxies: [], unavailable_reason: null });
  if (sub === 'ballot' && method === 'POST') {
    const body = request.postDataJSON() as { votes: { ballot_item_id: string; choice?: string }[] };
    state.memberBallots.push(body);
    const cast = body.votes.filter((v) => v.choice !== 'abstain').map((v) => v.ballot_item_id);
    state.caseyVoted.push(...cast);
    return json(
      route,
      {
        success: true,
        votes_cast: cast.length,
        abstentions: body.votes.length - cast.length,
        message: `Ballot recorded. ${cast.length} vote(s) cast, ${body.votes.length - cast.length} item(s) left open.`,
        receipt_hashes: CASEY_RECEIPTS,
      },
      201
    );
  }
  if (method !== 'GET') return refuse(route, request, `/elections/${path}`);
  state.unmocked.add(`GET /elections/${path}`);
  return route.fallback();
}

async function mockVoting(page: Page) {
  await mockApi(page, { empty: true, permissions: MEMBER_PERMISSIONS });
  // Every request that reaches here was answered by no route of this guide's
  // and would get the fixtures' generic answer; it is recorded, and fails the run.
  await page.route('**/api/v1/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, '');
    if (request.method() === 'GET') state.unmocked.add(`GET ${path}`);
    else state.unexpected.push(`${request.method()} ${path}`);
    return route.fallback();
  });
  // The routes below are registered later, so they win where they overlap.
  // The side navigation asks whether the Hours Board is switched on.
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route(
    (url) => url.pathname === '/api/v1/elections' || url.pathname.startsWith('/api/v1/elections/'),
    (route) => electionsRoute(route, route.request())
  );
  await page.route('**/api/v1/auth/me', (route) =>
    state.signedIn ? json(route, CASEY_RECORD) : json(route, { detail: 'Not authenticated' }, 401)
  );
  await page.route('**/api/v1/auth/branding', (route) =>
    json(route, { name: DEPARTMENT, logo: state.logo, navigation_layout: 'left' })
  );
  await page.route('**/api/v1/auth/session-settings', (route) =>
    json(route, {
      session_timeout_minutes: 15,
      password_max_age_days: 90,
      session_ends_at: new Date(NOW.getTime() + 11 * 3_600_000).toISOString(),
      is_kiosk: false,
      kiosk_available: true,
    })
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
  await page.route('**/api/v1/organization/modules', (route) => {
    if (route.request().method() !== 'GET') return refuse(route, route.request(), '/organization/modules');
    return json(route, { enabled_modules: enabledModules(), module_settings: MODULE_SETTINGS, configured: true });
  });
  await page.route(
    (url) => url.pathname === '/api/v1/system-notices',
    (route) => json(route, [])
  );
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/integrations/weather/active-alerts', (route) => json(route, []));
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/training/module-config/config', (route) =>
    json(route, { organization_id: ORG_ID, practical_skills_method: 'skills_testing' })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/users/leave-requests/summary', (route) =>
    json(route, { requests_enabled: false, to_decide: 0, waiting_on_me: 0 })
  );
  // The election page's look for events on the meeting day.
  await page.route(
    (url) => url.pathname === '/api/v1/events',
    (route) => json(route, [])
  );
  await page.route('**/api/v1/messages/inbox**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return json(route, path.endsWith('/unread-count') ? { unread_count: 0 } : []);
  });
  // The inbox Drew opens his ballot from, on the app's own origin.
  await page.route('**/ballot-email', (route) => route.fulfill({ contentType: 'text/html', body: ballotEmail() }));
}

/** The ballot email, worded and laid out as the default ballot_notification template renders it. */
function ballotEmail(): string {
  const opens = emailDate(OPENED);
  const closes = emailDate(END);
  const meeting = emailDate(START);
  const items = [
    [PRESIDENT_TITLE, 'Officer Election', 'choose a candidate'],
    [VICE_TITLE, 'Officer Election', 'choose a candidate'],
    [CAMERA_TITLE, 'General Vote', 'approve or deny'],
    [BYLAW_TITLE, 'General Vote', 'approve or deny'],
    ['Treasurer', 'Officer Election', 'choose a candidate'],
  ]
    .map(([title, type, does]) => `<li><strong>${title}</strong> &mdash; ${type} (${does})</li>`)
    .join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8" />
<title>Ballot Available: ${TITLE}</title>
<style>
  body { margin: 0; background: #e5e7eb; font-family: -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #334155; }
  .client { display: flex; min-height: 100vh; }
  .folders { width: 200px; background: #1f2937; color: #e5e7eb; padding: 20px 16px; font-size: 14px; }
  .folders p { margin: 0 0 12px 0; }
  .folders .on { background: #374151; border-radius: 6px; padding: 6px 10px; margin-left: -10px; font-weight: 600; }
  .reader { flex: 1; overflow: auto; max-height: 100vh; }
  .headers { background: #ffffff; border-bottom: 1px solid #d1d5db; padding: 16px 28px; }
  .headers h1 { margin: 0 0 8px 0; font-size: 20px; color: #0f172a; }
  .headers p { margin: 2px 0; font-size: 14px; color: #475569; }
  .mail { background: #eef0f3; padding: 24px 16px 40px 16px; }
  .container { max-width: 600px; margin: 0 auto; }
  .masthead { text-align: center; padding: 0 0 16px 0; font-size: 14px; font-weight: 700; color: #0f172a; }
  .tab { display: flex; justify-content: space-between; background: #4338ca; color: #ffffff; border-radius: 12px 12px 0 0; padding: 11px 24px; font-size: 13px; }
  .tab b { font-size: 12px; letter-spacing: 0.12em; text-transform: uppercase; }
  .summary { background: #eef2ff; padding: 20px 24px 22px 24px; }
  .summary h2 { margin: 0; font-size: 24px; color: #0f172a; }
  .summary p { margin: 6px 0 0 0; font-weight: 600; }
  .content { background: #ffffff; border-radius: 0 0 12px 12px; padding: 22px 24px 24px 24px; }
  .content p { margin: 0 0 18px 0; line-height: 1.6; }
  .facts { display: flex; gap: 16px; margin: 0 0 6px 0; }
  .fact { flex: 1; padding: 0 0 16px 0; }
  .fact-label { margin: 0 0 3px 0 !important; font-size: 12px; font-weight: 600; color: #4b5563; }
  .fact-value { margin: 0 !important; font-weight: 600; color: #0f172a; }
  .content h3 { margin: 8px 0 10px 0; padding: 0 0 8px 0; font-size: 16px; color: #0f172a; border-bottom: 1px solid #e5e7eb; }
  .content ul { margin: 0 0 22px 0; padding-left: 22px; }
  .content li { margin: 0 0 8px 0; line-height: 1.6; }
  .cta { display: block; background: #4338ca; color: #ffffff; text-align: center; font-weight: 700; padding: 15px 12px; border-radius: 8px; text-decoration: none; margin: 24px 0 0 0; }
  .action-link { margin: 12px 0 18px 0 !important; font-size: 12px; color: #4b5563; word-break: break-all; }
  .callout { background: #eff6ff; border-radius: 12px; padding: 16px 24px; margin: 12px 0 0 0; }
  .callout b { display: block; color: #1e40af; font-size: 15px; }
  .callout span { color: #1e3a8a; font-size: 15px; }
  .footer { text-align: center; font-size: 12px; color: #4b5563; padding: 18px 8px 4px 8px; }
</style></head>
<body><div class="client">
  <nav class="folders" aria-label="Mail folders"><p class="on">Inbox</p><p>Sent</p><p>Archive</p></nav>
  <main class="reader">
    <section class="headers" aria-label="Message headers">
      <h1>Ballot Available: ${TITLE}</h1>
      <p><strong>From:</strong> ${DEPARTMENT} &lt;elections@riverbend.example.org&gt;</p>
      <p><strong>To:</strong> ${DREW.name} &lt;${DREW.email}&gt;</p>
    </section>
    <div class="mail"><div class="container" role="article" aria-label="Ballot Available: ${TITLE}">
      <div class="masthead">${DEPARTMENT}</div>
      <div class="tab"><b>Ballot open</b><span>Closes ${closes}</span></div>
      <div class="summary"><h2>${TITLE}</h2><p>Voting closes ${closes}</p></div>
      <div class="content" data-testid="email-body">
        <p>Hello ${DREW.name}, a ballot is now available for your review and vote.</p>
        <div class="facts">
          <div class="fact"><p class="fact-label">Voting opens</p><p class="fact-value">${opens}</p></div>
          <div class="fact"><p class="fact-label">Voting closes</p><p class="fact-value">${closes}</p></div>
        </div>
        <div class="facts"><div class="fact"><p class="fact-label">Meeting date</p><p class="fact-value">${meeting}</p></div></div>
        <h3>Your ballot items</h3>
        <ul>${items}</ul>
        <p>${MESSAGE}</p>
        <a class="cta" href="${DREW_LINK}">Vote Now</a>
        <p class="action-link">Or open this link: ${DREW_LINK}</p>
        <p>If you have any questions, please contact your election administrator:<br/>
        <strong>${SECRETARY.name}</strong> (${SECRETARY.email})</p>
      </div>
      <div class="callout" data-testid="link-notice"><b>This link is yours alone</b><span>It opens your ballot. Don't forward this email: anyone with the link can vote as you.</span></div>
      <div class="footer">This is an automated message from ${DEPARTMENT}.</div>
    </div></div>
  </main>
</div></body></html>`;
}

/** A plain round logo, drawn on the app origin. */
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
    g.fillText('RFD', 128, 132);
    return canvas.toDataURL('image/png');
  });
  if (!url) throw new Error('could not draw the logo');
  return url;
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 12-elections-04-voting', async ({ page }) => {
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
  await page.clock.setFixedTime(NOW);
  await mockVoting(page);

  // Off camera: draw the logo on the app origin, then open Drew's inbox.
  await page.goto('/privacy');
  state.logo = await drawLogo(page);
  await page.evaluate((id) => localStorage.setItem(`logbook.learning-prompt-dismissed.v1.${id}`, '1'), CASEY_ID);
  const devOrigin = new URL(page.url()).origin;
  /** Nothing on screen carries the dev server's address. */
  const noDevOrigin = () => expect(page.locator('body')).not.toContainText(devOrigin);

  await page.goto('/ballot-email');
  const email = page.getByRole('article', { name: `Ballot Available: ${TITLE}` });
  await email.waitFor();
  await settle(page);

  const main = page.getByRole('main');
  const group = (title: string) => page.getByRole('group', { name: `Voting options for ${title}`, exact: true });
  const abstain = (title: string) =>
    group(title).getByRole('radio', { name: 'Abstain (Do not vote on this item)', exact: true });
  const submit = page.getByRole('button', { name: 'Submit Ballot', exact: true });
  const submitHelp = page.locator('#ballot-submit-help');
  const confirmBallot = page.getByRole('dialog', { name: 'Confirm Your Ballot' });
  /**
   * Open a ballot link in a fresh page load. The query string only makes each
   * load a new document: the page reads the code from the fragment and clears
   * both from the address bar.
   */
  let opened = 0;
  const openLink = async (code: string) => {
    opened += 1;
    await page.goto(`/ballot?open=${opened}#token=${code}`);
    await expect(page).toHaveURL(/\/ballot$/);
  };

  await recordShots(page, '12-elections-04-voting', async (shot) => {
    // ── The ballot email ──

    await shot('intro', async () => {
      await expect(page.getByRole('heading', { name: `Ballot Available: ${TITLE}`, level: 1 })).toBeVisible();
      await expect(page.getByText(`${DREW.name} <${DREW.email}>`)).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('email', async () => {
      const body = page.getByTestId('email-body');
      await expect(body).toContainText(`Voting opens${emailDate(OPENED)}`);
      await centre(page, body.getByRole('heading', { name: 'Your ballot items' }));
      await expect(body.getByRole('listitem')).toHaveCount(5);
      await page.waitForTimeout(2000);
      await centre(page, body.getByRole('link', { name: 'Vote Now' }));
    });

    await shot('link', async () => {
      await centre(page, page.getByTestId('link-notice'));
      await expect(page.getByText(`Or open this link: ${DREW_LINK}`)).toBeVisible();
      await noDevOrigin();
    });

    // ── The ballot page ──

    await shot('ballot', async () => {
      // The link's host is .invalid; the tap opens the same path on the app here.
      const voteNow = page.getByRole('link', { name: 'Vote Now' });
      await voteNow.evaluate((a) => a.addEventListener('click', (e) => e.preventDefault()));
      await tap(page, voteNow);
      await openLink(DREW_LINK_CODE);
      await page.getByRole('heading', { name: TITLE, level: 1 }).waitFor({ timeout: 15_000 });
      await settle(page);
      expect(state.lookups).toEqual([DREW_LINK_CODE]);
      await expect(page.getByText(DESCRIPTION)).toBeVisible();
      await expect(page.getByText(/^Meeting Date: /)).toBeVisible();
    });

    await shot('items', async () => {
      for (const item of ALL_ITEMS) await expect(group(item.title)).toBeVisible();
      await expect(page.getByRole('radio', { checked: true })).toHaveCount(0);
      await expect(submit).toBeDisabled();
      await centre(page, submit);
      await expect(submitHelp).toHaveText(
        `5 items still need a selection or Abstain: ${ALL_ITEMS.map((i) => i.title).join(', ')}.`
      );
      await page.waitForTimeout(1500);
      await centre(page, group(PRESIDENT_TITLE));
    });

    await shot('candidates', async () => {
      await expect(group(PRESIDENT_TITLE)).toContainText('Eight years on the board');
      await tap(page, group(PRESIDENT_TITLE).getByRole('radio', { name: /^Dana Morales/ }));
      await expect(group(PRESIDENT_TITLE).getByRole('radio', { name: /^Dana Morales/ })).toBeChecked();
      await tap(page, group(VICE_TITLE).getByRole('radio', { name: 'Priya Nandakumar', exact: true }));
      await expect(group(VICE_TITLE).getByRole('radio', { name: 'Priya Nandakumar', exact: true })).toBeChecked();
    });

    await shot('questions', async () => {
      await centre(page, group(CAMERA_TITLE));
      await tap(page, group(CAMERA_TITLE).getByRole('radio', { name: 'Approve', exact: true }));
      await tap(page, group(BYLAW_TITLE).getByRole('radio', { name: 'Deny', exact: true }));
      await expect(group(BYLAW_TITLE).getByRole('radio', { name: 'Deny', exact: true })).toBeChecked();
    });

    await shot('abstain', async () => {
      const treasurer = group('Treasurer');
      await centre(page, treasurer);
      await expect(treasurer.getByRole('radio')).toHaveCount(1);
      await expect(page.getByRole('radio', { name: 'Write-in' })).toHaveCount(0);
      await tap(page, abstain('Treasurer'));
      await expect(abstain('Treasurer')).toBeChecked();
    });

    // ── Review and submit ──

    await shot('review', async () => {
      await expect(submit).toBeEnabled();
      await expect(submitHelp).toHaveText('You will have a chance to review your choices before they are submitted.');
      await centre(page, submit);
      await page.waitForTimeout(800);
      await tap(page, submit);
      await confirmBallot.waitFor();
      await expect(confirmBallot).toContainText('Once you cast your ballot, you cannot change it.');
      for (const [title, choice] of [
        [PRESIDENT_TITLE, 'Dana Morales'],
        [VICE_TITLE, 'Priya Nandakumar'],
        [CAMERA_TITLE, 'Approve'],
        [BYLAW_TITLE, 'Deny'],
        ['Treasurer', 'Abstain (No Vote)'],
      ] as const) {
        await expect(confirmBallot).toContainText(`${title}${choice}`);
      }
      await expect(confirmBallot.getByRole('button', { name: 'Change Ballot', exact: true })).toBeVisible();
      expect(state.tokenBallots).toEqual([]);
    });

    await shot('cast', async () => {
      await tap(page, confirmBallot.getByRole('button', { name: 'Cast Ballot', exact: true }));
      await expect
        .poll(() => state.tokenBallots)
        .toEqual([
          {
            token: DREW_LINK_CODE,
            votes: [
              { ballot_item_id: PRESIDENT.id, choice: DANA_ID },
              { ballot_item_id: VICE.id, choice: PRIYA_ID },
              { ballot_item_id: CAMERA.id, choice: 'approve' },
              { ballot_item_id: BYLAW.id, choice: 'deny' },
              { ballot_item_id: TREASURER_ID, choice: 'abstain' },
            ],
          },
        ]);
      await page.getByRole('heading', { name: 'Ballot Submitted', level: 1 }).waitFor();
      await expect(page.getByText('Ballot submitted successfully. 4 vote(s) cast, 1 abstention(s).')).toBeVisible();
      await expect(page.getByText('Your ballot has been securely recorded.')).toBeVisible();
    });

    await shot('receipt', async () => {
      const label = page.getByText('Vote Receipt', { exact: true });
      await centre(page, label);
      for (const hash of DREW_RECEIPTS) await expect(page.getByText(hash, { exact: true })).toBeVisible();
      await expect(
        page.getByText('Save this receipt to verify your vote was counted. It cannot reveal how you voted.')
      ).toBeVisible();
    });

    await shot('verify', async () => {
      const form = page.getByRole('region', { name: 'Verify a vote receipt' });
      await centre(page, form);
      const field = form.getByRole('textbox', { name: 'Receipt' });
      await tap(page, field);
      await field.fill(DREW_RECEIPTS[0] ?? '');
      await page.waitForTimeout(600);
      await tap(page, form.getByRole('button', { name: 'Verify', exact: true }));
      await expect.poll(() => state.receiptChecks).toEqual([{ receipt: DREW_RECEIPTS[0] }]);
      const result = form.getByRole('status');
      await expect(result).toContainText('Vote counted');
      await expect(result).toContainText('Your vote has been recorded and is counted');
      await expect(result).toContainText(/Recorded .*7:00\sPM/);
      await expect(result).toContainText('Position: President');
      await centre(page, result);
    });

    await shot('anonymous', async () => {
      await page.waitForTimeout(1500);
      await centre(page, page.getByRole('heading', { name: 'Ballot Submitted', level: 1 }));
    });

    // ── What a link refuses ──

    await shot('used', async () => {
      await openLink(DREW_LINK_CODE);
      const done = page.getByRole('heading', { name: "You've already voted", level: 1 });
      await done.waitFor();
      await expect(
        page.getByText(
          'This ballot has already been submitted, so your vote is recorded. Each voting link can only be used once.'
        )
      ).toBeVisible();
      await expect(
        page.getByText(
          'To check a vote receipt you saved, sign in and open this election under Elections, then use "Verify a vote receipt".'
        )
      ).toBeVisible();
      await expect(submit).toHaveCount(0);
    });

    await shot(
      'dead-links',
      async () => {
        await openLink(CLOSED_CODE);
        await page.getByRole('heading', { name: 'Voting has closed', level: 1 }).waitFor();
        await expect(
          page.getByText('Voting has closed for this election. Results will be shared by your organization.')
        ).toBeVisible();
        await page.waitForTimeout(3000);
        await openLink(EXPIRED_CODE);
        await page.getByText('Voting token has expired', { exact: true }).waitFor();
        await expect(page.getByRole('heading', { name: 'Unable to Load Ballot', level: 1 })).toBeVisible();
        await expect(
          page.getByText("If you think this is a mistake, contact your organization's secretary.")
        ).toBeVisible();
        await page.waitForTimeout(3000);
        await openLink(REPLACED_CODE);
        await page
          .getByText(
            'This link was replaced by a newer ballot email. Open your most recent ballot email and use the link there.'
          )
          .waitFor();
        expect(state.lookups).toEqual([DREW_LINK_CODE, DREW_LINK_CODE, CLOSED_CODE, EXPIRED_CODE, REPLACED_CODE]);
      },
      async () => {
        // Casey signs in on her own device.
        state.signedIn = true;
        await page.evaluate(() => localStorage.setItem('has_session', '1'));
        await page.goto(`/elections/${ELECTION_ID}`);
        await main.getByRole('heading', { name: TITLE, level: 1 }).waitFor({ timeout: 15_000 });
        await main.getByRole('heading', { name: 'Cast Your Vote' }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    // ── Voting in the app ──

    await shot('signed-in', async () => {
      await expect(main.getByRole('navigation', { name: 'Election sections' })).toHaveCount(0);
      await expect(main.getByRole('button', { name: 'Close Election', exact: true })).toHaveCount(0);
      await page.waitForTimeout(1500);
      await centre(page, main.getByRole('heading', { name: 'Cast Your Vote' }));
      await expect(
        main.getByText(
          'Make a selection or choose Abstain on each item. An item you abstain on stays open to vote on later.'
        )
      ).toBeVisible();
    });

    await shot('ineligible', async () => {
      const camera = main.locator('div.card').filter({ hasText: CAMERA_TITLE });
      await centre(page, camera);
      await expect(main.getByText(ITEM_TYPE_REASON)).toHaveCount(2);
      await expect(group(CAMERA_TITLE)).toHaveCount(0);
      await expect(group(BYLAW_TITLE)).toHaveCount(0);
      await page.waitForTimeout(1200);
      await centre(page, main.locator('div.card').filter({ hasText: BYLAW_TITLE }));
    });

    const castDialog = page.getByRole('dialog', { name: 'Cast your ballot' });
    await shot('in-app-choose', async () => {
      await centre(page, group(PRESIDENT_TITLE));
      const luis = group(PRESIDENT_TITLE).getByRole('radio', { name: 'Luis Ortega', exact: true });
      const priya = group(VICE_TITLE).getByRole('radio', { name: 'Priya Nandakumar', exact: true });
      await tap(page, luis);
      await expect(luis).toBeChecked();
      await tap(page, priya);
      await expect(priya).toBeChecked();
      await tap(page, abstain('Treasurer'));
      await expect(abstain('Treasurer')).toBeChecked();
      await expect(luis).toBeChecked();
      const cast = main.getByRole('button', { name: 'Cast Ballot', exact: true });
      await expect(cast).toBeEnabled();
      await tap(page, cast);
      await castDialog.waitFor();
      await expect(castDialog).toContainText(
        `${PRESIDENT_TITLE}: Luis Ortega; ${VICE_TITLE}: Priya Nandakumar; Treasurer: Abstain (No Vote). Votes cannot be changed once cast; an item you abstain on stays open to vote on later.`
      );
      await expect(castDialog.getByRole('button', { name: 'Change ballot', exact: true })).toBeVisible();
      expect(state.memberBallots).toEqual([]);
    });

    await shot(
      'in-app-cast',
      async () => {
        await tap(page, castDialog.getByRole('button', { name: 'Cast ballot', exact: true }));
        await expect
          .poll(() => state.memberBallots)
          .toEqual([
            {
              votes: [
                { ballot_item_id: PRESIDENT.id, choice: LUIS_ID },
                { ballot_item_id: VICE.id, choice: PRIYA_ID },
                { ballot_item_id: TREASURER_ID, choice: 'abstain' },
              ],
            },
          ]);
        await expect(
          page.getByRole('status').filter({ hasText: 'Ballot recorded. 2 vote(s) cast, 1 item(s) left open.' }).first()
        ).toBeVisible();
        await expect(main.getByText('You have already voted on this item.')).toHaveCount(2);
        await expect(group('Treasurer')).toBeVisible();
        const receipts = main.getByTestId('ballot-receipts');
        for (const hash of CASEY_RECEIPTS) await expect(receipts.getByText(hash, { exact: true })).toBeVisible();
        await centre(page, main.getByText('You have already voted on this item.').first());
        await page.waitForTimeout(1500);
        await centre(page, receipts);
      },
      async () => {
        // Casey opens the link from her ballot email.
        await openLink(CASEY_LINK_CODE);
        await page.getByRole('heading', { name: TITLE, level: 1 }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    // ── One vote per item ──

    await shot('twice', async () => {
      await expect(group(CAMERA_TITLE)).toHaveCount(0);
      await tap(page, group(PRESIDENT_TITLE).getByRole('radio', { name: 'Luis Ortega', exact: true }));
      await tap(page, group(VICE_TITLE).getByRole('radio', { name: 'Priya Nandakumar', exact: true }));
      await tap(page, abstain('Treasurer'));
      await tap(page, submit);
      await confirmBallot.waitFor();
      await tap(page, confirmBallot.getByRole('button', { name: 'Cast Ballot', exact: true }));
      await expect
        .poll(() => state.tokenBallots.slice(1))
        .toEqual([
          {
            token: CASEY_LINK_CODE,
            votes: [
              { ballot_item_id: PRESIDENT.id, choice: LUIS_ID },
              { ballot_item_id: VICE.id, choice: PRIYA_ID },
              { ballot_item_id: TREASURER_ID, choice: 'abstain' },
            ],
          },
        ]);
      const refusal = page.getByRole('alert').filter({ hasText: `You have already voted on: ${PRESIDENT_TITLE}` });
      await refusal.waitFor();
      await expect(confirmBallot).toHaveCount(0);
      await centre(page, refusal);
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
