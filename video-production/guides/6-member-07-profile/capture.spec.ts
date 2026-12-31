import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre as centreOn, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { menuEntry } from '../../lib/sideMenu';

/**
 * Member Guide, Chapter 7 — "Your Profile & Personal Settings", on a landscape
 * tablet.
 *
 * Serves the member's own record (a lieutenant on B platoon, with service
 * credited from 2016), their privacy choices with photo use and roster listing
 * unanswered, a year of shift hours, and a crew of three who report to them.
 * Privacy choices and the text-message consent remember what the member sets.
 *
 * The member holds only what the member position grants. The data export is a
 * short invented file, never a real member's record, and every name, number
 * and address on screen is invented.
 */

const SCREEN = { width: 1180, height: 820 };
const ME = 'e2e-user-id'; // signIn's fixture user
const DAY = 86_400_000;

const NOW = zoned(zoneDay(0), 10, 0);
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY).toISOString();

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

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

const consents: Record<string, boolean | null> = {
  photo_use: null,
  public_roster_listing: null,
  sms_notifications: false,
};

async function mockAccount(page: Page) {
  await page.route('**/api/v1/users/*/with-roles**', (route) => json(route, ME_RECORD));
  await page.route('**/api/v1/users/*/contact-info**', (route) => json(route, ME_RECORD));
  await page.route('**/api/v1/users/me/email-choices**', (route) =>
    json(route, {
      email_notifications: true,
      choices: [['event_reminders', 'Event reminders', ['Reminders before events']]].map(([key, label, includes]) => ({
        key,
        label,
        audience: 'members',
        includes,
        enabled: true,
      })),
      always_sent: ['Account and security', 'Election ballots', 'Department messages'],
    })
  );
  await page.route('**/api/v1/users/me/consents**', (route) => {
    const req = route.request();
    if (req.method() === 'PUT') {
      const url = new URL(req.url());
      const type = url.pathname.split('/').pop() ?? '';
      consents[type] = url.searchParams.get('granted') === 'true';
      return json(route, {});
    }
    return json(
      route,
      Object.entries(consents).map(([consent_type, granted]) => ({
        consent_type,
        granted,
        updated_at: granted === null ? null : NOW.toISOString(),
      }))
    );
  });
  await page.route('**/api/v1/users/me/profile-visibility**', (route) => json(route, ME_RECORD.profile_visibility));
  await page.route('**/api/v1/users/contact-info-enabled**', (route) =>
    json(route, { enabled: true, show_email: true, show_phone: true, show_mobile: true })
  );
  await page.route('**/api/v1/users/me/event-needs**', (route) =>
    json(route, { dietary_restrictions: 'Vegetarian', accessibility_needs: null })
  );
  await page.route('**/api/v1/users/me/data-export**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'content-disposition': 'attachment; filename="logbook-personal-data-export.json"' },
      body: JSON.stringify({ note: 'An invented export for the video.', profile: { name: 'Alex Tester' } }),
    })
  );
}

// ── Profile ──────────────────────────────────────────────────────────────────

const PEOPLE: [string, string, string, string][] = [
  ['Pat', 'Morgan', '001', 'fire_chief'],
  ['Dana', 'Smith', '014', 'captain'],
  ['Alex', 'Tester', '100', 'lieutenant'],
  ['Riya', 'Patel', '031', 'engineer'],
  ['Morgan', 'Kim', '037', 'firefighter'],
  ['Jordan', 'Lee', '040', 'firefighter'],
  ['Ada', 'Okafor', '058', 'firefighter'],
];

function hoursHistory() {
  const year = NOW.getUTCFullYear();
  const m = NOW.getUTCMonth() + 1;
  const month = (mo: number, shifts: number) => ({
    year,
    month: mo,
    shifts,
    hours: shifts * 12,
    calls: shifts > 0 ? shifts * 3 + (mo % 4) : 0,
    pending_shifts: 0,
    pending_hours: 0,
  });
  const months = Array.from({ length: 12 }, (_, i) =>
    month(i + 1, i + 1 < m ? 4 + ((i * 3) % 4) : i + 1 === m ? 2 : 0)
  );
  const totals = { shifts: 0, hours: 0, calls: 0, pending_shifts: 0, pending_hours: 0 };
  for (const x of months) {
    totals.shifts += x.shifts;
    totals.hours += x.hours;
    totals.calls += x.calls;
  }
  return {
    year,
    earliest_year: 2016,
    timezone: ZONE,
    months,
    totals,
    all_time: { ...totals, shifts: totals.shifts + 410, hours: totals.hours + 4920, calls: totals.calls + 1290 },
    current_month: months[m - 1],
    previous_month: m > 1 ? months[m - 2] : month(12, 5),
  };
}

