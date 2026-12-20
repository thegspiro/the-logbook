import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Fire Chief & Department Leadership, Chapter 3 — "Monitoring Attendance", on a
 * landscape tablet. The re-shoot the 2026-11-29 production note asks for: the
 * event page is in tabs now.
 *
 * Signed in as Avery Brooks with exactly the seeded Chief position's grants.
 * Tonight's drill starts at 7; the browser's clock is fixed at 6:56 PM, with
 * check-in open since 6.
 *
 * - The drill's summary strip and its Attendance tab, then the Checked in and
 *   Not checked in filters.
 * - More → Monitoring Dashboard. The numbers follow
 *   `EventService.get_check_in_monitoring_stats`: the rate is out of the
 *   department's eligible members (not the RSVPs), the average is minutes
 *   before the start, a tap ten or more minutes early is listed as early, and
 *   the ten most recent check-ins are newest first. Each poll after the first
 *   checks one more member in, so the feed moves as the page refreshes itself.
 * - Events Administration on Check-ins → Card Check-ins, with the ID-card
 *   integration connected and tonight's kiosk taps.
 *
 * Events serialize snake_case; the admin-hub summary and the card taps are
 * camelCase. Every name is invented, and every email is at example.com.
 */

const SCREEN = { width: 1180, height: 820 };
const ORG = 'org-1';
const ME = TEST_USER.id;
const TODAY = zoneDay(0);
const iso = (d: Date) => d.toISOString();
const at = (offset: number, hour: number, minute = 0) => iso(zoned(zoneDay(offset), hour, minute));
const NOW = zoned(TODAY, 18, 56);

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
const RILEY = person('u-park', 'Riley', 'Park');
const JORDAN = person('u-reyes', 'Jordan', 'Reyes');
const ELLIS = person('u-ellis', 'Morgan', 'Ellis');
const QUINN = person('u-hale', 'Quinn', 'Hale');
const TERRY = person('u-vance', 'Terry', 'Vance');
const DREW = person('u-patel', 'Drew', 'Patel');
const JAMIE = person('u-ortiz', 'Jamie', 'Ortiz');
const TAYLOR = person('u-kim', 'Taylor', 'Kim');
const SKY = person('u-larsen', 'Sky', 'Larsen');
const PAT = person('u-moreno', 'Pat', 'Moreno', 'lieutenant');
const DANA = person('u-whitfield', 'Dana', 'Whitfield', 'lieutenant');
const SAM = person('u-okafor', 'Sam', 'Okafor', 'engineer');

/** Twelve going, two not going. */
const GOING = [AVERY, CASEY, RILEY, JORDAN, ELLIS, QUINN, TERRY, DREW, JAMIE, TAYLOR, SKY, PAT];
const NOT_GOING = [DANA, SAM];
const EVERYONE = [...GOING, ...NOT_GOING];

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

// ── Tonight's drill ─────────────────────────────────────────────────────────

// ── Tonight's drill ─────────────────────────────────────────────────────────

const DRILL_ID = 'evt-drill';
const DRILL = 'Hose and Ladder Drill';
const BAY = 'Station 2 Apparatus Bay';
const START = zoned(TODAY, 19, 0);
const END = zoned(TODAY, 21, 0);
/** Department members whose status lets them attend events, as the monitoring view counts them. */
const ELIGIBLE = 38;
/** EventService.EARLY_CHECK_IN_WARNING_MINUTES. */
const EARLY_MINUTES = 10;

/** Who has checked in by 6:56 PM, and at what minute past six. */
const ARRIVED: [Person, number][] = [
  [CASEY, 18],
  [AVERY, 38],
  [RILEY, 44],
  [JORDAN, 49],
  [ELLIS, 51],
  [PAT, 53],
  [DREW, 55],
];
/** Checked in by the polls after the first, one per poll, "just now". */
const LATER = [JAMIE, TAYLOR, SKY];

const state = { polls: 0 };

