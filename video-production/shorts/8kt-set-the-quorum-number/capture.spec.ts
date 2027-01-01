import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
  choose,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8KT — "Setting How Many Members Make a Quorum", on a phone.
 *
 * A draft lists twelve members present, and its quorum reads "No result"
 * because the department (twenty current members) has set no number. Minutes
 * Settings › Quorum opens on "No quorum"; a percentage is chosen, 50.01 typed
 * and Save asserted to PATCH /organization/settings with exactly the figure and
 * the switches the panel owns. Back on the draft, "Change the number needed"
 * is saved on the department's figure (asserted to DELETE the meeting's own),
 * and the page reads Met (12 of 11 required). It is then given two thirds of
 * its own (asserted to PATCH percentage 66.67): Not Met (12 of 14 required).
 *
 * The mock counts the way QuorumService.calculate_quorum does: present
 * members against the figure's share of the membership, rounded up. The
 * browser's clock is fixed at 10 AM on the render day. Every name is invented.
 */

const ORG = 'org-1';
const NOW = zoned(zoneDay(0), 10, 0);
const MEETING_DAY = zoneDay(-2);
const MEETING_START = zoned(MEETING_DAY, 19, 0).toISOString();
const CREATED = zoned(MEETING_DAY, 21, 0).toISOString();
const MINUTES_ID = 'mn-december';
const TITLE = 'Minutes: Regular Business Meeting';
const MEMBERSHIP = 20;

const PRESENT = [
  'Avery Brooks',
  'Riley Park',
  'Jordan Ellis',
  'Sam Ortega',
  'Morgan Lee',
  'Casey Nguyen',
  'Drew Patel',
  'Jamie Collins',
  'Taylor Quinn',
  'Pat Delgado',
  'Robin Hale',
  'Alex Romero',
];
const entry = (name: string) => ({
  user_id: `u-${(name.split(' ')[0] ?? '').toLowerCase()}`,
  name,
  role: null,
  status: 'present',
  present: true,
  note: null,
});

interface Rule {
  type: 'percentage' | 'count';
  threshold: number;
}
const SWITCHES = {
  quorum_counts_late: true,
  quorum_counts_left_early: true,
  quorum_counts_retired: false,
  proxy_attendance: false,
};
const state = {
  rule: null as Rule | null,
  patches: [] as unknown[],
  meeting: [] as string[],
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
  attendees: PRESENT.map(entry),
  attendance_listing: null,
  attendance_listing_effective: 'all',
  quorum_met: null as boolean | null,
  quorum_count: null as number | null,
  quorum_required: null as number | null,
  quorum_basis: null as string | null,
  quorum_type: null as Rule['type'] | null,
  quorum_threshold: null as number | null,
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

/** QuorumService.calculate_quorum, for a percentage: the meeting's own figure, else the department's. */
function recount() {
  const share = minutes.quorum_threshold ?? state.rule?.threshold ?? 0;
  const required = Math.ceil((share * MEMBERSHIP) / 100);
  minutes.quorum_count = minutes.attendees.length;
  minutes.quorum_required = required;
  minutes.quorum_met = minutes.attendees.length >= required;
  minutes.quorum_basis = `${share}% of ${MEMBERSHIP} active members = ${required} required`;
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
    quorum_type: state.rule?.type ?? null,
    quorum_threshold: state.rule?.threshold ?? null,
    quorum_membership: MEMBERSHIP,
    ...SWITCHES,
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
      const body = req.postDataJSON() as { quorum_config: Rule };
      state.patches.push(body);
      state.rule = body.quorum_config;
      return json(route, body);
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
      if (path === `${one}/quorum-config`) {
        const query = new URL(req.url()).searchParams;
        const own = method === 'PATCH';
        state.meeting.push(own ? `PATCH ${query.get('quorum_type')} ${query.get('quorum_threshold')}` : method);
        minutes.quorum_type = own ? 'percentage' : null;
        minutes.quorum_threshold = own ? Number(query.get('quorum_threshold')) : null;
        recount();
        return json(route, minutes);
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

test('capture 8kt-set-the-quorum-number', async ({ page }) => {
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
  await quorum.waitFor();
  await settle(page);

  const rule = main.getByRole('combobox', { name: 'Quorum', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Quorum for this meeting' });
  const openDialog = async () => {
    await tap(page, quorum.getByRole('button', { name: 'Change the number needed' }));
    await dialog.waitFor();
    await settle(page);
  };
  const saveDialog = async () => {
    await tap(page, dialog.getByRole('button', { name: 'Save and count again' }));
    await dialog.waitFor({ state: 'hidden' });
    await centre(page, quorum);
  };

  await recordShots(page, '8kt-set-the-quorum-number', async (shot) => {
    await shot('hook', async () => {
      await expect(quorum).toContainText('Quorum:No result');
      await centre(page, quorum);
      await page.waitForTimeout(1500);
    });

    await shot('settings', async () => {
      await goInApp(page, '/minutes/settings');
      const section = main.getByRole('navigation', { name: 'Minutes settings sections' }).getByRole('button', {
        name: /^Quorum/,
      });
      await tap(page, section);
      await expect(section).toHaveAttribute('aria-current', 'page');
      await rule.waitFor();
      await settle(page);
    });

    await shot('choose', async () => {
      await expect(rule).toHaveValue('none');
      await centre(page, rule);
      await page.waitForTimeout(900);
      await choose(page, rule, 'percentage');
      await page.waitForTimeout(900);
    });

    await shot('majority', async () => {
      const figure = main.getByRole('textbox', { name: /^Percentage of current members/ });
      await tap(page, figure);
      await figure.pressSequentially('50.01', { delay: 130 });
      await expect(main.getByText('With 20 current members today, 11 must attend.')).toBeVisible();
      await page.waitForTimeout(2200);
      const save = main.getByRole('button', { name: 'Save', exact: true });
      await centre(page, save);
      await tap(page, save);
      await page.getByText('Quorum setting saved').first().waitFor();
      expect(state.patches).toEqual([
        { minutes: SWITCHES, quorum_config: { enabled: true, type: 'percentage', threshold: 50.01 } },
      ]);
      await page.waitForTimeout(600);
    });

    await shot('recount', async () => {
      await goInApp(page, `/minutes/${MINUTES_ID}`);
      await quorum.waitFor();
      await settle(page);
      await expect(quorum).toContainText('Quorum:No result');
      await centre(page, quorum);
      await openDialog();
      await expect(dialog.getByRole('radio', { name: 'The department’s: 50.01% of current members' })).toBeChecked();
      await page.waitForTimeout(700);
      await saveDialog();
      await expect(quorum).toContainText('Met (12 of 11 required)');
      expect(state.meeting).toEqual(['DELETE']);
      await page.waitForTimeout(1200);
    });

    await shot('meeting', async () => {
      await openDialog();
      await tap(page, dialog.getByText('A percentage of current members', { exact: true }));
      const figure = dialog.getByRole('textbox', { name: /^Percentage of current members/ });
      await tap(page, figure);
      await figure.pressSequentially('66.67', { delay: 130 });
      await expect(dialog.getByText('With 20 current members today, 14 must attend.')).toBeVisible();
      await page.waitForTimeout(1200);
      await saveDialog();
    });

    await shot('result', async () => {
      await expect(quorum).toContainText('Not Met (12 of 14 required)');
      await expect(quorum).toContainText('(this meeting only)');
      expect(state.meeting).toEqual(['DELETE', 'PATCH percentage 66.67']);
      await centre(page, quorum);
      await page.waitForTimeout(1800);
    });
  });

  expect([...state.unmocked]).toEqual([]);
});
