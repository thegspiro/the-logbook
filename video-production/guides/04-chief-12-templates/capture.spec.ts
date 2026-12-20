import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, choose, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Fire Chief & Department Leadership, Chapter 3 — "Event Templates", on a
 * landscape tablet.
 *
 * Signed in as Avery Brooks with exactly the seeded Chief position's grants
 * (the same names as 04-chief-03-events). The department has one template of
 * its own, Weekly Drill Night, so the chapter can:
 *
 * - Create the Monthly Business Meeting template: name, description, type,
 *   default title, place and length, then RSVP & Attendance's Requires RSVP
 *   and Mandatory attendance. Create Template is asserted to POST exactly
 *   that body, and the card then joins the list.
 * - Add the Station Tour starter, asserted to POST
 *   /events/templates/starters/station_tour with no body. Its card then reads
 *   "In your templates" and the copy carries a signup sheet for three.
 * - Pick Station Tour under Start from a Template on Create Event, and show
 *   its Volunteer Sign-Up section already filled in.
 *
 * The starters, the outreach role vocabulary, the staffable event types and
 * the template a starter becomes are read from the backend by
 * `starters.json` (see its `_source`), so the gallery says what the server
 * says. The browser's clock is fixed at 10 AM on the render day. Events
 * serialize snake_case. Every name and place is invented, and every email is
 * at example.com.
 */

const SCREEN = { width: 1180, height: 820 };
const ORG = 'org-1';
const ME = TEST_USER.id;
const TODAY = zoneDay(0);
const iso = (d: Date) => d.toISOString();
const at = (offset: number, hour: number, minute = 0) => iso(zoned(zoneDay(offset), hour, minute));
const STAMP = at(-200, 10);
const MORNING = zoned(TODAY, 10, 0);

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

// ── People and places ───────────────────────────────────────────────────────

interface Person {
  id: string;
  first: string;
  last: string;
  rank: string;
}
const person = (id: string, first: string, last: string, rank = 'firefighter'): Person => ({ id, first, last, rank });
const emailOf = (p: Person) => `${p.first}.${p.last}@example.com`.toLowerCase();

const AVERY = person(ME, 'Avery', 'Brooks', 'fire_chief');
const CASEY = person('u-morgan', 'Casey', 'Morgan', 'captain');
const PAT = person('u-moreno', 'Pat', 'Moreno', 'lieutenant');
const RILEY = person('u-park', 'Riley', 'Park');
const JORDAN = person('u-reyes', 'Jordan', 'Reyes');
const DANA = person('u-whitfield', 'Dana', 'Whitfield', 'lieutenant');
const EVERYONE = [AVERY, CASEY, PAT, RILEY, JORDAN, DANA];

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