const arrivedCount = () => ARRIVED.length + Math.min(LATER.length, Math.max(0, state.polls - 1));
function checkedInAt(p: Person): string | null {
  const early = ARRIVED.find(([who]) => who.id === p.id);
  if (early) return iso(zoned(TODAY, 18, early[1]));
  const later = LATER.indexOf(p);
  // Ten seconds apart, the newest last, so the feed (newest first) puts each
  // new arrival on top rather than in roster order behind a shared timestamp.
  if (later >= 0 && later < arrivedCount() - ARRIVED.length) {
    return iso(new Date(NOW.getTime() - (LATER.length - later) * 10_000));
  }
  return null;
}
const minutesEarly = (inAt: string) => {
  const minutes = Math.trunc((START.getTime() - new Date(inAt).getTime()) / 60_000);
  return minutes > 0 ? minutes : null;
};

function rsvp(p: Person, i: number) {
  const going = GOING.includes(p);
  const inAt = going ? checkedInAt(p) : null;
  const responded = at(-6 + (i % 4), 12, 5 * i);
  return {
    id: `rsvp-${p.id}`,
    event_id: DRILL_ID,
    user_id: p.id,
    status: going ? 'going' : 'not_going',
    guest_count: 0,
    notes: null,
    responded_at: responded,
    updated_at: inAt ?? responded,
    checked_in: inAt !== null,
    checked_in_at: inAt,
    checked_out_at: null,
    user_name: nameOf(p),
    user_email: emailOf(p),
    excuse_request_status: null,
  };
}
const rsvps = () => EVERYONE.map(rsvp);

function stats() {
  const list = rsvps();
  return {
    event_id: DRILL_ID,
    total_rsvps: list.length,
    going_count: list.filter((r) => r.status === 'going').length,
    not_going_count: list.filter((r) => r.status === 'not_going').length,
    maybe_count: 0,
    checked_in_count: list.filter((r) => r.checked_in).length,
    total_guests: 0,
  };
}

/** CheckInMonitoringStats, computed the way get_check_in_monitoring_stats does. */
function monitoring() {
  const checked = rsvps()
    .filter((r) => r.checked_in && r.checked_in_at)
    .sort((a, b) => String(b.checked_in_at).localeCompare(String(a.checked_in_at)));
  const entries = checked.map((r) => ({
    user_id: r.user_id,
    user_name: r.user_name,
    user_email: r.user_email,
    checked_in_at: r.checked_in_at,
    rsvp_status: r.status,
    guest_count: 0,
    early_check_in_minutes: minutesEarly(String(r.checked_in_at)),
    check_in_overridden: false,
  }));
  const early = entries
    .filter((e) => e.early_check_in_minutes !== null && e.early_check_in_minutes >= EARLY_MINUTES)
    .sort((a, b) => (b.early_check_in_minutes ?? 0) - (a.early_check_in_minutes ?? 0));
  const before = checked.map((r) => (START.getTime() - new Date(String(r.checked_in_at)).getTime()) / 60_000);
  const average = before.length ? before.reduce((sum, m) => sum + m, 0) / before.length : null;
  return {
    event_id: DRILL_ID,
    event_name: DRILL,
    event_type: 'training',
    created_by_name: nameOf(CASEY),
    start_datetime: iso(START),
    end_datetime: iso(END),
    is_check_in_active: true,
    check_in_window_start: iso(zoned(TODAY, 18, 0)),
    check_in_window_end: iso(END),
    total_eligible_members: ELIGIBLE,
    total_rsvps: EVERYONE.length,
    total_checked_in: checked.length,
    check_in_rate: Math.round((checked.length / ELIGIBLE) * 100 * 100) / 100,
    recent_check_ins: entries.slice(0, 10),
    early_check_ins: early,
    early_check_in_count: early.length,
    early_check_in_threshold_minutes: EARLY_MINUTES,
    avg_check_in_time_minutes: average === null ? null : Math.round(average * 100) / 100,
    last_check_in_at: checked[0]?.checked_in_at ?? null,
  };
}

