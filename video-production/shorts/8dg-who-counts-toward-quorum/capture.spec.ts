import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8DG — "Who Counts Toward Quorum", on a phone.
 *
 * A draft set of business-meeting minutes reads "Quorum: Met (9)": six
 * members present, one late, two who left early, one excused and a guest,
 * against a department rule of eight members. Minutes Settings › Quorum opens
 * on the server's defaults (late arrivals and early leavers count, proxies
 * off); "Members who left early count" is cleared and Save is asserted to
 * PATCH /organization/settings with exactly the four switches (late true, left
 * early false, retired false, proxies false) and the unchanged number of
 * members (eight) — everything the panel owns. Back on the
 * draft, the stored result still reads Met (9) until the roll is saved again:
 * Edit attendance → Save attendance is asserted to PUT the same eleven lines
 * and then to GET /minutes-records/{id}/quorum, and the page reads
 * "Not Met (7)".
 *
 * The quorum mock counts the way QuorumService.calculate_quorum does, through
 * the same statuses (quorum_statuses in backend/app/utils/minutes_attendance.py):
 * present always, late and left early unless switched off, never excused,
 * absent or a guest. The browser's clock is fixed at 10 AM on the render day.
 * Every name is invented.
 */

const ORG = 'org-1';
const NOW = zoned(zoneDay(0), 10, 0);
const MEETING_DAY = zoneDay(-2);
const MEETING_START = zoned(MEETING_DAY, 19, 0).toISOString();
const CREATED = zoned(MEETING_DAY, 21, 0).toISOString();
const MINUTES_ID = 'mn-december';
const TITLE = 'Minutes: Regular Business Meeting';
const REQUIRED = 8;

type Status = 'present' | 'late' | 'left_early' | 'excused' | 'guest';
const ROLL: [string | null, string, Status][] = [
  ['u-avery', 'Avery Brooks', 'present'],
  ['u-riley', 'Riley Park', 'present'],
  ['u-jordan', 'Jordan Ellis', 'present'],
  ['u-sam', 'Sam Ortega', 'present'],
  ['u-morgan', 'Morgan Lee', 'present'],
  ['u-casey', 'Casey Nguyen', 'present'],
  ['u-drew', 'Drew Patel', 'late'],
  ['u-jamie', 'Jamie Collins', 'left_early'],
  ['u-taylor', 'Taylor Quinn', 'left_early'],
  ['u-pat', 'Pat Delgado', 'excused'],
  [null, 'Dana Whitfield', 'guest'],
];
const IN_THE_ROOM = ['present', 'late', 'left_early'];
const entry = ([user_id, name, status]: (typeof ROLL)[number]) => ({
  user_id,
  name,
  role: null,
  status,
  present: IN_THE_ROOM.includes(status),
  note: null,
});

const state = {
  counting: {
    quorum_counts_late: true,
    quorum_counts_left_early: true,
    quorum_counts_retired: false,
    proxy_attendance: false,
  },
  patches: [] as unknown[],
  puts: [] as unknown[],
  quorumChecks: 0,
  unmocked: new Set<string>(),
};

const SECTIONS = (
  [
    ['call_to_order', 'Call to Order', true],
    ['roll_call', 'Roll Call / Attendance', true],
    ['old_business', 'Old Business', false],
    ['new_business', 'New Business', false],
    ['adjournment', 'Adjournment', true],
  ] as const
).map(([key, title, required], order) => ({
  order,
  key,
  title,
  content: '',
  format: 'text',
  required,
  needs_motion: false,
  motion_text: '',
}));

