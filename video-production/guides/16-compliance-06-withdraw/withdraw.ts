import type { Page, Route } from '@playwright/test';

import { TEST_USER } from '../../../frontend/src/e2e/helpers';
import { ZONE, dayKey, zoneDay } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Rowan Castellano's member profile and its Qualifications card, and the
 * routes that answer for them. Every name, date and number is invented.
 *
 * Strict: a catch-all registered after the E2E fixtures records every request
 * no route here answers, and the capture fails on any of them.
 */

export const SCREEN = { width: 1180, height: 820 };
const ORG = 'org-1';
const day = (offset: number) => dayKey(zoneDay(offset));

export const OFFICER = { id: 'officer-ellery', first: 'Morgan', last: 'Ellery' };
export const MEMBER = { id: 'member-castellano', first: 'Rowan', last: 'Castellano' };
export const MEMBER_NAME = `${MEMBER.first} ${MEMBER.last}`;
const OFFICER_NAME = `${OFFICER.first} ${OFFICER.last}`;

export const PERMISSIONS = ['members.view', 'members.manage', 'training.view', 'training.manage'];

export const REASON = 'State certification lapsed. Restore when the renewal is on file.';

const ME = {
  ...TEST_USER,
  id: OFFICER.id,
  organization_id: ORG,
  username: 'mellery',
  email: 'morgan.ellery@example.com',
  first_name: OFFICER.first,
  last_name: OFFICER.last,
  membership_type: 'active',
  rank: 'lieutenant',
  timezone: ZONE,
  permissions: PERMISSIONS,
};

const SERVICE_DAYS = 1460;
const HIRED = day(-SERVICE_DAYS);
const EMT_DONE = day(-300);

const MEMBER_RECORD = {
  id: MEMBER.id,
  organization_id: ORG,
  username: 'rcastellano',
  email: 'rowan.castellano@example.com',
  first_name: MEMBER.first,
  middle_name: null,
  last_name: MEMBER.last,
  preferred_name: null,
  full_name: MEMBER_NAME,
  display_name: MEMBER_NAME,
  membership_number: 'OFD-0142',
  phone: '(217) 555-0142',
  mobile: null,
  personal_email: null,
  photo_url: null,
  status: 'active',
  is_active: true,
  mfa_enabled: false,
  rank: 'firefighter',
  member_class: 'operational',
  membership_type: 'active',
  member_status: 'regular',
  hire_date: HIRED,
  service_since: HIRED,
  station: 'Station 1',
  platoon: null,
  date_of_birth: null,
  address_street: null,
  address_city: null,
  address_state: null,
  address_zip: null,
  address_country: null,
  emergency_contacts: [],
  notification_preferences: { email_notifications: true, sms_notifications: false },
  profile_visibility: { email: true, personal_email: false, phone: true, mobile: false, address: false },
  roles: [],
  past_positions: [],
  permissions: [],
};

export const EMT = 'EMT';
export const DRIVER = 'Driver / Operator';

interface Card {
  id: string;
  user_id: string;
  qualification_code: string;
  label: string;
  positions: string[];
  granted_on: string | null;
  expires_on: string | null;
  notes: string | null;
  source: 'manual' | 'training_record';
  in_force: boolean;
  department_defined: boolean;
  training_supported: boolean;
  training_granted_on: string | null;
  training_expires_on: string | null;
  withdrawn: boolean;
  withdrawn_at: string | null;
  withdrawn_by_name: string | null;
  withdrawn_reason: string | null;
}

const card = (over: Partial<Card> & Pick<Card, 'qualification_code' | 'label' | 'positions'>): Card => ({
  id: `mq-${over.qualification_code}`,
  user_id: MEMBER.id,
  granted_on: null,
  expires_on: null,
  notes: null,
  source: 'manual',
  in_force: true,
  department_defined: false,
  training_supported: false,
  training_granted_on: null,
  training_expires_on: null,
  withdrawn: false,
  withdrawn_at: null,
  withdrawn_by_name: null,
  withdrawn_reason: null,
  ...over,
});

/** Granted by completing EMT Basic, which certifies EMT for 24 months. */
const EMT_CARD = card({
  qualification_code: 'emt',
  label: EMT,
  positions: ['ems'],
  granted_on: EMT_DONE,
  expires_on: day(-300 + 730),
  source: 'training_record',
});

/** Entered by an officer: held from a previous department, with no course behind it here. */
const DRIVER_CARD = card({
  qualification_code: 'driver_operator',
  label: DRIVER,
  positions: ['driver'],
  granted_on: day(-900),
  notes: 'Held at the member’s previous department; road test on file.',
});

