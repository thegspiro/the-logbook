import { readFile } from 'node:fs/promises';

import { expect, test, type Page, type Request, type Route } from '@playwright/test';

import { TEST_USER, mockApi } from '../../../frontend/src/e2e/helpers';
import { NOTHING_WAITING } from '../../lib/dashboardWork';
import { SCALE, ZONE, centre, choose, dayKey, prepare, recordShots, settle, tap, zoneDay } from '../../lib/recorder';
import { menuEntry } from '../../lib/sideMenu';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * IT Manager Guide, Chapter 3 — "Member Management & Bulk Import", on a
 * landscape tablet.
 *
 * Oakville Fire Department straight after setup: Dana Whitfield, the System
 * Owner, is the only member. Email was set up during setup, so a temporary
 * password can be emailed; membership numbers are not assigned automatically.
 * The rank ladder, membership tiers and two stations are the ones 02-setup-03
 * and 02-setup-04 left.
 *
 * Followed as the app runs it, not as the script first wrote it:
 * - Add Member and Import Members are tabs of Members Administration
 *   (Administration → Members → Member Management), not buttons on the Members
 *   page alone (MembersAdminHub.tsx, membersAdminTabs.ts).
 * - Rank and Position are separate fields: Captain and Firefighter are ranks,
 *   Secretary is a position (AddMember.tsx). The import's role column refuses a
 *   rank name and sends it to the rank column (ImportMembers.tsx runPreflight),
 *   so the script's "Firefighter, not FF" in the role column is itself refused.
 * - A new member starts Operational and Probationary; a probationary standing
 *   makes the account Probationary too (account_status_for_membership).
 * - Searching and the class and status filters are on the Members roster
 *   (Members.tsx), not on Member Management. Email is matched only where it is
 *   shown, and Oakville's roster does not show it.
 * - Member Management's row menu offers Reset Password and Delete, plus Unlock
 *   and Reset MFA when they apply; there is no "force 2FA" or "disable" there.
 *   Leave, retirement and dropping a member are status changes on the profile.
 *
 * The form's create and the six imports are asserted by body, the template
 * and the error report by the files downloaded. Any write this capture does
 * not expect, and any read none of its routes answers, fails the run at the
 * end. Every name is invented, every email is at example.com, and every phone
 * number is a 555-01xx number.
 */

const SCREEN = { width: 1180, height: 820 };

const DEPARTMENT = 'Oakville Fire Department';
const ORG_ID = 'org-1';
const STAMP = '2026-12-01T15:00:00Z';
const TODAY = dayKey(zoneDay());

const OWNER = {
  id: 'owner-1',
  first: 'Dana',
  last: 'Whitfield',
  username: 'dwhitfield',
  email: 'dana.whitfield@example.com',
};

// ── Positions, ranks, tiers and stations, as setup left them ──

const ROLE_BASE = {
  organization_id: ORG_ID,
  description: null,
  permissions: [],
  priority: 10,
  mirrors_rank: false,
  created_at: STAMP,
  updated_at: STAMP,
};
const role = (slug: string, name: string, extra: Record<string, unknown> = {}) => ({
  ...ROLE_BASE,
  id: `role-${slug}`,
  name,
  slug,
  is_system: false,
  kind: 'office',
  ...extra,
});
const MEMBER_ROLE = role('member', 'Member', { is_system: true, kind: 'system' });
const IT_MANAGER = role('it_manager', 'IT Manager', { is_system: true, kind: 'system', permissions: ['*'] });
const SECRETARY = role('secretary', 'Secretary');
const TREASURER = role('treasurer', 'Treasurer');
const TRAINING = role('training_officer', 'Training Officer');
const QUARTERMASTER = role('quartermaster', 'Quartermaster');
// Positions that mirror a rank; member screens leave them out.
const CHIEF_MIRROR = role('chief', 'Chief', { is_system: true, mirrors_rank: true });
const CAPTAIN_MIRROR = role('captain', 'Captain', { is_system: true, mirrors_rank: true });
const FIREFIGHTER_MIRROR = role('firefighter', 'Firefighter', { is_system: true, mirrors_rank: true });
const ROLES = [
  MEMBER_ROLE,
  IT_MANAGER,
  SECRETARY,
  TREASURER,
  TRAINING,
  QUARTERMASTER,
  CHIEF_MIRROR,
  CAPTAIN_MIRROR,
  FIREFIGHTER_MIRROR,
];
type Role = typeof MEMBER_ROLE;

const RANKS = [
  ['fire_chief', 'Chief'],
  ['deputy_chief', 'Deputy Chief'],
  ['assistant_chief', 'Assistant Chief'],
  ['captain', 'Captain'],
  ['lieutenant', 'Lieutenant'],
  ['engineer', 'Driver Operator'],
  ['firefighter', 'Firefighter'],
  ['emt', 'EMT'],
  ['firefighter_ii', 'Firefighter II'],
].map(([code = '', name = ''], i) => ({
  id: `rank-${code}`,
  organization_id: ORG_ID,
  rank_code: code,
  display_name: name,
  description: null,
  sort_order: i,
  is_active: true,
  eligible_positions: null,
  default_permission_count: 0,
  is_built_in: true,
  created_at: STAMP,
  updated_at: STAMP,
}));