const minutes = {
  id: MINUTES_ID,
  organization_id: ORG,
  title: TITLE,
  meeting_id: 'mtg-december',
  meeting_type: 'business',
  meeting_date: MEETING_START,
  location: 'Station 1 Meeting Room',
  called_by: 'President Avery Brooks',
  called_to_order_at: MEETING_START,
  adjourned_at: zoned(MEETING_DAY, 20, 40).toISOString(),
  attendees: ROLL.map(entry),
  attendance_listing: null,
  attendance_listing_effective: 'all',
  quorum_met: true as boolean | null,
  quorum_count: 9 as number | null,
  event_id: null,
  template_id: null,
  sections: SECTIONS,
  published_document_id: null,
  status: 'draft',
  submitted_by: null,
  created_by: TEST_USER.id,
  created_at: CREATED,
  updated_at: CREATED,
  edit_version: 4,
  motions: [] as unknown[],
  action_items: [] as unknown[],
};

/** QuorumService.calculate_quorum's head-count, for a count rule of REQUIRED members. */
function recount() {
  const counted = new Set(['present']);
  if (state.counting.quorum_counts_late) counted.add('late');
  if (state.counting.quorum_counts_left_early) counted.add('left_early');
  if (state.counting.proxy_attendance) counted.add('proxy');
  const present = minutes.attendees.filter((a) => counted.has(a.status)).length;
  minutes.quorum_count = present;
  minutes.quorum_met = present >= REQUIRED;
  const notes = state.counting.quorum_counts_left_early ? '' : ' (members who left early not counted)';
  return {
    quorum_met: minutes.quorum_met,
    present_count: present,
    required_count: REQUIRED,
    description: `${REQUIRED} members required${notes}`,
  };
}

function settings() {
  return {
    action_item_reminders: true,
    reminder_days_before_due: 3,
    overdue_repeat_days: 7,
    open_items_digest: true,
    signature_slots: [],
    public_posting: false,
    executive_library_publishing: false,
    executive_public_posting: false,
    executive_effective_library: false,
    executive_effective_public: false,
    attendance_listing: 'all',
    auto_file_election_results: true,
    quorum_type: 'count',
    quorum_threshold: REQUIRED,
    quorum_membership: 14,
    ...state.counting,
  };
}

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['minutes'], module_settings: {} })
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
  await page.route(
    (url) => url.pathname === '/api/v1/organization/settings',
    (route) => {
      const req = route.request();
      if (req.method() !== 'PATCH') return route.fallback();
      const body = req.postDataJSON() as { minutes?: Partial<typeof state.counting> };
      state.patches.push(body);
      Object.assign(state.counting, body.minutes ?? {});
      return json(route, { minutes: { ...state.counting } });
    }
  );
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/minutes-records'),
    (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname.replace('/api/v1/minutes-records', '');
      const method = req.method();
      const one = `/${MINUTES_ID}`;

      if (path === '/settings') return json(route, settings());
      if (path === one && method === 'GET') return json(route, minutes);
      if (path === one && method === 'PUT') {
        const body = req.postDataJSON() as { attendees?: { status: Status }[] };
        state.puts.push(body);
        if (Array.isArray(body.attendees)) {
          minutes.attendees = body.attendees.map((a) => ({
            ...(a as (typeof minutes.attendees)[number]),
            present: IN_THE_ROOM.includes(a.status),
          }));
        }
        minutes.edit_version += 1;
        return json(route, minutes);
      }
      if (path === `${one}/quorum` && method === 'GET') {
        state.quorumChecks += 1;
        return json(route, recount());
      }
      if (path === `${one}/open-action-items`) return json(route, []);
      if (path === '/action-item-assignees') return json(route, []);
      for (const sub of [
        'suggestions',
        'closed-sessions',
        'election-results',
        'attachments',
        'importable-elections',
        'revisions',
      ]) {
        if (path === `${one}/${sub}`) return json(route, []);
      }
      return route.fallback();
    }
  );
}