export const state = {
  cards: [EMT_CARD, DRIVER_CARD] as Card[],
  removals: [] as { code: string; source: string | null; body: unknown }[],
  restores: [] as string[],
  unexpected: [] as string[],
  unmocked: new Set<string>(),
};

const refuse = (route: Route, what: string) => {
  state.unexpected.push(`${route.request().method()} ${what}`);
  return json(route, { detail: 'Not expected in this guide' }, 400);
};

/** As the qualifications endpoints answer: the member's whole list after each write. */
function qualificationsRoute(route: Route, rest: string) {
  const req = route.request();
  const method = req.method();
  if (rest === '' && method === 'GET') return json(route, state.cards);
  const [code = '', action = ''] = rest.split('/');
  const index = state.cards.findIndex((c) => c.qualification_code === code);
  const held = state.cards[index];
  if (!held) return refuse(route, `/users/${MEMBER.id}/qualifications/${rest}`);
  if (method === 'DELETE' && action === '') {
    const source = new URL(req.url()).searchParams.get('source');
    const raw = req.postData();
    const body: unknown = raw ? JSON.parse(raw) : null;
    state.removals.push({ code, source, body });
    if (held.source === 'training_record') {
      // QualificationService.revoke: a card training earned is withdrawn, not deleted.
      const reason = (body as { reason?: string } | null)?.reason?.trim() || null;
      state.cards[index] = {
        ...held,
        in_force: false,
        withdrawn: true,
        withdrawn_at: new Date().toISOString(),
        withdrawn_by_name: OFFICER_NAME,
        withdrawn_reason: reason,
      };
    } else {
      state.cards.splice(index, 1);
    }
    return json(route, state.cards);
  }
  if (method === 'POST' && action === 'restore') {
    state.restores.push(code);
    // recompute(restore=True): the withdrawal lifts and the dates settle on
    // the completion that still supports it.
    state.cards[index] = {
      ...held,
      in_force: true,
      withdrawn: false,
      withdrawn_at: null,
      withdrawn_by_name: null,
      withdrawn_reason: null,
    };
    return json(route, state.cards);
  }
  return refuse(route, `/users/${MEMBER.id}/qualifications/${rest}`);
}