/** The rank code the server stores for a CSV's rank name or a form's code. */
const rankCode = (value: string | undefined) =>
  RANKS.find((r) => r.rank_code === value || r.display_name.toLowerCase() === (value ?? '').toLowerCase())?.rank_code ??
  null;

const TIERS = [
  { id: 'probationary', name: 'Probationary' },
  { id: 'active', name: 'Full Member' },
  { id: 'senior', name: 'Senior Member' },
  { id: 'life', name: 'Life Member' },
];

const location = (id: string, name: string, address: string) => ({
  id,
  organization_id: ORG_ID,
  name,
  address,
  city: 'Oakville',
  state: 'IL',
  zip: '62999',
  is_active: true,
  created_at: STAMP,
  updated_at: STAMP,
});
const HEADQUARTERS = DEPARTMENT;
const MAPLE_RIDGE = 'Maple Ridge Station';
const STATIONS = [
  location('loc-station-1', HEADQUARTERS, '400 Station Street'),
  location('loc-station-2', MAPLE_RIDGE, '1820 Maple Ridge Road'),
];

// ── The roster ──

/** Legacy `membership_type` for a standing, as the server's reconciler writes it. */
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
  membership_number: string | null;
  phone: string | null;
  mobile: string | null;
  photo_url: string | null;
  status: string;
  membership_type: string;
  member_class: string;
  member_status: string;
  cleared_to_staff?: boolean;
  mfa_enabled: boolean;
  has_passkey: boolean;
  locked_until: string | null;
  hire_date: string | null;
  rank: string | null;
  station: string | null;
  platoon: string | null;
  roles: Role[];
}

const DANA: Member = {
  id: OWNER.id,
  organization_id: ORG_ID,
  username: OWNER.username,
  email: OWNER.email,
  first_name: OWNER.first,
  middle_name: null,
  last_name: OWNER.last,
  preferred_name: null,
  full_name: `${OWNER.first} ${OWNER.last}`,
  display_name: `${OWNER.first} ${OWNER.last}`,
  membership_number: 'OFD-0100',
  phone: '(217) 555-0140',
  mobile: null,
  photo_url: null,
  status: 'active',
  membership_type: 'active',
  member_class: 'operational',
  member_status: 'regular',
  mfa_enabled: true,
  has_passkey: false,
  locked_until: null,
  hire_date: '2011-04-18',
  rank: 'lieutenant',
  station: HEADQUARTERS,
  platoon: null,
  roles: [MEMBER_ROLE, IT_MANAGER],
};

/** A member as POST /users creates one from the body it was sent. */
function created(body: Record<string, unknown>, n: number): Member {
  const text = (key: string) => (typeof body[key] === 'string' ? (body[key] as string) : null);
  const standing = text('member_status') ?? 'regular';
  const requested = text('status') ?? 'active';
  const roleIds = Array.isArray(body.role_ids) ? (body.role_ids as string[]) : [];
  const first = text('first_name') ?? '';
  const last = text('last_name') ?? '';
  return {
    id: `member-${n}`,
    organization_id: ORG_ID,
    username: text('username') ?? '',
    email: text('email') ?? '',
    first_name: first,
    middle_name: text('middle_name'),
    last_name: last,
    preferred_name: null,
    full_name: `${first} ${last}`,
    display_name: `${first} ${last}`,
    membership_number: text('membership_number'),
    phone: text('phone'),
    mobile: text('mobile'),
    photo_url: null,
    // A probationary standing moves an active account to probationary
    // (account_status_for_membership).
    status: standing === 'probationary' && requested === 'active' ? 'probationary' : requested,
    membership_type: text('member_class') === 'administrative' ? 'administrative' : (LEGACY[standing] ?? standing),
    member_class: text('member_class') ?? 'operational',
    member_status: standing,
    // A new probationary member starts not cleared to staff; an imported one is already serving.
    cleared_to_staff: standing !== 'probationary' || body.already_serving === true,
    mfa_enabled: false,
    has_passkey: false,
    locked_until: null,
    hire_date: text('hire_date'),
    rank: rankCode(text('rank') ?? undefined),
    station: text('station'),
    platoon: text('platoon'),
    roles: [MEMBER_ROLE, ...ROLES.filter((r) => r !== MEMBER_ROLE && roleIds.includes(r.id))],
  };
}

// ── The form's member, Morgan Lee ──

const MORGAN = {
  first: 'Morgan',
  last: 'Lee',
  number: 'OFD-0101',
  street: '212 Maple Avenue',
  city: 'Oakville',
  state: 'IL',
  zip: '62999',
  phone: '(217) 555-0121',
  email: 'morgan.lee@example.com',
  contact: 'Jamie Lee',
  relationship: 'Spouse',
  contactPhone: '(217) 555-0122',
};

// ── The roster file, in the template's own columns ──

const HEADER = [
  'firstName',
  'lastName',
  'middleName',
  'membershipNumber',
  'username',
  'dateOfBirth',
  'street',
  'city',
  'state',
  'zipCode',
  'primaryPhone',
  'secondaryPhone',
  'email',
  'joinDate',
  'memberClass',
  'memberStatus',
  'rank',
  'role',
  'station',
  'platoon',
  'emergencyName1',
  'emergencyRelationship1',
  'emergencyPhone1',
  'emergencyEmail1',
  'emergencyName2',
  'emergencyRelationship2',
  'emergencyPhone2',
  'emergencyEmail2',
] as const;
type Column = (typeof HEADER)[number];

