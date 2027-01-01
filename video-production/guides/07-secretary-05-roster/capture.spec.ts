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
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Secretary & Administrative Officer, Chapter 4 — "Member Roster
 * Administration", on a landscape tablet.
 *
 * Members Administration opens on its three area cards and Member Management,
 * whose rows carry Edit and Manage Positions. The Members page is the roster
 * itself: its status filter is set to On Leave and back, and a search by
 * membership number finds one member. Add Member (from the Members page, which
 * hands over to the hub's Add Member page) builds Jordan Reyes: name, address,
 * phone, email, the default Operational class and Probationary status, the
 * Probationary Firefighter rank, the password box left unticked (email is set
 * up, membership numbers are assigned automatically), and one emergency
 * contact. Save Member is asserted to POST exactly that, and the roster it
 * returns to lists him as probationary, as the server's status sync would.
 *
 * Taylor Brooks comes off probation on the admin edit page: Membership status
 * Probationary to Regular, asserted to PATCH only the class-and-status pair;
 * the re-read record shows the account moved from probationary to active.
 * Scan a member ID takes a typed badge code (asserted: the resolve body) to
 * Morgan Lee's profile. No camera is started and no QR code is drawn.
 *
 * Last, My Admin Hours: Log Hours Manually records two hours of minutes work
 * last night (asserted: the create body, in UTC), the list shows it pending
 * beside a rejected entry with Edit & resubmit; then Pending Review refuses the
 * officer's own entry with the server's separation-of-duties message
 * (asserted: one approve request, and the entry still pending). The admin-hours
 * and admin-hub schemas serialize camelCase; the user schemas do not. Every
 * name, address and number is invented, emails are at example.com, and phone
 * numbers are in the 555-01xx range.
 */

const SCREEN = { width: 1180, height: 820 };
const ORG = 'org-1';
const ME = TEST_USER.id;
const STAMP = zoned(zoneDay(-200), 10, 0).toISOString();
const TODAY = dayKey(zoneDay(0));

// ── Members ──────────────────────────────────────────────────────────────────

const ROLE_BASE = {
  organization_id: ORG,
  description: null,
  permissions: [],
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
  is_system: true,
  kind: 'system',
};
const SECRETARY = {
  ...ROLE_BASE,
  id: 'role-secretary',
  name: 'Secretary',
  slug: 'secretary',
  is_system: false,
  kind: 'office',
};
const TREASURER = {
  ...ROLE_BASE,
  id: 'role-treasurer',
  name: 'Treasurer',
  slug: 'treasurer',
  is_system: false,
  kind: 'office',
};
const TRAINING = {
  ...ROLE_BASE,
  id: 'role-training',
  name: 'Training Officer',
  slug: 'training_officer',
  is_system: false,
  kind: 'office',
};
const ROLES = [MEMBER_ROLE, SECRETARY, TREASURER, TRAINING];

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

const STATION = (n: number, street: string) => ({
  id: `loc-station-${n}`,
  organization_id: ORG,
  name: `Station ${n}`,
  address: street,
  city: 'Oakville',
  state: 'IL',
  zip: '60000',
  building: null,
  is_active: true,
  created_at: STAMP,
  updated_at: STAMP,
});
const STATIONS = [STATION(1, '100 Example Street'), STATION(2, '250 Sample Road')];

/** Legacy `membership_type` for a ladder standing, as the server's reconciler writes it. */
const LEGACY: Record<string, string> = { regular: 'active', probationary: 'probationary', life: 'life' };

interface Member {
  id: string;
  organization_id: string;
  username: string;
  email: string;
  first_name: string;
  middle_name: string | null;
  last_name: string;
  preferred_name: string | null;
  full_name: string;
  display_name: string;
  membership_number: string;
  phone: string;
  mobile: string | null;
  photo_url: string | null;
  status: string;
  cleared_to_staff: boolean;
  membership_type: string;
  member_class: string;
  member_status: string;
  compliance_exempt: boolean;
  hire_date: string;
  rank: string;
  station: string;
  platoon: string | null;
  roles: (typeof MEMBER_ROLE)[];
}

function member(
  n: number,
  first: string,
  last: string,
  rank: string,
  extra: { status?: string; cleared?: boolean; standing?: string; hired?: string; roles?: (typeof MEMBER_ROLE)[] } = {}
): Member {
  const standing = extra.standing ?? 'regular';
  return {
    id: `u-${last.toLowerCase()}`,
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
    membership_type: LEGACY[standing] ?? standing,
    member_class: 'operational',
    member_status: standing,
    compliance_exempt: false,
    hire_date: extra.hired ?? '2019-03-04',
    rank,
    station: n % 2 ? 'Station 1' : 'Station 2',
    platoon: null,
    roles: [MEMBER_ROLE, ...(extra.roles ?? [])],
  };
}

const roster: Member[] = [
  member(1, 'Pat', 'Morgan', 'fire_chief', { hired: '2004-06-01' }),
  member(2, 'Dana', 'Smith', 'captain', { hired: '2009-09-14', roles: [TRAINING] }),
  member(3, 'Chris', 'Patel', 'lieutenant', { hired: '2012-02-20' }),
  member(4, 'Riya', 'Shah', 'firefighter', { roles: [TREASURER] }),
  member(5, 'Morgan', 'Lee', 'firefighter', { hired: '2017-05-08' }),
  member(6, 'Sam', 'Okafor', 'firefighter', { cleared: false }),
  member(7, 'Taylor', 'Brooks', 'probationary_firefighter', {
    status: 'probationary',
    standing: 'probationary',
    hired: dayKey(zoneDay(-150)),
  }),
  member(8, 'Casey', 'Nguyen', 'firefighter', { cleared: false }),
  member(9, 'Avery', 'Kim', 'captain', { status: 'dropped_voluntary', standing: 'life', hired: '1994-01-10' }),
];
const byId = (id: string) => roster.find((m) => m.id === id);
const TAYLOR = 'u-brooks';
const MORGAN = 'u-lee';
const MORGAN_NUMBER = 'OFD-0145';

/** What `GET /users/{id}/with-roles` adds to a roster row. */
function record(m: Member) {
  return {
    ...m,
    personal_email: null,
    date_of_birth: null,
    email_verified: true,
    mfa_enabled: false,
    last_login_at: STAMP,
    created_at: STAMP,
    updated_at: STAMP,
    address_street: '18 Example Lane',
    address_city: 'Oakville',
    address_state: 'IL',
    address_zip: '60000',
    address_country: 'USA',
    emergency_contacts: [
      { name: 'Jamie Brooks', relationship: 'Spouse', phone: '555-0190', email: null, is_primary: true },
    ],
    service_since: m.hire_date,
    past_positions: [],
    locked_until: null,
    has_passkey: false,
  };
}

const NEW = {
  first: 'Jordan',
  last: 'Reyes',
  street: '412 Maple Street',
  city: 'Oakville',
  state: 'IL',
  zip: '60001',
  phone: '555-0142',
  email: 'jordan.reyes@example.com',
  contact: 'Maria Reyes',
  relationship: 'Mother',
  contactPhone: '555-0143',
};

const BADGE_CODE = 'MB-7K4QX2W9HP';

const SUMMARY = {
  moduleKey: 'members',
  generatedAt: new Date().toISOString(),
  timezone: ZONE,
  metrics: [
    { key: 'active_members', label: 'Active', value: '5', context: 'across 1 membership type', fixed: false },
    { key: 'probationary_members', label: 'Probationary', value: '1', context: 'still on probation', fixed: false },
    { key: 'not_cleared_members', label: 'Not cleared', value: '2', context: 'not cleared to staff', fixed: false },
  ],
  attention: [],
};

// ── Admin hours ──────────────────────────────────────────────────────────────

const CATEGORIES = [
  { id: 'cat-records', name: 'Records and Minutes', color: '#2563EB' },
  { id: 'cat-meetings', name: 'Meetings', color: '#9333EA' },
  { id: 'cat-outreach', name: 'Community Outreach', color: '#16A34A' },
].map((c, i) => ({
  ...c,
  organizationId: ORG,
  description: null,
  requireApproval: true,
  autoApproveUnderHours: null,
  maxHoursPerSession: null,
  isActive: true,
  sortOrder: i,
  createdAt: STAMP,
  updatedAt: STAMP,
}));

type Entry = Record<string, unknown> & { id: string; status: string; userId: string; durationMinutes: number };

function entry(
  id: string,
  categoryIndex: number,
  start: Date,
  end: Date,
  extra: Partial<Entry> & { status: string }
): Entry {
  const category = CATEGORIES[categoryIndex] ?? CATEGORIES[0]!;
  return {
    id,
    organizationId: ORG,
    userId: ME,
    categoryId: category.id,
    clockInAt: start.toISOString(),
    clockOutAt: end.toISOString(),
    durationMinutes: Math.round((end.getTime() - start.getTime()) / 60_000),
    description: null,
    entryMethod: 'manual',
    approvedBy: null,
    approvedAt: null,
    rejectionReason: null,
    sourceEventId: null,
    sourceRsvpId: null,
    createdAt: start.toISOString(),
    updatedAt: start.toISOString(),
    categoryName: category.name,
    categoryColor: category.color,
    userName: 'Alex Tester',
    approverName: null,
    sourceEventName: null,
    ...extra,
  };
}

const LOG_DAY = zoneDay(-1);
const LOG_START = zoned(LOG_DAY, 18, 0);
const LOG_END = zoned(LOG_DAY, 20, 0);
const LOG_TEXT = 'Typed up the business meeting minutes';
const NEW_ENTRY = 'e-new';

const myEntries: Entry[] = [
  entry('e-meeting', 1, zoned(zoneDay(-3), 19, 0), zoned(zoneDay(-3), 20, 30), {
    status: 'pending',
    description: 'Officers meeting',
  }),
  entry('e-outreach', 2, zoned(zoneDay(-6), 10, 0), zoned(zoneDay(-6), 13, 0), {
    status: 'rejected',
    description: 'Station tour',
    rejectionReason: 'Please say which group the tour was for.',
    approvedBy: 'u-smith',
    approvedAt: zoned(zoneDay(-5), 9, 0).toISOString(),
    approverName: 'Capt. Dana Smith',
  }),
  entry('e-filing', 0, zoned(zoneDay(-10), 9, 0), zoned(zoneDay(-10), 11, 0), {
    status: 'approved',
    description: 'Filed last month’s attendance sheets',
    approvedBy: 'u-smith',
    approvedAt: zoned(zoneDay(-9), 9, 0).toISOString(),
    approverName: 'Capt. Dana Smith',
  }),
];
const OTHERS_PENDING = entry('e-smith', 1, zoned(zoneDay(-2), 19, 0), zoned(zoneDay(-2), 21, 0), {
  status: 'pending',
  userId: 'u-smith',
  userName: 'Dana Smith',
  description: 'Budget committee',
});

function hoursSummary(list: Entry[]) {
  const counted = list.filter((e) => e.status === 'approved' || e.status === 'pending');
  const hours = (l: Entry[]) => l.reduce((sum, e) => sum + e.durationMinutes, 0) / 60;
  const approved = counted.filter((e) => e.status === 'approved');
  const pending = counted.filter((e) => e.status === 'pending');
  return {
    totalHours: hours(counted),
    totalEntries: counted.length,
    approvedHours: hours(approved),
    approvedEntries: approved.length,
    pendingHours: hours(pending),
    pendingEntries: pending.length,
    byCategory: [],
    periodStart: null,
    periodEnd: null,
  };
}

const state = {
  created: [] as unknown[],
  patches: [] as unknown[],
  resolves: [] as unknown[],
  hours: [] as unknown[],
  reviews: [] as unknown[],
};

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route(
    (url) => url.pathname === '/api/v1/users' || url.pathname.startsWith('/api/v1/users/'),
    async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname.replace(/^\/api\/v1\/users\/?/, '');
      const method = req.method();

      if (path === '') {
        if (method === 'POST') {
          const body = req.postDataJSON() as Record<string, string>;
          state.created.push(body);
          const created: Member = {
            ...member(roster.length + 1, body.first_name ?? '', body.last_name ?? '', body.rank ?? '', {
              standing: body.member_status ?? 'probationary',
              hired: body.hire_date ?? TODAY,
            }),
            // A probationary standing moves an active account to probationary
            // (account_status_for_membership).
            status: body.member_status === 'probationary' ? 'probationary' : (body.status ?? 'active'),
            email: body.email ?? '',
            phone: body.phone ?? '',
            station: body.station ?? '',
            // A new probationary member starts not cleared to staff.
            cleared_to_staff: body.member_status !== 'probationary',
          };
          roster.push(created);
          return json(route, { ...record(created), temporary_password: null, directory_account: null }, 201);
        }
        return json(route, roster);
      }
      if (path === 'with-roles') return json(route, roster);
      if (path === 'welcome-email-available') return json(route, { available: true });
      if (path === 'contact-info-enabled') {
        return json(route, { enabled: false, show_email: false, show_phone: false, show_mobile: false });
      }
      if (path === 'membership-tiers/names') return json(route, { tiers: [] });

      const [id = '', ...rest] = path.split('/');
      const sub = rest.join('/');
      const target = byId(id);
      if (!target) return route.fallback();
      if (sub === 'with-roles') return json(route, record(target));
      if (sub === 'profile' && method === 'PATCH') {
        const body = req.postDataJSON() as Record<string, string>;
        state.patches.push(body);
        if (body.member_status) {
          target.member_status = body.member_status;
          target.membership_type = LEGACY[body.member_status] ?? body.member_status;
          if (body.member_status !== 'probationary' && target.status === 'probationary') target.status = 'active';
        }
        if (body.member_class) target.member_class = body.member_class;
        return json(route, record(target));
      }
      // The profile's Service History card; the helpers' catch-all answers
      // without `periods`, which the card reads unguarded.
      if (sub === 'service-history') {
        return json(route, {
          user_id: target.id,
          hire_date: target.hire_date,
          periods: [],
          credited_days: 0,
          credited_years: 0,
          prior_days: 0,
          effective_service_start: target.hire_date,
          is_recorded: false,
          is_estimated: false,
          default_rejoin_credit: 'continue',
        });
      }
      if (sub === 'supervisor') return json(route, { member_id: target.id, current: null, history: [] });
      if (sub === 'leaves-of-absence') return json(route, []);
      if (sub === 'qualifications') return json(route, []);
      if (sub === 'status-change') {
        return json(route, {
          user_id: target.id,
          status: target.status,
          status_changed_at: null,
          status_change_reason: null,
          allowed_next_statuses: ['suspended', 'dropped_voluntary', 'dropped_involuntary', 'deceased'],
        });
      }
      return route.fallback();
    }
  );
  // The scanned member's profile; the helpers' catch-all answers with an
  // empty object, which the card draws as "Requirements /".
  await page.route('**/api/v1/training/compliance-summary/**', (route) =>
    json(route, {
      compliance_status: 'green',
      compliance_label: 'Compliant',
      requirements_met: 5,
      requirements_total: 5,
      hours_this_year: 36,
      active_certifications: 3,
      certs_expiring_soon: 0,
      certs_expired: 0,
    })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/roles',
    (route) => json(route, ROLES)
  );
  await page.route(
    (url) => url.pathname === '/api/v1/operational-ranks',
    (route) => json(route, RANKS)
  );
  await page.route('**/api/v1/locations**', (route) => json(route, STATIONS));
  await page.route('**/api/v1/organization/settings/membership-id/preview', (route) =>
    json(route, { enabled: true, next_id: `OFD-${String(141 + roster.length).padStart(4, '0')}` })
  );
  await page.route('**/api/v1/admin-hub/members/summary**', (route) => json(route, SUMMARY));
  await page.route('**/api/v1/member-badges/resolve', (route) => {
    const body = route.request().postDataJSON() as { code?: string };
    state.resolves.push(body);
    if (body.code !== BADGE_CODE) return json(route, { detail: 'No member found' }, 404);
    return json(route, {
      user_id: MORGAN,
      name: 'Morgan Lee',
      membership_number: MORGAN_NUMBER,
      is_active: true,
      matched: 'badge_code',
    });
  });

  // MemberHoursHistory on a colleague's profile: nothing credited this year.
  await page.route('**/api/v1/scheduling/members/*/hours-history**', (route) => {
    const now = new Date();
    const year = now.getFullYear();
    const month = (m: number) => ({
      year,
      month: m,
      shifts: 0,
      hours: 0,
      calls: 0,
      pending_shifts: 0,
      pending_hours: 0,
    });
    const none = { shifts: 0, hours: 0, calls: 0, pending_shifts: 0, pending_hours: 0 };
    return json(route, {
      year,
      earliest_year: year,
      timezone: ZONE,
      months: Array.from({ length: 12 }, (_, i) => month(i + 1)),
      totals: none,
      all_time: none,
      current_month: month(now.getMonth() + 1),
      previous_month: month(now.getMonth() || 12),
      years: [],
    });
  });

  await page.route('**/api/v1/admin-hours/categories**', (route) => json(route, CATEGORIES));
  await page.route('**/api/v1/admin-hours/active**', (route) => json(route, null));
  await page.route('**/api/v1/admin-hours/active-sessions**', (route) => json(route, []));
  await page.route('**/api/v1/admin-hours/compliance/**', (route) => json(route, []));
  await page.route('**/api/v1/admin-hours/pending-count**', (route) =>
    json(route, { count: [...myEntries, OTHERS_PENDING].filter((e) => e.status === 'pending').length })
  );
  // Only the signed-in member's own totals; a colleague's profile gets none.
  await page.route('**/api/v1/admin-hours/summary**', (route) => {
    const userId = new URL(route.request().url()).searchParams.get('user_id');
    return json(route, hoursSummary(!userId || userId === ME ? myEntries : []));
  });
  await page.route('**/api/v1/admin-hours/entries/my**', (route) =>
    json(route, { entries: myEntries, total: myEntries.length, skip: 0, limit: 20 })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/admin-hours/entries',
    (route) => {
      const req = route.request();
      if (req.method() === 'POST') {
        const body = req.postDataJSON() as { category_id: string; clock_in_at: string; clock_out_at: string };
        state.hours.push(body);
        const index = CATEGORIES.findIndex((c) => c.id === body.category_id);
        const created = entry(NEW_ENTRY, Math.max(index, 0), new Date(body.clock_in_at), new Date(body.clock_out_at), {
          status: 'pending',
          description: LOG_TEXT,
        });
        myEntries.unshift(created);
        return json(route, created, 201);
      }
      const pending = [...myEntries, OTHERS_PENDING].filter((e) => e.status === 'pending');
      return json(route, { entries: pending, total: pending.length, skip: 0, limit: 20 });
    }
  );
  await page.route('**/api/v1/admin-hours/entries/*/review', (route) => {
    const body = route.request().postDataJSON() as { action: string };
    state.reviews.push(body);
    const id = new URL(route.request().url()).pathname.split('/').at(-2) ?? '';
    const target = [...myEntries, OTHERS_PENDING].find((e) => e.id === id);
    if (body.action === 'approve' && target?.userId === ME) {
      return json(
        route,
        {
          detail:
            'You cannot approve your own administrative hours entry. Separation of duties requires a second person, so this must go to another authorized approver.',
        },
        400
      );
    }
    return json(route, { detail: 'Not expected in this capture' }, 400);
  });
}