const CREW = [
  {
    id: 'u-kim',
    name: 'Morgan Kim',
    rank: 'firefighter',
    station: 'Station 1',
    membership_number: '037',
    supervised_since: daysAgo(400),
  },
  {
    id: 'u-lee',
    name: 'Jordan Lee',
    rank: 'firefighter',
    station: 'Station 1',
    membership_number: '040',
    supervised_since: daysAgo(260),
  },
  {
    id: 'u-okafor',
    name: 'Ada Okafor',
    rank: 'firefighter',
    station: 'Station 1',
    membership_number: '058',
    supervised_since: daysAgo(45),
  },
];

async function mockProfile(page: Page) {
  await page.route('**/api/v1/users/directory**', (route) =>
    json(
      route,
      PEOPLE.map(([first, last, number, rank]) => ({
        id: number === '100' ? ME : `u-${last.toLowerCase()}`,
        first_name: first,
        last_name: last,
        preferred_name: null,
        display_name: `${first} ${last}`,
        full_name: `${first} ${last}`,
        membership_number: number,
        photo_url: null,
        status: 'active',
        rank,
        email: null,
        phone: null,
        mobile: null,
      }))
    )
  );
  await page.route('**/api/v1/users/membership-tiers/names**', (route) => json(route, { tiers: [] }));
  await page.route('**/api/v1/operational-ranks**', (route) =>
    json(
      route,
      [
        ['fire_chief', 'Fire Chief'],
        ['captain', 'Captain'],
        ['lieutenant', 'Lieutenant'],
        ['engineer', 'Engineer'],
        ['firefighter', 'Firefighter'],
      ].map(([rank_code, display_name], i) => ({
        id: `r-${i}`,
        rank_code,
        display_name,
        sort_order: i,
        is_active: true,
      }))
    )
  );
  await page.route('**/api/v1/users/*/service-history**', (route) =>
    json(route, {
      hire_date: '2016-04-11',
      periods: [],
      credited_days: 3900,
      credited_years: 10.7,
      prior_days: 0,
      effective_service_start: '2016-04-11',
      is_recorded: true,
      is_estimated: false,
    })
  );
  await page.route('**/api/v1/users/*/supervisor**', (route) =>
    json(route, { member_id: ME, current: null, history: [] })
  );
  await page.route('**/api/v1/users/*/leaves-of-absence**', (route) => json(route, []));
  // The profile asks for the member's event attendance requirements (#5474);
  // this department sets none.
  await page.route('**/api/v1/compliance/event-requirements/members/**', (route) => json(route, []));
  await page.route('**/api/v1/training/compliance-summary/**', (route) =>
    json(route, {
      compliance_status: 'green',
      compliance_label: 'Compliant',
      requirements_met: 6,
      requirements_total: 6,
      hours_this_year: 48,
      active_certifications: 4,
      certs_expiring_soon: 0,
      certs_expired: 0,
    })
  );
  await page.route('**/api/v1/training/records**', (route) => json(route, []));
  await page.route('**/api/v1/scheduling/settings**', (route) => json(route, {}));
  await page.route('**/api/v1/scheduling/members/*/hours-history**', (route) => json(route, hoursHistory()));
  await page.route('**/api/v1/scheduling/my-hours-history**', (route) => json(route, hoursHistory()));
  await page.route('**/api/v1/scheduling/members/*/shift-history**', (route) =>
    json(route, { year: NOW.getUTCFullYear(), department_shifts: [], external_shifts: [], external_total: 0 })
  );
  await page.route('**/api/v1/users/me/crew**', (route) => json(route, { members: CREW }));
  await page.route('**/api/v1/evaluations/crew**', (route) => json(route, []));
}