const row = (cells: Partial<Record<Column, string>>) => HEADER.map((h) => cells[h] ?? '');

/** The first of the template's ten example rows, left in at the top. */
const JOHN_DOE = row({
  firstName: 'John',
  lastName: 'Doe',
  middleName: 'Michael',
  membershipNumber: 'FF-001',
  username: 'john.doe',
  dateOfBirth: '1985-03-15',
  street: '"123 Main Street, Apt 4"',
  city: 'Springfield',
  state: 'IL',
  zipCode: '62701',
  primaryPhone: '(555) 123-4567',
  secondaryPhone: '(555) 987-6543',
  email: 'john.doe@example.com',
  joinDate: '2020-01-15',
  memberClass: 'operational',
  memberStatus: 'regular',
  rank: 'Firefighter',
  role: 'Member',
  station: 'Station 1',
  platoon: 'A',
  emergencyName1: 'Jane Doe',
  emergencyRelationship1: 'Spouse',
  emergencyPhone1: '(555) 234-5678',
  emergencyEmail1: 'jane.doe@example.com',
  emergencyName2: 'Bob Doe',
  emergencyRelationship2: 'Parent',
  emergencyPhone2: '(555) 345-6789',
  emergencyEmail2: 'bob.doe@example.com',
});
const OAKVILLE = { city: 'Oakville', state: 'IL', zipCode: '62999' };
const JORDAN = row({
  firstName: 'Jordan',
  lastName: 'Reyes',
  membershipNumber: 'OFD-0102',
  street: '55 Oak Street',
  ...OAKVILLE,
  primaryPhone: '(217) 555-0131',
  email: 'jordan.reyes@example.com',
  joinDate: '03/14/2018',
  memberClass: 'operational',
  memberStatus: 'regular',
  rank: 'Firefighter',
  station: HEADQUARTERS,
  emergencyName1: 'Alex Reyes',
  emergencyRelationship1: 'Parent',
  emergencyPhone1: '(217) 555-0132',
});
const CASEY = row({
  firstName: 'Casey',
  lastName: 'Morgan',
  membershipNumber: 'OFD-0103',
  street: '9 Birch Lane',
  ...OAKVILLE,
  primaryPhone: '(217) 555-0133',
  email: 'casey.morgan@example.com',
  joinDate: '2009-09-14',
  memberClass: 'operational',
  memberStatus: 'regular',
  rank: 'Captain',
  role: 'Training Officer',
  station: HEADQUARTERS,
  emergencyName1: 'Robin Morgan',
  emergencyRelationship1: 'Spouse',
  emergencyPhone1: '(217) 555-0134',
});
/** What Avery's row should have said. */
const AVERY_FIXED = { joinDate: '2019-04-13', membershipNumber: 'OFD-0107' };
/** Three things wrong at once: the date, the role, and Morgan's number. */
const AVERY = row({
  firstName: 'Avery',
  lastName: 'Kim',
  membershipNumber: MORGAN.number,
  street: '31 Cedar Court',
  ...OAKVILLE,
  primaryPhone: '(217) 555-0135',
  email: 'avery.kim@example.com',
  joinDate: '13/45/2019',
  memberClass: 'operational',
  memberStatus: 'regular',
  role: 'FF',
  station: MAPLE_RIDGE,
});
const RILEY = row({
  firstName: 'Riley',
  lastName: 'Park',
  membershipNumber: 'OFD-0104',
  street: '740 Elm Street',
  ...OAKVILLE,
  primaryPhone: '(217) 555-0137',
  email: 'riley.park@example.com',
  joinDate: '2026-10-01',
  memberClass: 'operational',
  memberStatus: 'probationary',
  rank: 'Firefighter',
  station: MAPLE_RIDGE,
  emergencyName1: 'Quinn Park',
  emergencyRelationship1: 'Sibling',
  emergencyPhone1: '(217) 555-0138',
});
/** An unquoted comma in the street, which shifts every later column along one. */
const TAYLOR = row({
  firstName: 'Taylor',
  lastName: 'Brooks',
  membershipNumber: 'OFD-0106',
  street: '12 Elm Street, Apt 3',
  ...OAKVILLE,
  primaryPhone: '(217) 555-0117',
  secondaryPhone: '(217) 555-0118',
  email: 'taylor.brooks@example.com',
  joinDate: '2021-06-01',
  memberClass: 'operational',
  memberStatus: 'regular',
  rank: 'Firefighter',
  station: HEADQUARTERS,
});
/** An administrative life member, which the class and status columns state directly. */
const SAM = row({
  firstName: 'Sam',
  lastName: 'Okafor',
  membershipNumber: 'OFD-0105',
  street: '18 Willow Way',
  ...OAKVILLE,
  primaryPhone: '(217) 555-0139',
  email: 'sam.okafor@example.com',
  joinDate: '1998-05-01',
  memberClass: 'administrative',
  memberStatus: 'life',
  role: 'Treasurer',
  station: HEADQUARTERS,
  emergencyName1: 'Pat Okafor',
  emergencyRelationship1: 'Spouse',
  emergencyPhone1: '(217) 555-0136',
});
const CSV = [HEADER, JOHN_DOE, JORDAN, CASEY, AVERY, RILEY, TAYLOR, SAM].map((r) => r.join(',')).join('\n') + '\n';