/** An in-app navigation, as a link makes; page.goto would reload the app and flash its loading screen. */
async function goInApp(page: Page, path: string) {
  await page.evaluate((to) => {
    window.history.pushState({}, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
  await settle(page);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8dg-who-counts-toward-quorum', async ({ page }) => {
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
  // The fixtures' catch-all answers `{}`; a GET answered that way is one this
  // capture forgot to mock.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await page.clock.setFixedTime(NOW);
  // A secretary who is also a settings administrator.
  await signIn(page, {
    permissions: [
      ...TEST_USER.permissions,
      'meetings.view',
      'meetings.manage',
      'minutes.view',
      'minutes.manage',
      'settings.manage',
    ],
  });
  await mock(page);
  await page.goto(`/minutes/${MINUTES_ID}`);

  const main = page.getByRole('main');
  const quorum = main.getByText('Quorum:', { exact: true }).locator('xpath=..');
  const attendance = main.getByRole('heading', { name: /^Attendance/ });
  const tally = main.getByText('6 present · 1 late · 2 left early · 1 excused · 1 guest', { exact: true });
  await attendance.waitFor();
  await settle(page);

  const panel = main.locator('form').filter({ has: page.getByText('Members who left early count', { exact: true }) });
  const late = panel.getByRole('checkbox', { name: /^Members who arrived late count/ });
  const leftEarly = panel.getByRole('checkbox', { name: /^Members who left early count/ });
  const proxies = panel.getByRole('checkbox', { name: /^Use proxies/ });

  await recordShots(page, '8dg-who-counts-toward-quorum', async (shot) => {
    await shot('hook', async () => {
      await expect(quorum).toContainText('Quorum:Met (9)');
      await centre(page, quorum);
      await page.waitForTimeout(1500);
    });

    await shot('roll', async () => {
      await centre(page, attendance);
      await expect(tally).toBeVisible();
      await page.waitForTimeout(1200);
      await centre(page, main.getByText('Jamie Collins', { exact: false }).first());
      await page.waitForTimeout(1200);
    });

    await shot('settings', async () => {
      await goInApp(page, '/minutes/settings');
      const section = main.getByRole('navigation', { name: 'Minutes settings sections' }).getByRole('button', {
        name: /^Quorum/,
      });
      await tap(page, section);
      await expect(section).toHaveAttribute('aria-current', 'page');
      await late.waitFor();
      await settle(page);
    });

    await shot('options', async () => {
      await expect(late).toBeChecked();
      await expect(leftEarly).toBeChecked();
      await expect(proxies).not.toBeChecked();
      await centre(page, late);
      await page.waitForTimeout(1500);
      await centre(page, proxies);
      await page.waitForTimeout(1200);
    });

    await shot('change', async () => {
      await centre(page, leftEarly);
      await tap(page, leftEarly);
      await expect(leftEarly).not.toBeChecked();
      const save = panel.getByRole('button', { name: 'Save', exact: true });
      await centre(page, save);
      await tap(page, save);
      await page.getByText('Quorum setting saved').first().waitFor();
      expect(state.patches).toEqual([
        {
          minutes: {
            quorum_counts_late: true,
            quorum_counts_left_early: false,
            quorum_counts_retired: false,
            proxy_attendance: false,
          },
          quorum_config: { enabled: true, type: 'count', threshold: REQUIRED },
        },
      ]);
      await expect(save).toBeDisabled();
      await page.waitForTimeout(600);
    });

    await shot('recount', async () => {
      await goInApp(page, `/minutes/${MINUTES_ID}`);
      await attendance.waitFor();
      await settle(page);
      // The stored result stands until the roll is saved again.
      await expect(quorum).toContainText('Quorum:Met (9)');
      await centre(page, attendance);
      await page.waitForTimeout(900);
      await tap(page, main.getByRole('button', { name: 'Edit attendance' }));
      const save = main.getByRole('button', { name: 'Save attendance' });
      await centre(page, save);
      await page.waitForTimeout(700);
      await tap(page, save);
      await page.getByText('Attendance saved').first().waitFor();
      expect(state.puts).toEqual([
        {
          attendees: ROLL.map(([user_id, name, status]) => ({ user_id, name, role: null, status, note: null })),
        },
      ]);
      expect(state.quorumChecks).toBe(1);
    });

    await shot('result', async () => {
      await expect(quorum).toContainText('Quorum:Not Met (7)');
      await centre(page, quorum);
      await page.waitForTimeout(1800);
    });
  });

  expect([...state.unmocked]).toEqual([]);
});