function usersRoute(route: Route) {
  const req = route.request();
  const path = new URL(req.url()).pathname.replace(/^\/api\/v1\/users\/?/, '');
  const prefix = `${MEMBER.id}/qualifications`;
  if (path === prefix || path.startsWith(`${prefix}/`)) {
    return qualificationsRoute(route, path.slice(prefix.length).replace(/^\//, ''));
  }
  if (req.method() !== 'GET') return refuse(route, `/users/${path}`);
  if (path === '') return json(route, [MEMBER_RECORD]);
  if (path === 'me/crew') return json(route, { members: [] });
  if (path === 'leave-requests/summary') {
    return json(route, { requests_enabled: false, to_decide: 0, waiting_on_me: 0 });
  }
  if (path === 'membership-tiers/names') return json(route, { tiers: [] });
  if (path === 'contact-info-enabled') {
    return json(route, { enabled: true, show_email: true, show_phone: true, show_mobile: false });
  }
  if (path === `${MEMBER.id}/with-roles`) return json(route, MEMBER_RECORD);
  if (path === `${MEMBER.id}/leaves-of-absence`) return json(route, []);
  if (path === `${MEMBER.id}/supervisor`) return json(route, { member_id: MEMBER.id, current: null, history: [] });
  if (path === `${MEMBER.id}/status-change`) {
    return json(route, {
      user_id: MEMBER.id,
      status: 'active',
      status_changed_at: null,
      status_change_reason: null,
      allowed_next_statuses: ['suspended', 'probationary', 'dropped_voluntary', 'dropped_involuntary', 'deceased'],
    });
  }
  if (path === `${MEMBER.id}/service-history`) {
    return json(route, {
      user_id: MEMBER.id,
      hire_date: HIRED,
      periods: [
        {
          id: `sp-${MEMBER.id}`,
          start_date: HIRED,
          start_is_hire_date: true,
          end_date: null,
          separation_status: null,
          counts_toward_service: true,
          notes: null,
          days: SERVICE_DAYS,
        },
      ],
      credited_days: SERVICE_DAYS,
      credited_years: 4,
      prior_days: 0,
      effective_service_start: HIRED,
      is_recorded: true,
      is_estimated: false,
      default_rejoin_credit: 'continue',
    });
  }
  state.unmocked.add(`GET /users/${path}`);
  return route.fallback();
}

const MODULE_SETTINGS: Record<string, boolean> = {
  training: true,
  inventory: true,
  scheduling: true,
  apparatus: true,
  minutes: true,
  reports: true,
  notifications: true,
  forms: true,
  integrations: false,
  facilities: true,
  prospective_members: false,
  public_info: false,
  communications: false,
  elections: false,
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

const RANKS = [
  ['captain', 'Captain'],
  ['lieutenant', 'Lieutenant'],
  ['firefighter', 'Firefighter'],
].map(([code = '', name = ''], i) => ({
  id: `rank-${code}`,
  organization_id: ORG,
  rank_code: code,
  display_name: name,
  description: null,
  sort_order: i,
  is_active: true,
  eligible_positions: null,
  default_permission_count: 1,
  is_built_in: true,
  created_at: '2026-12-01T15:00:00Z',
  updated_at: '2026-12-01T15:00:00Z',
}));

/** Registered after signIn's fixtures, so every route here answers first. */
export async function mock(page: Page) {
  // Every request that reaches here was answered by no route of this guide's
  // and would get the fixtures' generic answer; it is recorded, and fails the run.
  await page.route('**/api/v1/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, '');
    if (request.method() === 'GET') state.unmocked.add(`GET ${path}`);
    else state.unexpected.push(`${request.method()} ${path}`);
    return route.fallback();
  });
  // The side navigation asks whether the Hours Board is switched on.
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/auth/me', (route) => json(route, ME));
  await page.route('**/api/v1/auth/branding', (route) =>
    json(route, { name: 'Oakville Fire Department', logo: null, navigation_layout: 'left' })
  );
  await page.route('**/api/v1/auth/oauth-config', (route) =>
    json(route, { googleEnabled: false, microsoftEnabled: false, authentikEnabled: false })
  );
  await page.route('**/api/v1/auth/session-settings', (route) =>
    json(route, { session_timeout_minutes: 60, password_max_age_days: 90, is_kiosk: false, kiosk_available: true })
  );
  await page.route('**/api/v1/organization/modules', (route) => json(route, MODULES));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/notifications/my/unread-count', (route) => json(route, { unread_count: 0 }));
  await page.route('**/api/v1/training/module-config/config', (route) =>
    json(route, { organization_id: ORG, practical_skills_method: 'skills_testing' })
  );
  await page.route('**/api/v1/prospective-members/my-applicants**', (route) => json(route, []));
  await page.route('**/api/v1/operational-ranks**', (route) => json(route, RANKS));
  await page.route(
    (url) => url.pathname === '/api/v1/qualifications',
    (route) => json(route, { built_in: [], department: [] })
  );
  await page.route('**/api/v1/onboarding/status', (route) =>
    json(route, {
      needs_onboarding: false,
      is_completed: true,
      current_step: 12,
      total_steps: 12,
      steps_completed: {},
      organization_name: 'Oakville Fire Department',
    })
  );
  // Rowan's training: the EMT Basic completion that granted the EMT card.
  // The profile asks for the member's event attendance requirements (#5474);
  // this department sets none.
  await page.route('**/api/v1/compliance/event-requirements/members/**', (route) => json(route, []));
  await page.route(`**/api/v1/training/compliance-summary/${MEMBER.id}**`, (route) =>
    json(route, {
      user_id: MEMBER.id,
      requirements_met: 0,
      requirements_total: 0,
      certs_expiring_soon: 0,
      certs_expired: 0,
      compliance_status: 'green',
      compliance_label: 'Not applicable',
      hours_this_year: 0,
      active_certifications: 1,
    })
  );
  // The member profile's event attendance requirements. None are set up in
  // this department, so the section stays empty rather than showing a failed read.
  await page.route('**/api/v1/compliance/event-requirements/members/**', (route) => json(route, []));
  await page.route(`**/api/v1/training/module-config/members/${MEMBER.id}/requirements**`, (route) =>
    json(route, {
      user_id: MEMBER.id,
      as_of: day(0),
      standing: 'green',
      leave_month_rule: 'any_day',
      requirements_summary: { total_requirements: 0, met_requirements: 0, avg_compliance: 100 },
      requirements_detail: [],
      leaves_of_absence: [],
    })
  );
  await page.route('**/api/v1/training/records**', (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('user_id') !== MEMBER.id || Number(url.searchParams.get('skip') ?? '0') > 0) {
      return json(route, []);
    }
    return json(route, [
      {
        id: 'tr-emt-basic',
        organization_id: ORG,
        user_id: MEMBER.id,
        course_name: 'EMT Basic',
        training_type: 'certification',
        completion_date: EMT_DONE,
        expiration_date: day(-300 + 730),
        hours_completed: 150,
        status: 'completed',
        created_at: `${EMT_DONE}T22:00:00Z`,
        updated_at: `${EMT_DONE}T22:00:00Z`,
      },
    ]);
  });
  await page.route(
    (url) => url.pathname === '/api/v1/users' || url.pathname.startsWith('/api/v1/users/'),
    (route) => usersRoute(route)
  );
}