/** What each importable row is sent as, in file order. */
const imported = (
  first: string,
  last: string,
  number: string,
  street: string,
  phone: string,
  hired: string,
  standing: Record<string, string>,
  extra: Record<string, unknown>
) => ({
  username: `${first}_${last}`.toLowerCase(),
  email: `${first}.${last}@example.com`.toLowerCase(),
  first_name: first,
  last_name: last,
  address_country: 'USA',
  send_welcome_email: false,
  already_serving: true,
  membership_number: number,
  phone,
  hire_date: hired,
  ...standing,
  address_street: street,
  address_city: 'Oakville',
  address_state: 'IL',
  address_zip: '62999',
  ...extra,
});
const contact = (name: string, relationship: string, phone: string) => [
  { name, relationship, phone, is_primary: true },
];
const IMPORTS = [
  imported(
    'Jordan',
    'Reyes',
    'OFD-0102',
    '55 Oak Street',
    '(217) 555-0131',
    '2018-03-14',
    { member_class: 'operational', member_status: 'regular' },
    {
      emergency_contacts: contact('Alex Reyes', 'Parent', '(217) 555-0132'),
      rank: 'firefighter',
      station: HEADQUARTERS,
    }
  ),
  imported(
    'Casey',
    'Morgan',
    'OFD-0103',
    '9 Birch Lane',
    '(217) 555-0133',
    '2009-09-14',
    { member_class: 'operational', member_status: 'regular' },
    {
      emergency_contacts: contact('Robin Morgan', 'Spouse', '(217) 555-0134'),
      rank: 'captain',
      station: HEADQUARTERS,
      role_ids: [TRAINING.id],
    }
  ),
  imported(
    'Avery',
    'Kim',
    AVERY_FIXED.membershipNumber,
    '31 Cedar Court',
    '(217) 555-0135',
    AVERY_FIXED.joinDate,
    { member_class: 'operational', member_status: 'regular' },
    { emergency_contacts: [], station: MAPLE_RIDGE, role_ids: [MEMBER_ROLE.id] }
  ),
  imported(
    'Riley',
    'Park',
    'OFD-0104',
    '740 Elm Street',
    '(217) 555-0137',
    '2026-10-01',
    { member_class: 'operational', member_status: 'probationary' },
    {
      emergency_contacts: contact('Quinn Park', 'Sibling', '(217) 555-0138'),
      rank: 'firefighter',
      station: MAPLE_RIDGE,
    }
  ),
  imported(
    'Taylor',
    'Brooks',
    'OFD-0106',
    '12 Elm Street, Apt 3',
    '(217) 555-0117',
    '2021-06-01',
    { member_class: 'operational', member_status: 'regular' },
    { emergency_contacts: [], mobile: '(217) 555-0118', rank: 'firefighter', station: HEADQUARTERS }
  ),
  imported(
    'Sam',
    'Okafor',
    'OFD-0105',
    '18 Willow Way',
    '(217) 555-0139',
    '1998-05-01',
    { member_class: 'administrative', member_status: 'life' },
    {
      emergency_contacts: contact('Pat Okafor', 'Spouse', '(217) 555-0136'),
      station: HEADQUARTERS,
      role_ids: [TREASURER.id],
    }
  ),
];

// ── State ──

interface State {
  roster: Member[];
  creates: Record<string, unknown>[];
  /** Milliseconds each create waits, so the import's progress can be seen. */
  createDelay: number;
  /** The plain round logo 02-setup-01-organization uploaded, drawn on the app origin. */
  logo: string;
  unexpected: string[];
  unmocked: Set<string>;
}

const state: State = {
  roster: [DANA],
  creates: [],
  createDelay: 0,
  unexpected: [],
  unmocked: new Set(),
  logo: '',
};

/** GET /users for a manager: the department hides contact details, so no email. */
const withoutEmail = (m: Member) => {
  const { email: _email, ...rest } = m;
  return rest;
};

async function usersRoute(route: Route, request: Request) {
  const method = request.method();
  const path = new URL(request.url()).pathname.replace(/^\/api\/v1\/users\/?/, '');
  if (path === '' && method === 'POST') {
    const body = request.postDataJSON() as Record<string, unknown>;
    state.creates.push(body);
    if (state.createDelay) await new Promise((resolve) => setTimeout(resolve, state.createDelay));
    const member = created(body, state.roster.length + 1);
    state.roster.push(member);
    return json(route, { ...member, temporary_password: null, directory_account: null }, 201);
  }
  if (method !== 'GET') {
    state.unexpected.push(`${method} /users/${path}`);
    return json(route, { detail: 'Not in this guide' }, 404);
  }
  if (path === '') return json(route, state.roster.map(withoutEmail));
  if (path === 'with-roles') return json(route, state.roster);
  if (path === 'welcome-email-available') return json(route, { available: true });
  if (path === 'contact-info-enabled') {
    return json(route, { enabled: false, show_email: false, show_phone: false, show_mobile: false });
  }
  if (path === 'membership-tiers/names') return json(route, { tiers: TIERS });
  if (path === 'property-return-reminders/overdue') return json(route, { overdue_count: 0, members: [] });
  if (path === 'me/crew') return json(route, { members: [] });
  state.unmocked.add(`GET /users/${path}`);
  return route.fallback();
}