function drill() {
  return {
    id: DRILL_ID,
    organization_id: ORG,
    title: DRILL,
    description: 'Advancing a charged 1¾-inch line up the interior stairs, then ground ladder throws.',
    event_type: 'training',
    start_datetime: iso(START),
    end_datetime: iso(END),
    location_id: 'loc-bay',
    location: null,
    location_name: BAY,
    requires_rsvp: true,
    rsvp_deadline: iso(zoned(TODAY, 12, 0)),
    allowed_rsvp_statuses: ['going', 'not_going'],
    is_mandatory: false,
    counts_toward_attendance: false,
    allow_guests: false,
    ask_dietary_restrictions: false,
    attendee_visibility: null,
    send_reminders: true,
    reminder_target: 'going',
    reminder_schedule: [24],
    check_in_window_type: 'flexible',
    check_in_minutes_before: 60,
    check_in_minutes_after: 15,
    check_in_opens_at: iso(zoned(TODAY, 18, 0)),
    check_in_closes_at: iso(END),
    require_checkout: false,
    allow_guest_check_in: false,
    guest_check_in_creates_prospect: false,
    custom_fields: {},
    attachments: [],
    is_recurring: false,
    is_draft: false,
    is_cancelled: false,
    going_count: GOING.length,
    occupied_seats: GOING.length,
    rsvp_count: EVERYONE.length,
    user_rsvp_status: 'going',
    user_attended: true,
    attendance_finalized_at: null,
    attendance_finalized_by_name: null,
    organizer_name: nameOf(CASEY),
    created_by_name: nameOf(CASEY),
    can_manage_organizers: false,
    can_review_attendance_requests: false,
    attendance_access: 'events_manager',
    can_correct_attendance_times: true,
    can_edit_event: true,
    can_reopen_attendance: true,
    can_view_attendees: true,
    created_at: at(-14, 9),
    updated_at: at(-14, 9),
  };
}

// ── Events Administration ───────────────────────────────────────────────────

/** Events Administration's header, camelCase as admin_hub_service.py serializes it. */
const HUB_SUMMARY = {
  moduleKey: 'events',
  generatedAt: iso(NOW),
  timezone: ZONE,
  metrics: [
    { key: 'upcoming_events', label: 'Upcoming', value: '5', context: 'in the next 30 days', fixed: false },
    { key: 'rsvps_this_week', label: 'RSVPs this week', value: '14', context: '12 going', fixed: false },
    {
      key: 'check_ins_logged',
      label: 'Check-ins logged',
      value: '47',
      context: 'logged in the last 30 days',
      fixed: false,
    },
    { key: 'needs_attention', label: 'Needs attention', value: '1', context: '1 item', fixed: true },
  ],
  // admin_hub_service's pending_event_requests item, word for word.
  attention: [
    {
      key: 'pending_event_requests',
      title: '2 public event requests awaiting a reply',
      detail: 'oldest waiting 3 days',
      actionLabel: 'Open requests',
      href: '/events/admin?tab=requests',
      severity: 'critical',
      count: 2,
      oldestAgeDays: 3,
    },
  ],
};

