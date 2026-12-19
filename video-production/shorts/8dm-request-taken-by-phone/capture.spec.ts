import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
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
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8DM — "A Request Taken by Phone", on an officer's phone (events.manage).
 *
 * Events Administration › Outreach Requests holds two requests already being
 * worked. New request opens the dialog with How it came in on Phone call (the
 * dialog's own default). The officer types the caller's name, organization
 * and a phone number, and no email, so Email the requester a confirmation is
 * unticked and disabled with "Needs an email address…". Station Tour, what
 * they asked for, and an audience of 25 are filled in, the rest left as the
 * dialog sets it.
 *
 * Add request is asserted to POST /event-requests with exactly the body
 * NewRequestDialog builds for that form: source "phone", no contact_email,
 * no assigned_to (Department default), and notify_requester false. The mock
 * answers as create_staff_event_request does: submitted, source phone, the
 * department's default coordinator applied (apply_default_assignee), and the
 * activity "Entered by … from a phone call" (_SOURCE_PHRASES). The request's
 * page then reads "Came in by: Phone call" and "No email given", and the
 * board, reached by its breadcrumb, lists it under Needs a reply.
 *
 * Every GET the signIn fixtures' catch-all answers with `{}` is recorded and
 * fails the capture. Every name, place and number is invented; the phone
 * numbers are 555-01xx and the emails example.org.
 */

const ORG = 'org-1';
const OFFICER = { ...TEST_USER, first_name: 'Dana', last_name: 'Whitfield' };
const PERMISSIONS = [...TEST_USER.permissions, 'events.view', 'events.create', 'events.edit', 'events.manage'];
const MORNING = zoned(zoneDay(0), 10, 0);
const iso = (d: Date) => d.toISOString();

const NEW_ID = 'req-library-tour';
const CALLER = {
  name: 'Priya Nair',
  organization: 'Oakville Public Library',
  phone: '(555) 555-0137',
  description: 'A fire safety talk for the summer reading club: children aged 6 to 10 and a few parents.',
  audience: 25,
};
const DEFAULT_COORDINATOR = { id: 'member-casey', name: 'Casey Morgan' };

const LABELS = {
  fire_safety_demo: 'Fire Safety Demo',
  station_tour: 'Station Tour',
  school_visit: 'School Visit',
  cpr_first_aid: 'CPR / First Aid Class',
};

/** Two requests already on the board, so the new one is alone under Needs a reply. */
const EXISTING = [
  {
    id: 'req-maple-block-party',
    contact_name: 'Tom Hadley',
    contact_email: 'thadley@example.org',
    organization_name: 'Maple Street Neighbors',
    outreach_type: 'fire_safety_demo',
    status: 'in_progress',
    date_flexibility: 'specific_dates',
    preferred_date_start: dayKey(zoneDay(30)),
    audience_size: 80,
    assigned_to: DEFAULT_COORDINATOR.id,
    assignee_name: DEFAULT_COORDINATOR.name,
    short_notice: false,
    source: 'web',
    task_completions: {
      review_request: {
        completed: true,
        completed_by: DEFAULT_COORDINATOR.id,
        completed_at: iso(zoned(zoneDay(-3), 9, 0)),
      },
    },
    staffing_slots_filled: null,
    staffing_slots_total: null,
    created_at: iso(zoned(zoneDay(-5), 15, 0)),
  },
  {
    id: 'req-scout-tour',
    contact_name: 'Lena Ortiz',
    contact_email: 'lortiz@example.org',
    organization_name: 'Scout Pack 41',
    outreach_type: 'station_tour',
    status: 'scheduled',
    date_flexibility: 'specific_dates',
    event_date: iso(zoned(zoneDay(12), 18, 30)),
    audience_size: 16,
    assigned_to: DEFAULT_COORDINATOR.id,
    assignee_name: DEFAULT_COORDINATOR.name,
    short_notice: false,
    source: 'web',
    staffing_shift_id: 'shift-scout-tour',
    staffing_slots_filled: 3,
    staffing_slots_total: 3,
    created_at: iso(zoned(zoneDay(-20), 11, 0)),
  },
];

const state = {
  posts: [] as Record<string, unknown>[],
  unmocked: new Set<string>(),
};

/** EventRequestResponse as create_staff_event_request returns it for the form below. */
function created() {
  const at = iso(MORNING);
  return {
    id: NEW_ID,
    organization_id: ORG,
    contact_name: CALLER.name,
    contact_email: null,
    contact_phone: CALLER.phone,
    organization_name: CALLER.organization,
    outreach_type: 'fire_safety_demo',
    description: CALLER.description,
    date_flexibility: 'flexible',
    preferred_time_of_day: 'flexible',
    audience_size: CALLER.audience,
    venue_preference: 'their_location',
    status: 'submitted',
    assigned_to: DEFAULT_COORDINATOR.id,
    assignee_name: DEFAULT_COORDINATOR.name,
    task_completions: {},
    automatic_tasks: {},
    status_token: 'tok-library-tour',
    source: 'phone',
    created_at: at,
    updated_at: at,
    activity_log: [
      {
        id: 'act-entered',
        action: 'submitted',
        new_status: 'submitted',
        notes: 'Entered by Dana Whitfield from a phone call',
        details: { source: 'phone' },
        performed_by: OFFICER.id,
        performer_name: 'Dana Whitfield',
        created_at: at,
      },
      {
        id: 'act-assigned',
        action: 'assigned',
        notes: `Assigned to ${DEFAULT_COORDINATOR.name}`,
        details: {
          assigned_to: DEFAULT_COORDINATOR.id,
          assignee_name: DEFAULT_COORDINATOR.name,
          previous_assignee: null,
        },
        created_at: at,
      },
    ],
  };
}

/** The board's row for it, as list_event_requests builds one. */
function createdRow() {
  const c = created();
  return {
    id: c.id,
    contact_name: c.contact_name,
    contact_email: null,
    organization_name: c.organization_name,
    outreach_type: c.outreach_type,
    status: c.status,
    date_flexibility: c.date_flexibility,
    audience_size: c.audience_size,
    assigned_to: c.assigned_to,
    assignee_name: c.assignee_name,
    task_completions: {},
    short_notice: false,
    source: 'phone',
    staffing_slots_filled: null,
    staffing_slots_total: null,
    created_at: c.created_at,
  };
}

const board = () => (state.posts.length > 0 ? [createdRow(), ...EXISTING] : EXISTING);

const MEMBERS = [
  { id: OFFICER.id, first_name: 'Dana', last_name: 'Whitfield', status: 'active', email: 'dwhitfield@example.org' },
  {
    id: DEFAULT_COORDINATOR.id,
    first_name: 'Casey',
    last_name: 'Morgan',
    status: 'active',
    email: 'cmorgan@example.org',
  },
];

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/auth/me', (route) => json(route, { ...OFFICER, permissions: PERMISSIONS }));
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'scheduling', 'training'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/event-requests/outreach-roles', (route) =>
    json(route, {
      roles: [
        { value: 'educator', label: 'Educator' },
        { value: 'tour_guide', label: 'Tour Guide' },
      ],
      staffable_event_types: ['public_education', 'fundraiser', 'ceremony', 'social'],
    })
  );
  await page.route('**/api/v1/event-requests/types/labels**', (route) => json(route, LABELS));
  await page.route(
    (url) => url.pathname === '/api/v1/event-requests',
    (route) => {
      const req = route.request();
      if (req.method() === 'GET') return json(route, board());
      if (req.method() !== 'POST') return json(route, { detail: 'unexpected' }, 405);
      state.posts.push(req.postDataJSON() as Record<string, unknown>);
      return json(route, created(), 201);
    }
  );
  await page.route(`**/api/v1/event-requests/${NEW_ID}`, (route) => json(route, created()));
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    (route) => json(route, MEMBERS)
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8dm-request-taken-by-phone', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await page.clock.setFixedTime(MORNING);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto('/events/admin?tab=requests');

  const main = page.getByRole('main');
  const newRequest = main.getByRole('button', { name: 'New request', exact: true });
  const dialog = page.getByRole('dialog', { name: 'New request' });
  const source = dialog.locator('#new-request-source');
  const confirmation = dialog.getByRole('checkbox', { name: /Email the requester a confirmation/ });
  await main.getByRole('heading', { name: 'In progress' }).waitFor();
  await settle(page);
  await centre(page, main.getByRole('heading', { name: 'Outreach Requests' }));

  await recordShots(page, '8dm-request-taken-by-phone', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1800);
      await tap(page, newRequest);
      await dialog.waitFor();
      await page.waitForTimeout(600);
    });

    await shot('caller', async () => {
      await expect(source.locator('option')).toHaveText(['Phone call', 'Email', 'In person', 'Other']);
      await expect(source.locator('option:checked')).toHaveText('Phone call');
      await page.waitForTimeout(900);
      const name = dialog.locator('#new-request-name');
      await tap(page, name);
      await name.pressSequentially(CALLER.name, { delay: 60 });
      const organization = dialog.getByRole('textbox', { name: /^Organization/ });
      await tap(page, organization);
      await organization.pressSequentially(CALLER.organization, { delay: 45 });
      const phone = dialog.locator('#new-request-phone');
      await tap(page, phone);
      await phone.pressSequentially(CALLER.phone, { delay: 60 });
      await page.waitForTimeout(400);
    });

    await shot('details', async () => {
      const type = dialog.locator('#new-request-type');
      await centre(page, type);
      await choose(page, type, 'fire_safety_demo');
      await expect(type.locator('option:checked')).toHaveText('Fire Safety Demo');
      const description = dialog.locator('#new-request-description');
      await tap(page, description);
      await description.fill(CALLER.description);
      const audience = dialog.locator('#new-request-audience');
      await tap(page, audience);
      await audience.pressSequentially(String(CALLER.audience), { delay: 120 });
      await page.waitForTimeout(400);
    });

    await shot('confirm', async () => {
      await centre(page, confirmation);
      await expect(confirmation).not.toBeChecked();
      await expect(confirmation).toBeDisabled();
      await expect(
        dialog.getByText(
          'Needs an email address. Without one, copy the status link from the request and send it yourself.',
          { exact: true }
        )
      ).toBeVisible();
      await expect(
        dialog.locator('select').filter({ hasText: 'Department default' }).locator('option:checked')
      ).toHaveText('Department default');
      await page.waitForTimeout(1500);
    });

    await shot('save', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Add request', exact: true }));
      await expect.poll(() => state.posts.length).toBe(1);
      expect(state.posts[0]).toEqual({
        source: 'phone',
        contact_name: CALLER.name,
        contact_phone: CALLER.phone,
        organization_name: CALLER.organization,
        outreach_type: 'fire_safety_demo',
        description: CALLER.description,
        date_flexibility: 'flexible',
        preferred_time_of_day: 'flexible',
        audience_size: CALLER.audience,
        venue_preference: 'their_location',
        notify_requester: false,
      });
      await page.waitForURL(`**/events/admin/requests/${NEW_ID}`);
      await expect(page.getByText(`Request from ${CALLER.name} added.`)).toBeVisible();
      const cameIn = main.getByText('Came in by: Phone call', { exact: true });
      await cameIn.waitFor();
      await expect(main.getByText('No email given', { exact: true })).toBeVisible();
      await settle(page);
      await centre(page, cameIn);
      await page.waitForTimeout(1200);
    });

    await shot('board', async () => {
      await expect(main.getByText('Entered by Dana Whitfield from a phone call', { exact: true })).toBeVisible();
      const crumb = main
        .getByRole('navigation', { name: 'Breadcrumb' })
        .getByRole('link', { name: 'Outreach Requests' });
      await centre(page, crumb);
      await tap(page, crumb);
      const reply = main.getByRole('heading', { name: 'Needs a reply' });
      await reply.waitFor();
      const section = main.getByRole('region', { name: 'Needs a reply' });
      await expect(section.getByRole('listitem')).toHaveCount(1);
      await expect(section).toContainText(CALLER.organization);
      await settle(page);
      await centre(page, reply);
      await page.waitForTimeout(1800);
    });
  });

  expect(state.posts).toHaveLength(1);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