/** The frame's headline row, counted from the roster as the server counts it. */
function hubSummary() {
  const count = (status: string) => state.roster.filter((m) => m.status === status).length;
  const types = new Set(state.roster.filter((m) => m.status === 'active').map((m) => m.membership_type)).size;
  return {
    moduleKey: 'members',
    generatedAt: new Date().toISOString(),
    timezone: ZONE,
    metrics: [
      {
        key: 'active_members',
        label: 'Active',
        value: String(count('active')),
        context: `across ${types} membership type${types === 1 ? '' : 's'}`,
        fixed: false,
      },
      {
        key: 'probationary_members',
        label: 'Probationary',
        value: String(count('probationary')),
        context: 'still on probation',
        fixed: false,
      },
      {
        key: 'not_cleared_members',
        label: 'Not cleared',
        value: String(state.roster.filter((m) => m.cleared_to_staff === false).length),
        context: 'not cleared to staff',
        fixed: false,
      },
      { key: 'needs_attention', label: 'Needs attention', value: '0', context: 'nothing waiting', fixed: true },
    ],
    attention: [],
  };
}

/** GET /organization/settings, as setup saved it: SMTP email, local files, local sign-in, the sidebar. */
const ORGANIZATION_SETTINGS = {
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

const ENABLED_MODULES = [
  'members',
  'events',
  'documents',
  'roles',
  'settings',
  'training',
  'inventory',
  'scheduling',
  'apparatus',
  'minutes',
  'forms',
  'elections',
  'reports',
];

async function mockMembers(page: Page) {
  // The E2E fixtures first, serving empty collections: a department that has
  // just finished setup has no shifts, events, training or messages yet.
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
  await page.route('**/api/v1/users**', (route) => usersRoute(route, route.request()));
  await page.route(
    (url) => url.pathname === '/api/v1/roles',
    (route) => json(route, ROLES)
  );
  await page.route(
    (url) => url.pathname === '/api/v1/operational-ranks',
    (route) => json(route, RANKS)
  );
  await page.route(
    (url) => url.pathname === '/api/v1/locations',
    (route) => json(route, STATIONS)
  );
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/admin-hub/members/summary**', (route) => json(route, hubSummary()));
  await page.route('**/api/v1/organization/settings/membership-id/preview', (route) =>
    json(route, { enabled: false, next_id: null })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/organization/settings',
    (route) => json(route, ORGANIZATION_SETTINGS)
  );
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { enabled_modules: ENABLED_MODULES, module_settings: {}, configured: true })
  );
  await page.route('**/api/v1/organization/setup-checklist', (route) =>
    json(route, { items: [], completed_count: 5, total_count: 15, enabled_modules: ENABLED_MODULES })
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
  await page.route('**/api/v1/auth/me', (route) =>
    json(route, {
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
    })
  );
  await page.route('**/api/v1/auth/branding', (route) =>
    json(route, { name: DEPARTMENT, logo: state.logo, navigation_layout: 'left' })
  );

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
  await page.route(
    (url) => url.pathname === '/api/v1/events',
    (route) => json(route, [])
  );
  await page.route('**/api/v1/training/module-config/my-training**', (route) =>
    json(route, { hours_summary: { hours_this_month: 0, total_hours: 0 }, certifications: [] })
  );
  await page.route('**/api/v1/training/programs/enrollments/me**', (route) => json(route, []));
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
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/training/module-config/config', (route) =>
    json(route, { organization_id: ORG_ID, practical_skills_method: 'skills_testing' })
  );
  // The shell's own reads: no notices, no leave requests (the module's
  // requests are off), the shipped session timeout, and scheduling as setup
  // left it, with nothing stored yet.
  await page.route('**/api/v1/system-notices', (route) => json(route, []));
  await page.route('**/api/v1/users/leave-requests/summary', (route) =>
    json(route, { requests_enabled: false, to_decide: 0, waiting_on_me: 0 })
  );
  await page.route('**/api/v1/auth/session-settings', (route) => json(route, { session_timeout_minutes: 60 }));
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
  await page.route('**/api/v1/scheduling/shift-settings', (route) => json(route, { settings: {}, stored: false }));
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

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE, acceptDownloads: true });