/** Tonight's kiosk taps in the apparatus bay: one per member checked in by card. */
const TAPPED: [Person, number][] = [
  [DREW, 55],
  [PAT, 53],
  [ELLIS, 51],
  [JORDAN, 49],
  [RILEY, 44],
];
const TAPS = TAPPED.map(([p, minute], i) => ({
  id: `tap-${i}`,
  tappedAt: iso(zoned(TODAY, 18, minute)),
  outcome: 'checked_in',
  source: 'kiosk',
  tagId: `card-${p.id}`,
  cardUidPreview: `04:A1:••:${String(10 + i)}`,
  cardLabel: null,
  unknownCardKey: null,
  userId: p.id,
  memberName: nameOf(p),
  locationId: 'loc-bay',
  locationName: BAY,
  operatorId: null,
  operatorName: null,
  targetType: 'event',
  targetId: DRILL_ID,
  targetName: DRILL,
}));

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/auth/me', (route) => json(route, CHIEF));

  // ── The sidebar's own reads, so the menu is the same on every run ──
  await page.route('**/api/v1/organization/modules', (route) => json(route, MODULES));
  await page.route('**/api/v1/integrations/connected**', (route) =>
    json(route, [{ integration_type: 'nfc-id-cards', status: 'connected', enabled: true }])
  );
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
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/users/'),
    (route) => {
      const path = new URL(route.request().url()).pathname.replace(/^\/api\/v1\/users\//, '');
      if (path === 'leave-requests/summary') {
        return json(route, { requests_enabled: false, to_decide: 0, waiting_on_me: 0 });
      }
      if (path === 'me/crew') return json(route, { members: [] });
      return route.fallback();
    }
  );
  await page.route('**/api/v1/messages/inbox**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return json(route, path.endsWith('/unread-count') ? { unread_count: 0 } : []);
  });
  await page.route('**/api/v1/notifications/my?**', (route) => json(route, { logs: [], total: 0, skip: 0, limit: 10 }));
  await page.route('**/api/v1/notifications/my/unread-count**', (route) => json(route, { unread_count: 0 }));
  await page.route('**/api/v1/notifications/my/unread-by-category**', (route) => json(route, { categories: {} }));
  await page.route('**/api/v1/operational-ranks**', (route) => json(route, []));
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, { shift_reports_enabled: true }));
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/scheduling/my-hours-history**', (route) =>
    json(route, { current_month: { hours: 0, shifts: 0, calls: 0 }, months: [], years: [], all_time: { hours: 0 } })
  );
  await page.route('**/api/v1/meetings/waiver-requests/**', (route) => json(route, { detail: 'Not found' }, 404));
  await page.route('**/api/v1/apparatus-events/events/**', (route) => json(route, { detail: 'Not found' }, 404));
  await page.route('**/api/v1/admin-hub/events/summary**', (route) => json(route, HUB_SUMMARY));
  await page.route('**/api/v1/nfc-activity/event-taps**', (route) =>
    json(route, { items: TAPS, total: TAPS.length, limit: 50, offset: 0 })
  );

  // ── Events ──
  await page.route(
    (url) => url.pathname === '/api/v1/events' || url.pathname.startsWith('/api/v1/events/'),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname.replace(/^\/api\/v1\/events/, '').replace(/^\//, '');
      if (path === '' || path === 'missed-mandatory' || path === 'templates') return json(route, []);

      const [id = '', ...rest] = path.split('/');
      const sub = rest.join('/');
      if (id !== DRILL_ID) return route.fallback();

      if (sub === '') return json(route, drill());
      if (sub === 'rsvps') return json(route, rsvps());
      if (sub === 'stats') return json(route, stats());
      if (sub === 'check-in-monitoring') {
        state.polls += 1;
        return json(route, monitoring());
      }
      if (sub === 'attachments' || sub === 'rsvp-history' || sub === 'attendance-petitions' || sub === 'attendees') {
        return json(route, []);
      }
      if (sub === 'attendance-petitions/mine') {
        return json(route, { petition: null, can_request: false, unavailable_reason: null, can_withdraw: false });
      }
      return route.fallback();
    }
  );

  // ── The drill's training details ──
  await page.route('**/api/v1/training/sessions/by-event/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/approval')) return json(route, null);
    return json(route, { detail: 'Not found' }, 404);
  });
  await page.route('**/api/v1/training/categories**', (route) => json(route, []));
  await page.route('**/api/v1/training/requirements**', (route) => json(route, []));
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 04-chief-13-monitoring', async ({ page }) => {
  test.setTimeout(480_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await page.clock.setFixedTime(NOW);
  await signIn(page, { permissions: CHIEF_PERMISSIONS });
  await page.evaluate((id) => localStorage.setItem(`logbook.learning-prompt-dismissed.v1.${id}`, '1'), ME);
  await mock(page);
  await page.goto(`/events/${DRILL_ID}`);

  const main = page.getByRole('main');
  const eventTabs = main.getByRole('tablist', { name: 'Event sections', exact: true });
  const summary = main.getByRole('region', { name: 'Event summary' });
  const rosterRow = (p: Person) => main.getByRole('listitem').filter({ hasText: nameOf(p) });

  await main.getByRole('heading', { name: DRILL }).first().waitFor({ timeout: 15_000 });
  await summary.waitFor({ timeout: 15_000 });
  await settle(page);

  await recordShots(page, '04-chief-13-monitoring', async (shot) => {
    await shot('strip', async () => {
      await expect(summary).toContainText(`${GOING.length} going`);
      await expect(summary).toContainText(`${NOT_GOING.length} not going`);
      await centre(page, summary);
      await page.waitForTimeout(2500);
    });

    const attendance = eventTabs.getByRole('tab', { name: `Attendance (${EVERYONE.length})` });
    await shot('roster', async () => {
      await tap(page, attendance);
      await expect(attendance).toHaveAttribute('aria-selected', 'true');
      await rosterRow(QUINN).waitFor();
      await centre(page, rosterRow(CASEY));
      await page.waitForTimeout(1500);
    });

    const notIn = EVERYONE.length - ARRIVED.length;
    await shot('filters', async () => {
      const checked = main.getByRole('button', { name: `Checked in (${ARRIVED.length})`, exact: true });
      await centre(page, checked);
      await tap(page, checked);
      await expect(rosterRow(QUINN)).toHaveCount(0);
      await page.waitForTimeout(1300);
      await tap(page, main.getByRole('button', { name: `Not checked in (${notIn})` }));
      await rosterRow(QUINN).waitFor();
      await expect(rosterRow(CASEY)).toHaveCount(0);
      await page.waitForTimeout(1800);
    });

    await shot('door', async () => {
      await tap(page, main.getByRole('button', { name: `All (${EVERYONE.length})`, exact: true }));
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(3000);
    });

    const heading = main.getByRole('heading', { name: 'Check-In Monitoring' });
    await shot('monitor', async () => {
      await tap(page, main.getByRole('button', { name: 'More', exact: true }));
      await page.waitForTimeout(700);
      await tap(page, main.getByRole('button', { name: 'Monitoring Dashboard' }));
      await heading.waitFor({ timeout: 15_000 });
      await expect(main.getByText('Check-In Active')).toBeVisible();
      await settle(page);
      await page.waitForTimeout(1500);
    });

    await shot('numbers', async () => {
      const rate = main.getByText('Check-In Rate', { exact: true });
      await expect(main.getByText(`of ${ELIGIBLE} members`)).toBeVisible();
      await centre(page, rate);
      await page.waitForTimeout(3000);
    });

    await shot('early', async () => {
      const banner = main.getByRole('status').filter({ hasText: 'checked in before the event started' });
      await centre(page, banner);
      await expect(banner).toContainText(nameOf(CASEY));
      await page.waitForTimeout(3000);
    });

    await shot('feed', async () => {
      const recent = main.getByRole('heading', { name: 'Recent Check-Ins' });
      await centre(page, recent);
      // Each poll after the first checks one more member in; wait for two of them.
      await expect(main.getByText(nameOf(TAYLOR)).first()).toBeVisible({ timeout: 25_000 });
      await page.waitForTimeout(1500);
    });

    const areas = main.getByRole('tablist', { name: 'Events admin areas' });
    await shot('hub', async () => {
      await page.goto('/events/admin?tab=card_checkins');
      await main.getByRole('heading', { name: 'Events Administration' }).waitFor({ timeout: 15_000 });
      await settle(page);
      await centre(page, areas);
      await page.waitForTimeout(4000);
    });

    await shot('cards', async () => {
      const row = main.getByRole('row').filter({ hasText: nameOf(DREW) });
      await centre(page, row);
      await expect(row).toContainText(DRILL);
      await page.waitForTimeout(3000);
    });
  });
});