/** Scroll a target to the middle of the screen, failing fast when it is missing. */
async function centre(page: Page, target: Locator): Promise<void> {
  await target.waitFor({ timeout: 8000 });
  await centreOn(page, target);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 6-member-07-profile', async ({ page }) => {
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
      'events.view',
      'training.view',
      'scheduling.view',
      'documents.view',
      'meetings.view',
      'elections.view',
      'minutes.view',
    ],
  });
  await mockAccount(page);
  await mockProfile(page);
  await page.goto('/dashboard');
  await settle(page);

  const main = page.getByRole('main');
  const nav = page.getByRole('navigation', { name: 'Side navigation' });
  const seen = (target: Locator) => target.locator('visible=true').first();
  const navTo = async (name: string) => {
    const target = menuEntry(nav, { name, exact: true }).first();
    await centre(page, target);
    await tap(page, target);
    await settle(page);
  };
  const section = async (name: string) => {
    await tap(
      page,
      main.getByRole('navigation', { name: 'Account sections' }).getByRole('button', { name, exact: true })
    );
    await page.waitForTimeout(600);
  };
  // A tap goes to coordinates, so one made while the page is still settling
  // (a toast arriving, a section loading in) can land beside its target. Tap
  // again until the effect it is meant to have has happened.
  const tapUntil = async (target: Locator, done: () => Promise<boolean>) => {
    for (let attempt = 0; attempt < 3 && !(await done()); attempt += 1) {
      await centre(page, target);
      await page.waitForTimeout(400);
      await tap(page, target);
      await page.waitForTimeout(700);
    }
    if (!(await done())) throw new Error('tap had no effect');
  };
  const toTop = async () => {
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
    await page.waitForTimeout(600);
  };

  await recordShots(page, '6-member-07-profile', async (shot) => {
    await shot('intro', async () => {
      await page.waitForTimeout(400);
      await navTo('My Account');
      await page.waitForURL('**/account**');
      await settle(page);
    });
    await shot('sections', async () => {
      await centre(page, main.getByRole('navigation', { name: 'Account sections' }));
      await page.waitForTimeout(600);
    });
    await shot('needs', async () => {
      await section('Event Needs');
      await seen(main.getByText('Dietary restrictions')).waitFor();
    });
    await shot('appearance', async () => {
      await section('Appearance');
      await seen(main.getByRole('button', { name: /^Dark/ })).waitFor();
    });
    await shot('dark', async () => {
      await tap(page, seen(main.getByRole('button', { name: /^Dark/ })));
      await page.waitForTimeout(1200);
    });
    await shot('phonebar', async () => {
      await centre(page, seen(main.getByText('Phone navigation bar')));
      await page.waitForTimeout(1000);
      await toTop();
      await tap(page, seen(main.getByRole('button', { name: /^System/ })));
      await page.waitForTimeout(600);
    });
    await shot('visibility', async () => {
      await section('Privacy');
      await seen(main.getByText('Profile visibility')).waitFor();
      await settle(page);
    });
    await shot('choices', async () => {
      await centre(page, main.getByRole('heading', { name: 'Privacy Choices' }));
    });
    await shot('notanswered', async () => {
      await centre(page, seen(main.getByText('(not answered)')));
    });
    await shot('answer', async () => {
      const yes = main.getByRole('group', { name: /Photo use/ }).getByRole('radio', { name: 'Yes' });
      const no = main.getByRole('group', { name: /Public roster listing/ }).getByRole('radio', { name: 'No' });
      await tapUntil(yes, () => yes.isChecked());
      await page.waitForTimeout(500);
      await tapUntil(no, () => no.isChecked());
      await page.waitForTimeout(500);
    });
    await shot('texts', async () => {
      const sms = main.getByRole('checkbox', { name: /Text message notifications/ });
      await tapUntil(sms, () => sms.isChecked());
      await page.waitForTimeout(400);
    });
    await shot('download', async () => {
      const button = main.getByRole('button', { name: 'Download my data' });
      let downloaded = false;
      page.on('download', () => {
        downloaded = true;
      });
      await tapUntil(button, () => Promise.resolve(downloaded));
      await page.waitForTimeout(400);
    });
    await shot('why', async () => {
      await centre(page, main.getByRole('heading', { name: 'Your Data' }));
      await page.waitForTimeout(600);
    });
    await shot('profile', async () => {
      await toTop();
      await navTo('Members');
      await page.waitForURL('**/members**');
      const link = seen(main.getByRole('link', { name: 'Alex Tester', exact: true }));
      await link.waitFor();
      await tapUntil(link, () => Promise.resolve(page.url().includes(`/members/${ME}`)));
      await seen(main.getByRole('heading', { name: 'Alex Tester' })).waitFor();
      await settle(page);
    });
    await shot('membership', async () => {
      await centre(page, seen(main.getByRole('heading', { name: 'Membership' })));
    });
    await shot('decides', async () => {
      await centre(page, seen(main.getByText('Member since')));
    });
    await shot('history', async () => {
      await toTop();
      await tap(page, main.getByRole('tab', { name: 'Shifts and hours', exact: true }));
      await seen(main.getByText('Shift & Call History')).waitFor();
      await settle(page);
      await centre(page, seen(main.getByText('Shift & Call History')));
      await page.waitForTimeout(800);
    });
    await shot('crew', async () => {
      await toTop();
      await navTo('My Crew');
      await page.waitForURL('**/members/my-crew');
      await seen(main.getByText('Morgan Kim')).waitFor();
      await settle(page);
    });
    await shot('app', async () => {
      await navTo('My Account');
      await page.waitForURL('**/account**');
      await section('App');
      await seen(main.getByRole('heading', { name: 'App Version' })).waitFor();
    });
    await shot('version', async () => {
      await centre(page, seen(main.getByRole('button', { name: 'Check for updates' })));
      await page.waitForTimeout(600);
    });
    await shot('outro', async () => {
      await page.waitForTimeout(400);
    });
  });
});