async function holdToast(page: Page, toast: Locator) {
  const box = await toast.boundingBox();
  if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
}

async function type(page: Page, field: Locator, text: string) {
  await tap(page, field);
  await field.pressSequentially(text, { delay: 30 });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 07-secretary-05-roster', async ({ page }) => {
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
  await signIn(page, { permissions: [...TEST_USER.permissions, 'users.create', 'admin_hours.manage'] });
  await mock(page);
  // The member profile's event attendance requirements. None are set up in
  // this department, so the section stays empty rather than showing a failed read.
  await page.route('**/api/v1/compliance/event-requirements/members/**', (route) => json(route, []));
  await page.goto('/members/admin');

  const main = page.getByRole('main');
  const areas = page.getByRole('tablist', { name: 'Members admin areas' });
  const table = main.getByRole('table', { name: 'Members and their positions' });
  await areas.waitFor({ timeout: 15_000 });
  await table.waitFor({ timeout: 15_000 });
  await settle(page);

  await recordShots(page, '07-secretary-05-roster', async (shot) => {
    await shot('hub', async () => {
      await expect(page.getByRole('heading', { name: 'Members Administration' })).toBeVisible();
      await expect(
        page.getByRole('list', { name: 'Headline metrics' }).getByRole('button', { name: 'Not cleared 2' })
      ).toBeVisible();
      await centre(page, areas);
      for (const name of ['Roster', 'Add & Import', 'Settings']) {
        await expect(areas.getByRole('tab', { name, exact: true })).toBeVisible();
      }
      await expect(areas.getByRole('tab', { name: 'Roster', exact: true })).toHaveAttribute('aria-selected', 'true');
    });

    await shot(
      'management',
      async () => {
        const strip = page.getByRole('tablist', { name: 'Roster pages' });
        await expect(strip.getByRole('tab', { name: 'Member Management' })).toHaveAttribute('aria-selected', 'true');
        const edit = table.getByRole('link', { name: 'Edit Taylor Brooks', exact: true });
        await centre(page, edit);
        await expect(table.getByRole('button', { name: 'Manage positions for Taylor Brooks' })).toBeVisible();
        await expect(table.getByText('Training Officer')).toBeVisible();
      },
      async () => {
        await page.goto('/members');
        await main.getByRole('heading', { name: 'Members', exact: true }).waitFor({ timeout: 15_000 });
        await main.getByRole('link', { name: 'Taylor Brooks', exact: true }).waitFor();
        await settle(page);
      }
    );

    await shot('roster', async () => {
      const filter = main.getByRole('combobox', { name: 'Filter by status' });
      await expect(filter).toHaveValue('current');
      await centre(page, filter);
      await choose(page, filter, 'not_cleared');
      await expect(main.getByRole('link', { name: 'Sam Okafor', exact: true })).toBeVisible();
      await expect(main.getByRole('link', { name: 'Pat Morgan', exact: true })).toHaveCount(0);
      await page.waitForTimeout(1500);
      await choose(page, filter, 'current');
      const search = main.getByRole('textbox', { name: /^Search by name/ });
      await type(page, search, MORGAN_NUMBER);
      await expect(main.getByRole('link', { name: 'Morgan Lee', exact: true })).toBeVisible();
      await expect(main.getByRole('link', { name: 'Pat Morgan', exact: true })).toHaveCount(0);
    });

    await shot('add', async () => {
      await tap(page, main.getByRole('link', { name: 'Add Member', exact: true }));
      await page.waitForURL(/\/members\/add$/);
      const first = main.locator('#add-firstName');
      await first.waitFor();
      await settle(page);
      await type(page, first, NEW.first);
      await type(page, main.locator('#add-lastName'), NEW.last);
      await expect(main.locator('#add-membershipNumber')).toHaveAttribute('placeholder', /^OFD-/);
      await type(page, main.locator('#add-street'), NEW.street);
      await type(page, main.locator('#add-city'), NEW.city);
      await type(page, main.locator('#add-state'), NEW.state);
      await type(page, main.locator('#add-zipCode'), NEW.zip);
      await type(page, main.locator('#add-primaryPhone'), NEW.phone);
      await type(page, main.locator('#add-email'), NEW.email);
    });

    await shot('standing', async () => {
      const memberClass = main.locator('#add-member-class');
      await centre(page, memberClass);
      await expect(memberClass).toHaveValue('operational');
      await expect(main.locator('#add-member-status')).toHaveValue('probationary');
      await page.waitForTimeout(900);
      await choose(page, main.locator('#add-rank'), 'probationary_firefighter');
      await centre(page, main.locator('#add-role'));
    });

    await shot('password', async () => {
      const box = main.getByRole('checkbox', { name: /Set initial password/ });
      await centre(page, box);
      await expect(box).not.toBeChecked();
      await expect(box).toBeEnabled();
      await expect(main.getByText('Leave unchecked to email the member a temporary password.')).toBeVisible();
    });

    await shot(
      'save',
      async () => {
        await type(page, main.locator('#add-emergencyName1'), NEW.contact);
        await type(page, main.locator('#add-emergencyRelationship1'), NEW.relationship);
        await type(page, main.locator('#add-emergencyPhone1'), NEW.contactPhone);
        await tap(page, main.getByRole('button', { name: 'Save Member' }));
        await expect.poll(() => state.created.length).toBe(1);
        expect(state.created[0]).toEqual({
          username: 'jordan_reyes',
          email: NEW.email,
          first_name: NEW.first,
          last_name: NEW.last,
          address_country: 'USA',
          emergency_contacts: [
            { name: NEW.contact, relationship: NEW.relationship, phone: NEW.contactPhone, is_primary: true },
          ],
          send_welcome_email: true,
          phone: NEW.phone,
          hire_date: TODAY,
          member_class: 'operational',
          member_status: 'probationary',
          rank: 'probationary_firefighter',
          address_street: NEW.street,
          address_city: NEW.city,
          address_state: NEW.state,
          address_zip: NEW.zip,
        });
        await page.waitForURL(/\/members$/);
        const jordan = main.getByRole('link', { name: 'Jordan Reyes', exact: true });
        await jordan.waitFor();
        await settle(page);
        await centre(page, jordan);
        const row = main
          .getByRole('row')
          .filter({ has: page.getByRole('link', { name: 'Jordan Reyes', exact: true }) });
        await expect(row.getByText('Probationary', { exact: true }).first()).toBeVisible();
      },
      async () => {
        await page.goto('/members/admin');
        await table.waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    const status = main.locator('#edit-member-status');
    await shot('edit', async () => {
      await tap(page, table.getByRole('link', { name: 'Edit Taylor Brooks', exact: true }));
      await page.waitForURL(`**/members/admin/edit/${TAYLOR}`);
      await main.getByRole('heading', { name: 'Edit Member: Taylor Brooks' }).waitFor();
      await settle(page);
      await expect(main.getByText(/Status: Probationary/)).toBeVisible();
      await tap(page, main.getByRole('tab', { name: 'Membership', exact: true }));
      await centre(page, main.getByRole('heading', { name: 'Department Information' }));
      await expect(main.locator('#edit-member-class')).toHaveValue('operational');
      await expect(status).toHaveValue('probationary');
      await page.waitForTimeout(600);
      await choose(page, status, 'regular');
    });

    await shot(
      'edit-save',
      async () => {
        await tap(page, main.getByRole('button', { name: 'Save Changes' }));
        await expect.poll(() => state.patches.length).toBe(1);
        expect(state.patches[0]).toEqual({ member_class: 'operational', member_status: 'regular' });
        const saved = main.getByText('Member information saved.');
        await saved.waitFor();
        await expect(main.getByText(/Status: Active/)).toBeVisible();
        await expect(status).toHaveValue('regular');
        await centre(page, saved);
      },
      async () => {
        await page.goto('/members/admin');
        await table.waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    const code = main.locator('#member-id-code');
    await shot('scan', async () => {
      await tap(page, page.getByRole('button', { name: 'Scan a member ID' }));
      await page.waitForURL(/\/members\/scan$/);
      await main.getByRole('heading', { name: 'Scan Member ID' }).waitFor();
      await settle(page);
      await expect(main.getByRole('button', { name: 'Start Scanning' })).toBeVisible();
      await type(page, code, BADGE_CODE);
    });

    await shot(
      'scanned',
      async () => {
        await tap(page, main.getByRole('button', { name: 'Look up member' }));
        await expect.poll(() => state.resolves.length).toBe(1);
        expect(state.resolves[0]).toEqual({ code: BADGE_CODE });
        await page.waitForURL(`**/members/${MORGAN}`);
        await main.getByRole('heading', { name: 'Morgan Lee', level: 1 }).waitFor();
        await settle(page);
        await expect(main.getByText(`#${MORGAN_NUMBER}`, { exact: false })).toBeVisible();
        await centre(page, main.getByRole('button', { name: 'Change status, currently Active' }));
      },
      async () => {
        await page.goto('/admin-hours');
        await main.getByRole('heading', { name: 'My Admin Hours' }).waitFor({ timeout: 15_000 });
        await main.getByRole('list', { name: 'My hours entries' }).waitFor();
        await settle(page);
      }
    );

    const list = main.getByRole('list', { name: 'My hours entries' });
    const row = (text: string) => list.getByRole('listitem').filter({ hasText: text });
    await shot('log', async () => {
      await tap(page, main.getByRole('button', { name: 'Log Hours Manually' }));
      const category = main.locator('#manual-category');
      await category.waitFor();
      await choose(page, category, 'cat-records');
      const startDate = main.locator('#manual-clock-in');
      await tap(page, startDate);
      await startDate.fill(dayKey(LOG_DAY));
      await expect(main.locator('#manual-clock-out')).toHaveValue(dayKey(LOG_DAY));
      // The end first, PM before the hour: every intermediate pair then keeps
      // the end after the start, so the form's "End time must be after start
      // time" error never flashes between picks.
      await choose(page, main.getByRole('combobox', { name: 'End time AM/PM' }), 'PM');
      await choose(page, main.getByRole('combobox', { name: 'End time hour' }), '8');
      await choose(page, main.getByRole('combobox', { name: 'Start time hour' }), '6');
      await choose(page, main.getByRole('combobox', { name: 'Start time AM/PM' }), 'PM');
      await expect(main.getByText('End time must be after start time')).toHaveCount(0);
      await expect(main.getByText('2h 0m', { exact: true })).toBeVisible();
      await type(page, main.locator('#manual-description'), LOG_TEXT);
    });

    await shot(
      'submitted',
      async () => {
        await tap(page, main.getByRole('button', { name: 'Submit for review' }));
        await expect.poll(() => state.hours.length).toBe(1);
        expect(state.hours[0]).toEqual({
          category_id: 'cat-records',
          clock_in_at: LOG_START.toISOString(),
          clock_out_at: LOG_END.toISOString(),
          description: LOG_TEXT,
        });
        const toast = page.getByText('Hours submitted for review');
        await toast.waitFor();
        await holdToast(page, toast);
        const fresh = row(LOG_TEXT);
        await fresh.waitFor();
        await expect(fresh.getByText('Pending review', { exact: true })).toBeVisible();
        await expect(fresh.getByRole('button', { name: /^Edit Records and Minutes/ })).toHaveText('Edit');
        await expect(fresh.getByRole('button', { name: /^Withdraw Records and Minutes/ })).toBeVisible();
        const rejected = row('Station tour');
        await centre(page, list);
        await expect(rejected.getByRole('button', { name: /^Edit Community Outreach/ })).toHaveText('Edit & resubmit');
        await expect(rejected.getByRole('button', { name: /^Withdraw Community Outreach/ })).toBeVisible();
        await page.waitForTimeout(600);
      },
      async () => {
        await page.goto('/admin-hours/manage?status=pending');
        await main.getByText('Budget committee').waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    await shot('own', async () => {
      await expect(main.getByRole('tab', { name: /^Pending Review/ })).toHaveAttribute('aria-selected', 'true');
      const approve = main.getByRole('button', { name: /^Approve Alex Tester's Records and Minutes/ });
      await centre(page, approve);
      await page.waitForTimeout(600);
      await tap(page, approve);
      await expect.poll(() => state.reviews.length).toBe(1);
      expect(state.reviews[0]).toEqual({ action: 'approve' });
      const toast = page.getByText(/^You cannot approve your own administrative hours entry\./);
      await toast.waitFor();
      await holdToast(page, toast);
      await expect(main.getByText(LOG_TEXT)).toBeVisible();
      await expect(main.getByRole('button', { name: /^Deny Alex Tester's Records and Minutes/ })).toBeEnabled();
      await page.waitForTimeout(600);
    });
  });
});