const location = (id: string, name: string, address: string) => ({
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
const HALL = location('loc-hall', 'Station 1 Meeting Hall', '100 Example Street');
const BAY = location('loc-bay', 'Station 2 Apparatus Bay', '250 Sample Road');

// ── Templates ───────────────────────────────────────────────────────────────

interface StaffingRoleNeed {
  role: string;
  count: number;
  essential: boolean;
}
interface Starter {
  key: string;
  name: string;
  description: string;
  event_type: string;
  default_duration_minutes: number;
  default_volunteer_setup_minutes: number | null;
  staffing_roles: StaffingRoleNeed[];
  roles_summary: string;
  unavailable_roles: string[];
  already_added: boolean;
}
interface StarterDump {
  starters: Starter[];
  station_tour: Record<string, unknown> & { name: string };
  outreach_roles: { roles: { value: string; label: string }[]; staffable_event_types: string[] };
}
const DUMP = JSON.parse(readFileSync(join(__dirname, 'starters.json'), 'utf8')) as StarterDump;
const TOUR_KEY = 'station_tour';
if (!DUMP.starters.some((s) => s.key === TOUR_KEY)) throw new Error('starters.json has no station_tour starter');

const STARTER_NAMES = [
  'Station Tour',
  'School Fire Safety Visit',
  'CPR / First Aid Class',
  'Smoke Alarm Install Day',
  'Open House',
];

const TEMPLATE_STAMP = at(-90, 9);
const NOW_STAMP = iso(MORNING);
const template = (id: string, name: string, extra: Record<string, unknown>) => ({
  id,
  organization_id: ORG,
  name,
  description: null,
  default_title: null,
  default_description: null,
  default_location_id: null,
  default_location: null,
  default_location_details: null,
  default_duration_minutes: null,
  default_volunteer_setup_minutes: null,
  requires_rsvp: false,
  max_attendees: null,
  is_mandatory: false,
  allow_guests: false,
  ask_dietary_restrictions: false,
  attendee_visibility: null,
  check_in_window_type: null,
  check_in_minutes_before: null,
  check_in_minutes_after: null,
  require_checkout: false,
  send_reminders: true,
  reminder_target: 'going',
  reminder_schedule: [24],
  custom_fields_template: null,
  training_details: null,
  staffing_roles: null,
  is_active: true,
  created_at: TEMPLATE_STAMP,
  updated_at: TEMPLATE_STAMP,
  ...extra,
});
const DRILL_NIGHT = template('tpl-drill-night', 'Weekly Drill Night', {
  description: 'Tuesdays, 7 to 9 PM at Station 2',
  event_type: 'training',
  default_title: 'Drill Night',
  default_location: BAY.name,
  default_duration_minutes: 120,
});

/** What the chief types into the New Template form, and so what the POST must carry. */
const MEETING = {
  name: 'Monthly Business Meeting',
  description: 'Second Tuesday of the month, 7 PM',
  event_type: 'business_meeting',
  default_title: 'Business Meeting',
  default_location: HALL.name,
  default_duration_minutes: 120,
};

const state = {
  templates: [DRILL_NIGHT] as Record<string, unknown>[],
  created: [] as Record<string, unknown>[],
  starterAdds: [] as (string | null)[],
};

function starters(): Starter[] {
  const taken = new Set(state.templates.filter((t) => t.is_active).map((t) => String(t.name).trim().toLowerCase()));
  return DUMP.starters.map((s) => ({ ...s, already_added: taken.has(s.name.toLowerCase()) }));
}

// Registered after signIn's fixtures, so these answer first for their URLs.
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
  await page.route('**/api/v1/scheduling/my-hours-history**', (route) =>
    json(route, { current_month: { hours: 0, shifts: 0, calls: 0 }, months: [], years: [], all_time: { hours: 0 } })
  );
  await page.route('**/api/v1/locations**', (route) => json(route, [HALL, BAY]));
  await page.route('**/api/v1/event-requests/outreach-roles', (route) => json(route, DUMP.outreach_roles));

  // ── Events ──
  await page.route(
    (url) => url.pathname === '/api/v1/events' || url.pathname.startsWith('/api/v1/events/'),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname.replace(/^\/api\/v1\/events/, '').replace(/^\//, '');
      const method = req.method();

      if (path === '' && method === 'GET') return json(route, []);
      if (path === 'templates' && method === 'GET') {
        const all = url.searchParams.get('include_inactive') === 'true';
        return json(route, all ? state.templates : state.templates.filter((t) => t.is_active));
      }
      if (path === 'templates' && method === 'POST') {
        const sent = req.postDataJSON() as Record<string, unknown>;
        state.created.push(sent);
        const made = template('tpl-business', String(sent.name), {
          ...sent,
          created_at: NOW_STAMP,
          updated_at: NOW_STAMP,
        });
        state.templates.push(made);
        return json(route, made, 201);
      }
      if (path === 'templates/starters' && method === 'GET') return json(route, starters());
      if (path === `templates/starters/${TOUR_KEY}` && method === 'POST') {
        state.starterAdds.push(req.postData());
        const made = template('tpl-station-tour', DUMP.station_tour.name, {
          ...DUMP.station_tour,
          created_at: NOW_STAMP,
          updated_at: NOW_STAMP,
        });
        state.templates.push(made);
        return json(route, made, 201);
      }
      if (path === 'missed-mandatory') return json(route, []);
      if (path === 'visible-event-types') {
        return json(route, {
          visible_event_types: [
            'business_meeting',
            'public_education',
            'training',
            'social',
            'fundraiser',
            'ceremony',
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
  await page.route('**/api/v1/prospective-members/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/prospects')) return json(route, { items: [], total: 0, limit: 10, offset: 0 });
    return json(route, []);
  });
  await page.route('**/api/v1/training/courses**', (route) => json(route, []));
  await page.route('**/api/v1/training/requirements**', (route) => json(route, []));
  await page.route('**/api/v1/training/categories**', (route) => json(route, []));
  await page.route('**/api/v1/training/programs/programs**', (route) => json(route, []));
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 04-chief-12-templates', async ({ page }) => {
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
  await page.clock.setFixedTime(MORNING);
  await signIn(page, { permissions: CHIEF_PERMISSIONS });
  await page.evaluate((id) => localStorage.setItem(`logbook.learning-prompt-dismissed.v1.${id}`, '1'), ME);
  await mock(page);
  await page.goto('/events/templates');

  const main = page.getByRole('main');
  const toasts = page.locator('[data-rht-toaster] [role="status"]');
  const toastsGone = async () => {
    await page.mouse.move(SCREEN.width - 8, SCREEN.height - 8);
    await expect(toasts).toHaveCount(0, { timeout: 12_000 });
  };
  const gallery = main.getByRole('region', { name: 'Starter templates' });
  const card = (name: string) =>
    main.locator('div.card').filter({ has: page.getByRole('heading', { name, exact: true }) });

  await main.getByRole('heading', { name: 'Event Templates' }).waitFor({ timeout: 15_000 });
  await gallery.waitFor({ timeout: 15_000 });
  await card('Weekly Drill Night').waitFor();
  await settle(page);

  await recordShots(page, '04-chief-12-templates', async (shot) => {
    await shot('page', async () => {
      // The header and its Events sections row first, while the narration names them.
      await expect(main.getByRole('link', { name: 'Event Templates' }).first()).toBeVisible();
      await page.waitForTimeout(7000);
      await centre(page, card('Weekly Drill Night'));
      await expect(card('Weekly Drill Night')).toContainText('Training');
      await expect(card('Weekly Drill Night')).toContainText('120 min');
      await page.waitForTimeout(1500);
    });

    const dialog = page.getByRole('dialog', { name: 'Create Template' });
    await shot('create', async () => {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(500);
      await tap(page, main.getByRole('button', { name: 'New Template' }));
      await dialog.waitFor();
      await page.waitForTimeout(600);
      await dialog.getByLabel('Template Name').pressSequentially(MEETING.name, { delay: 40 });
      await dialog.getByLabel('Description', { exact: true }).pressSequentially(MEETING.description, { delay: 30 });
      await choose(page, dialog.locator('#template-event-type'), MEETING.event_type);
      const title = dialog.getByLabel('Default Title');
      await centre(page, title);
      await title.pressSequentially(MEETING.default_title, { delay: 40 });
      await dialog.getByLabel('Default Location').pressSequentially(MEETING.default_location, { delay: 30 });
      await dialog.getByLabel('Default Duration (minutes)').fill(String(MEETING.default_duration_minutes));
      await page.waitForTimeout(800);
    });

    await shot('rsvp', async () => {
      const section = dialog.getByRole('button', { name: 'RSVP & Attendance' });
      await centre(page, section);
      await tap(page, section);
      await tap(page, dialog.getByLabel('Requires RSVP'));
      await tap(page, dialog.getByLabel('Mandatory attendance'));
      await page.waitForTimeout(800);
      await tap(page, dialog.getByRole('button', { name: 'Create Template' }));
      await dialog.waitFor({ state: 'hidden' });
      expect(state.created).toHaveLength(1);
      expect(state.created[0]).toMatchObject({ ...MEETING, requires_rsvp: true, is_mandatory: true });
      const made = card(MEETING.name);
      await made.waitFor();
      await toastsGone();
      await centre(page, made);
      await expect(made).toContainText('RSVP Required');
      await expect(made).toContainText('Mandatory');
      await page.waitForTimeout(1200);
    });

    const tour = gallery.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Station Tour' }) });
    await shot('starters', async () => {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(600);
      await centre(page, gallery);
      await expect(gallery.getByRole('heading', { level: 3 })).toHaveText(STARTER_NAMES);
      await page.waitForTimeout(2500);
    });

    await shot('add', async () => {
      await tap(page, tour.getByRole('button', { name: 'Add Station Tour to your templates' }));
      await expect(tour).toContainText('In your templates');
      expect(state.starterAdds).toEqual([null]);
      await page.waitForTimeout(1200);
      const copy = card('Station Tour');
      await toastsGone();
      await centre(page, copy);
      await expect(copy).toContainText('Signup sheet for 3');
      await page.waitForTimeout(1500);
    });

    const picker = main.getByRole('combobox', { name: 'Start from a template' });
    await shot('use', async () => {
      await page.goto('/events/admin?tab=create');
      await picker.waitFor({ timeout: 15_000 });
      await settle(page);
      await centre(page, picker);
      await page.waitForTimeout(600);
      await choose(page, picker, 'tpl-station-tour');
      const title = main.getByRole('textbox', { name: 'Title', exact: true });
      await expect(title).toHaveValue('Station Tour');
      await centre(page, title);
      await page.waitForTimeout(2000);
    });

    await shot('sheet', async () => {
      const sheet = main.getByRole('region', { name: 'Volunteer Sign-Up' });
      await centre(page, sheet);
      await page.waitForTimeout(3500);
    });
  });
});