test('capture 03-admin-02-members', async ({ page }) => {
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
  await mockMembers(page);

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
  const membersGroup = nav.locator('button[aria-controls="submenu-Members"]');
  const areaCard = (name: string) =>
    main.getByRole('tablist', { name: 'Members admin areas' }).getByRole('tab', { name, exact: true });
  const pageTab = (area: string, name: string) =>
    main.getByRole('tablist', { name: `${area} pages` }).getByRole('tab', { name, exact: true });
  const field = (id: string) => page.locator(`#${id}`);
  const previewNames = main.locator('td[data-label="Name"]');
  const card = (heading: string) =>
    main.locator('div.card').filter({ has: page.getByRole('heading', { name: heading, exact: true }) });

  /** Open Members Administration from the menu, expanding the group if it is closed. */
  const openHub = async () => {
    if ((await membersGroup.getAttribute('aria-expanded')) !== 'true') {
      await tap(page, membersGroup);
      await expect(membersGroup).toHaveAttribute('aria-expanded', 'true');
    }
    await tap(page, navButton('Members Administration'));
    await page.waitForURL('**/members/admin**');
    await main.getByRole('heading', { name: 'Members Administration', level: 1 }).waitFor();
    await settle(page);
  };

  await recordShots(page, '03-admin-02-members', async (shot) => {
    // ── Members Administration ──

    await shot('intro', async () => {
      await expect(main.getByText('New here? Start with the basics')).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('hub', async () => {
      await centre(page, nav.getByText('Administration', { exact: true }));
      await page.waitForTimeout(800);
      await openHub();
      const metrics = main.getByRole('list', { name: 'Headline metrics' });
      await expect(metrics.getByRole('listitem').filter({ hasText: /^Active/ })).toHaveText(/^Active 1/);
      await expect(metrics.getByRole('listitem').filter({ hasText: 'Probationary' })).toBeVisible();
      for (const name of ['Roster', 'Add & Import', 'Settings']) await expect(areaCard(name)).toBeVisible();
      await expect(areaCard('Roster')).toHaveAttribute('aria-selected', 'true');
      await expect(main.locator('td[data-label="Member"]')).toHaveCount(1);
      await expect(main.locator('td[data-label="Member"]')).toContainText(`${OWNER.first} ${OWNER.last}`);
    });

    // ── Adding one member ──

    await shot('add-open', async () => {
      await tap(page, main.getByRole('button', { name: 'Add Member', exact: true }));
      await card('Personal Information').waitFor();
      await settle(page);
      await expect(pageTab('Add & Import', 'Add Member')).toHaveAttribute('aria-selected', 'true');
      // No automatic numbering, so a blank number stays blank.
      await expect(main.getByText('Optional. The department does not number members automatically')).toBeVisible();
      await expect(field('add-membershipNumber')).toHaveAttribute('placeholder', 'FF-001');
      await tap(page, field('add-firstName'));
      await field('add-firstName').pressSequentially(MORGAN.first, { delay: 90 });
      await tap(page, field('add-lastName'));
      await field('add-lastName').pressSequentially(MORGAN.last, { delay: 90 });
      await tap(page, field('add-membershipNumber'));
      await field('add-membershipNumber').pressSequentially(MORGAN.number, { delay: 90 });
    });

    await shot('contact', async () => {
      await centre(page, card('Home Address'));
      await field('add-street').pressSequentially(MORGAN.street, { delay: 40 });
      await field('add-city').pressSequentially(MORGAN.city, { delay: 40 });
      await field('add-state').pressSequentially(MORGAN.state, { delay: 40 });
      await field('add-zipCode').pressSequentially(MORGAN.zip, { delay: 40 });
      await centre(page, card('Contact Information'));
      await field('add-primaryPhone').pressSequentially(MORGAN.phone, { delay: 40 });
      await field('add-email').pressSequentially(MORGAN.email, { delay: 40 });
    });

    await shot('password', async () => {
      const section = card('Account Password');
      await centre(page, section);
      const box = section.getByRole('checkbox', { name: /Set initial password/ });
      await expect(box).not.toBeChecked();
      await expect(box).toBeEnabled();
      await expect(section.getByText('Leave unchecked to email the member a temporary password.')).toBeVisible();
      await expect(
        section.getByText('Either way, the member must change this password at first sign-in.')
      ).toBeVisible();
    });

    await shot('standing', async () => {
      const section = card('Department Information');
      await centre(page, section.getByRole('heading', { name: 'Department Information', exact: true }));
      await expect(field('add-member-class')).toHaveValue('operational');
      await expect(field('add-member-status')).toHaveValue('probationary');
      await expect(field('add-member-status').locator('option', { hasText: 'Full Member' })).toHaveCount(1);
      await expect(field('add-member-status').locator('option', { hasText: 'Senior Member' })).toHaveCount(1);
      await centre(page, field('add-member-status'));
    });

    await shot('rank', async () => {
      await centre(page, field('add-rank'));
      await expect(field('add-role').locator('option', { hasText: 'Secretary' })).toHaveCount(1);
      // Rank mirrors are not offered as positions.
      await expect(field('add-role').locator('option', { hasText: 'Captain' })).toHaveCount(0);
      await page.waitForTimeout(2500);
      await choose(page, field('add-rank'), 'firefighter');
      await page.waitForTimeout(600);
      await choose(page, field('add-station'), MAPLE_RIDGE);
    });

    await shot('emergency', async () => {
      await centre(page, card('Emergency Contact (Primary)'));
      await field('add-emergencyName1').pressSequentially(MORGAN.contact, { delay: 60 });
      await field('add-emergencyRelationship1').pressSequentially(MORGAN.relationship, { delay: 60 });
      await field('add-emergencyPhone1').pressSequentially(MORGAN.contactPhone, { delay: 60 });
      await page.waitForTimeout(600);
      await centre(page, card('Emergency Contact (Secondary)'));
    });

    await shot('save', async () => {
      await tap(page, main.getByRole('button', { name: 'Save Member', exact: true }));
      await expect
        .poll(() => state.creates)
        .toEqual([
          {
            username: 'morgan_lee',
            email: MORGAN.email,
            first_name: MORGAN.first,
            last_name: MORGAN.last,
            address_country: 'USA',
            emergency_contacts: [
              { name: MORGAN.contact, relationship: MORGAN.relationship, phone: MORGAN.contactPhone, is_primary: true },
            ],
            send_welcome_email: true,
            membership_number: MORGAN.number,
            phone: MORGAN.phone,
            hire_date: TODAY,
            member_class: 'operational',
            member_status: 'probationary',
            rank: 'firefighter',
            station: MAPLE_RIDGE,
            address_street: MORGAN.street,
            address_city: MORGAN.city,
            address_state: MORGAN.state,
            address_zip: MORGAN.zip,
          },
        ]);
      await page.waitForURL('**/members');
      await main.getByRole('heading', { name: 'Members', level: 1, exact: true }).waitFor();
      await expect(page.getByText('Member added', { exact: true })).toBeVisible();
      await expect(main.locator('td[data-label="Member"]')).toHaveCount(2);
      await settle(page);
    });

    // ── Importing a roster ──

    await shot('import-open', async () => {
      await openHub();
      await tap(page, areaCard('Add & Import'));
      await tap(page, pageTab('Add & Import', 'Import Members'));
      const how = main.getByRole('heading', { name: 'How to Import Members' });
      await how.waitFor();
      await settle(page);
      const download = page.waitForEvent('download');
      await tap(page, main.getByRole('button', { name: 'Download CSV Template', exact: true }));
      const template = await readFile(await (await download).path(), 'utf8');
      const [head = '', ...examples] = template.trim().split(/\r?\n/);
      expect(head.replace(/^﻿/, '')).toBe(HEADER.join(','));
      expect(examples).toHaveLength(10);
      expect(examples[0]).toMatch(/^John,Doe,Michael,FF-001,/);
      await expect(page.getByText('Template downloaded', { exact: true })).toBeVisible();
    });

    await shot('columns', async () => {
      const steps = main.getByRole('heading', { name: 'How to Import Members' }).locator('xpath=..').locator('ol');
      await expect(steps).toContainText('are required on every row; the rest are optional');
      await expect(steps).toContainText(
        'Role must match a role name configured under Roles; Chief, Captain, Firefighter and the other ranks go in the rank column'
      );
      await centre(page, steps.getByRole('listitem').filter({ hasText: 'memberClass' }));
    });

    await shot('upload', async () => {
      const zone = main.getByRole('button', { name: /Choose a CSV file to upload/ });
      await centre(page, zone);
      const chooser = page.waitForEvent('filechooser');
      await tap(page, zone);
      await (await chooser).setFiles({ name: 'oakville-roster.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) });
      const preview = main.getByRole('heading', { name: 'Step 2: Preview Data' });
      await preview.waitFor();
      await expect(main.getByText('Showing the 4 members that will be imported')).toBeVisible();
      await expect(previewNames).toHaveText(['Jordan Reyes', 'Casey Morgan', 'Riley Park', 'Sam Okafor']);
      await centre(page, preview);
    });

    await shot('problems', async () => {
      const heading = main.getByText('3 rows will not be imported', { exact: true });
      await expect(heading).toBeVisible();
      await expect(main.getByText(/This is the template's example row/)).toBeVisible();
      await expect(main.getByText('joinDate “13/45/2019” is not a recognized date', { exact: false })).toBeVisible();
      await expect(main.getByText('role “FF” does not match any role configured', { exact: false })).toBeVisible();
      await expect(
        main.getByText(`membershipNumber “${MORGAN.number}” already belongs to Morgan Lee`, { exact: false })
      ).toBeVisible();
      await centre(page, main.getByText('Line 5', { exact: true }));
    });

    await shot('shifted', async () => {
      const shift = main.getByText(/Row has 29 values but the header has 28 columns/);
      await expect(shift).toBeVisible();
      await expect(main.getByText(/that looks like a phone number/)).toBeVisible();
      const readings = main.getByRole('group', { name: 'Correct address for line 7' });
      await centre(page, readings);
      await page.waitForTimeout(8500);
      await tap(page, readings.getByRole('button', { name: /^street “12 Elm Street, ?Apt 3”/ }));
      await expect(main.getByText('2 rows will not be imported', { exact: true })).toBeVisible();
      await expect(previewNames).toHaveCount(5);
    });

    await shot('fix', async () => {
      const cell = (column: string) => main.getByLabel(`${column}, line 5`, { exact: true });
      await centre(page, main.getByText('Line 5', { exact: true }));
      await page.waitForTimeout(1200);
      await tap(page, cell('joinDate'));
      await cell('joinDate').fill('');
      await cell('joinDate').pressSequentially(AVERY_FIXED.joinDate, { delay: 80 });
      await tap(page, cell('membershipNumber'));
      await cell('membershipNumber').fill('');
      await cell('membershipNumber').pressSequentially(AVERY_FIXED.membershipNumber, { delay: 80 });
      await choose(page, cell('role'), MEMBER_ROLE.name);
      await page.waitForTimeout(800);
      await tap(page, main.getByRole('button', { name: 'Check 3 Corrections', exact: true }));
      await expect(main.getByText('1 row will not be imported', { exact: true })).toBeVisible();
      // The preview lists five rows at most, in the file's order.
      await expect(main.getByText('Showing the first 5 of 6 members that will be imported')).toBeVisible();
      await expect(previewNames).toHaveText([
        'Jordan Reyes',
        'Casey Morgan',
        'Avery Kim',
        'Riley Park',
        'Taylor Brooks',
      ]);
      await centre(page, main.getByRole('heading', { name: 'Step 2: Preview Data' }));
    });

    await shot('welcome', async () => {
      const box = main.getByRole('checkbox', { name: /Send welcome emails now/ });
      await expect(box).not.toBeChecked();
      await expect(box).toBeEnabled();
      await centre(page, box);
    });

    await shot('import-run', async () => {
      state.createDelay = 1400;
      const start = main.getByRole('button', { name: 'Import 6 Members', exact: true });
      await centre(page, start);
      await tap(page, start);
      await expect(main.getByRole('progressbar', { name: 'Import progress' })).toBeVisible();
      await expect(main.getByRole('button', { name: 'Stop importing', exact: true })).toBeVisible();
      await main.getByRole('heading', { name: 'Import Complete' }).waitFor({ timeout: 20_000 });
      state.createDelay = 0;
      await expect.poll(() => state.creates.slice(1)).toEqual(IMPORTS);
    });

    await shot('results', async () => {
      await centre(page, main.getByRole('heading', { name: 'Import Complete' }));
      await expect(main.getByText('Imported 6 members', { exact: true })).toBeVisible();
      const button = main.getByRole('button', { name: 'Download Error Report', exact: true });
      await centre(page, button);
      await page.waitForTimeout(800);
      const download = page.waitForEvent('download');
      await tap(page, button);
      const report = await readFile(await (await download).path(), 'utf8');
      const lines = report.trim().split(/\r?\n/);
      expect(lines).toHaveLength(2);
      expect((lines[0] ?? '').replace(/^﻿/, '').startsWith('errorReason,firstName,lastName')).toBe(true);
      expect(lines[1]).toContain('John,Doe,Michael,FF-001,');
      await expect(page.getByText('Error report downloaded', { exact: true })).toBeVisible();
    });

    // ── The roster ──

    await shot('roster', async () => {
      // An error notice stays until it's closed, and this one would cover the roster.
      await tap(page, page.getByRole('button', { name: 'Close this notice' }));
      await tap(page, main.getByRole('link', { name: 'View Members', exact: true }));
      await page.waitForURL('**/members');
      await main.getByRole('heading', { name: 'Members', level: 1, exact: true }).waitFor();
      await settle(page);
      await expect(main.locator('td[data-label="Member"]')).toHaveCount(8);
      const search = main.getByRole('textbox', { name: 'Search by name or membership number…' });
      await expect(search).toBeVisible();
      await tap(page, search);
      await search.pressSequentially('OFD-0103', { delay: 120 });
      await expect(main.locator('td[data-label="Member"]')).toHaveCount(1);
      await expect(main.locator('td[data-label="Member"]')).toContainText('Casey Morgan');
      await page.waitForTimeout(1500);
      await search.fill('');
      await expect(main.locator('td[data-label="Member"]')).toHaveCount(8);
    });

    await shot('filter', async () => {
      await expect(main.getByRole('combobox', { name: 'Filter by status' })).toBeVisible();
      await expect(main.getByRole('combobox', { name: 'Filter by member class' })).toBeVisible();
      await page.waitForTimeout(1500);
      await choose(page, main.getByRole('combobox', { name: 'Filter by membership status' }), 'probationary');
      const names = main.locator('td[data-label="Member"]');
      await expect(names).toHaveCount(2);
      await expect(names).toContainText(['Morgan Lee', 'Riley Park']);
      await expect(main.locator('td[data-label="Status"]').first()).toContainText(/Probationary/i);
    });

    await shot('manage', async () => {
      await openHub();
      const rows = main.locator('tr').filter({ has: page.locator('td[data-label="Member"]') });
      await expect(rows).toHaveCount(8);
      const morgan = rows.filter({ hasText: 'Morgan Lee' });
      await expect(morgan.locator('td[data-label="Membership"]')).toContainText('Operational · Probationary member');
      await expect(morgan.getByRole('link', { name: 'Edit Morgan Lee', exact: true })).toBeVisible();
      await expect(morgan.getByRole('button', { name: 'Manage positions for Morgan Lee', exact: true })).toBeVisible();
      const more = morgan.getByRole('button', { name: 'More actions for Morgan Lee', exact: true });
      await centre(page, morgan);
      await tap(page, more);
      const menu = page.getByRole('menu', { name: 'More actions for Morgan Lee' });
      await expect(menu.getByRole('menuitem')).toHaveText(['Reset Password', 'Delete']);
      await page.waitForTimeout(7000);
      await page.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);
    });

    await shot('outro', async () => {
      await centre(page, main.getByRole('heading', { name: 'Members Administration', level: 1 }));
      await settle(page);
    });
  });

  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
