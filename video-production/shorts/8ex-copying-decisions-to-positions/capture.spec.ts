import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
  ZONE,
  centre,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8EX — "Copy Waiver Decisions to Your Captains", on a phone.
 *
 * Signed in as a training officer (training.manage), Training Administration
 * › Settings & Data › Session Waivers (SessionWaiverSettingsPanel) reads the
 * policy and its positions. Under "Copy decisions to" the officer ticks
 * Captain; "Who decides" keeps Training Officer and is left alone. Save is
 * asserted to PUT /training/waivers/requests/policy once, with the whole
 * stored policy and only cc_position_ids changed (the endpoint replaces the
 * policy whole), and nothing else is written.
 *
 * Signed in as a captain, the inbox holds the copy that
 * `AttendanceWaiverService._copy_decision` in
 * backend/app/services/attendance_waiver_service.py writes for an approval:
 * category `attendance_waiver_cc`, subject "Waiver request approved — <name>,
 * <title>", the sentence `<name>'s request to be excused from "<title>" on
 * <Month D, YYYY> was approved.`, and an action_url of the session's event
 * page (so the card offers View Event). It carries no reason, category or
 * note. The copy is in-app only: an email copy comes from the Training Waiver
 * Decided template's own CC positions (`AttendanceWaiverEmails._copies`).
 *
 * Every GET the signIn fixtures' catch-all answers with `{}` is recorded and
 * fails the capture. Every name is invented.
 */

const OFFICER = {
  ...TEST_USER,
  id: 'u-training-officer',
  username: 'dwhitfield',
  email: 'dwhitfield@example.com',
  first_name: 'Dana',
  last_name: 'Whitfield',
  permissions: ['training.view', 'training.manage'],
};
const CAPTAIN = {
  ...TEST_USER,
  id: 'u-captain-brennan',
  username: 'tbrennan',
  email: 'tbrennan@example.com',
  first_name: 'Taylor',
  last_name: 'Brennan',
  permissions: ['events.view', 'training.view'],
};

const TODAY = zoneDay(0);
const NOW = zoned(TODAY, 10, 20);
const iso = (d: Date) => d.toISOString();
const BASE = '/api/v1/training/waivers/requests';

const SESSION_DAY = zoneDay(5);
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
/** `_day_label`: calendar.month_name, the day, the year. */
const DAY_LABEL = `${MONTHS[SESSION_DAY.getUTCMonth()] ?? ''} ${SESSION_DAY.getUTCDate()}, ${SESSION_DAY.getUTCFullYear()}`;
const MEMBER = 'Jordan Okafor';
const TITLE = 'Hose Advancement Drill';
const SUBJECT = `Waiver request approved — ${MEMBER}, ${TITLE}`;
const SENTENCE = `${MEMBER}'s request to be excused from "${TITLE}" on ${DAY_LABEL} was approved.`;

const POSITIONS = [
  { id: 'pos-training-officer', name: 'Training Officer' },
  { id: 'pos-captain', name: 'Captain' },
  { id: 'pos-lieutenant', name: 'Lieutenant' },
];

const POLICY = {
  enabled: true,
  deadline: 'before_start',
  cap: null,
  cap_period: 'calendar_year',
  categories: ['Work', 'Illness or injury', 'Family'],
  category_required: true,
  reason_text: 'required',
  attachment: 'off',
  attachment_retention_days: 365,
  approver_position_ids: ['pos-training-officer'],
  cc_position_ids: [] as string[],
  chief_alternate_user_id: null,
};

const state = {
  user: OFFICER as typeof OFFICER | typeof CAPTAIN,
  policy: { ...POLICY },
  saves: [] as unknown[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

function notices() {
  if (state.user.id !== CAPTAIN.id) return [];
  const sent = iso(new Date(NOW.getTime() - 12 * 60_000));
  return [
    {
      id: 'note-waiver-cc',
      recipient_id: CAPTAIN.id,
      recipient_name: 'Taylor Brennan',
      channel: 'in_app',
      category: 'attendance_waiver_cc',
      subject: SUBJECT,
      message: SENTENCE,
      action_url: '/events/evt-hose-drill',
      metadata: { attendance_waiver_request_id: 'req-okafor', event_id: 'evt-hose-drill' },
      read: false,
      pinned: false,
      delivered: true,
      sent_at: sent,
      created_at: sent,
    },
  ];
}

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/auth/me', (route) => json(route, state.user));
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'training', 'notifications'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/training/categories**', (route) => json(route, []));
  await page.route('**/api/v1/training/requirements**', (route) => json(route, []));
  await page.route('**/api/v1/training/programs/programs**', (route) => json(route, []));
  await page.route('**/api/v1/admin-hub/training/summary**', (route) =>
    json(route, {
      moduleKey: 'training',
      generatedAt: iso(NOW),
      timezone: ZONE,
      metrics: [
        { key: 'compliance_rate', label: 'Compliance', value: '92%', context: '23 of 25 members current', fixed: true },
      ],
      attention: [],
    })
  );
  await page.route('**/api/v1/notifications/my?**', (route) => {
    const logs = notices();
    return json(route, { logs, total: logs.length, skip: 0, limit: 10 });
  });
  // The page's send-log tab, loaded on mount whatever tab is open.
  await page.route('**/api/v1/notifications/logs?**', (route) => {
    const logs = notices();
    return json(route, { logs, total: logs.length, skip: 0, limit: 50, next_cursor: null });
  });
  await page.route('**/api/v1/notifications/my/unread-count**', (route) =>
    json(route, { unread_count: notices().length })
  );
  await page.route('**/api/v1/notifications/my/unread-by-category**', (route) =>
    json(route, { categories: notices().length ? { attendance_waiver_cc: 1 } : {} })
  );
  await page.route(
    (url) => url.pathname === BASE || url.pathname.startsWith(`${BASE}/`),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const sub = url.pathname.slice(BASE.length).replace(/^\//, '');
      const method = req.method();
      if (method === 'GET' && sub === 'attention') return json(route, { decides: false, pending: 0 });
      if (method === 'GET' && sub === '') {
        return json(route, { items: [], total: 0, skip: 0, limit: Number(url.searchParams.get('limit') ?? 50) });
      }
      if (sub === 'policy' && method === 'GET') return json(route, state.policy);
      if (sub === 'policy' && method === 'PUT') {
        const body = req.postDataJSON() as typeof POLICY;
        state.saves.push(body);
        state.policy = { ...body };
        return json(route, state.policy);
      }
      if (sub === 'policy/positions' && method === 'GET') return json(route, { positions: POSITIONS });
      if (sub === 'policy/alternate' && method === 'GET') {
        return json(route, { members: [{ id: OFFICER.id, name: 'Dana Whitfield' }], alternate: null });
      }
      if (method === 'GET') state.unmocked.add(`GET ${url.pathname}`);
      return json(route, { detail: 'Not found' }, 404);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ex-copying-decisions-to-positions', async ({ page }) => {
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
  page.on('request', (r) => {
    if (r.url().includes('/api/v1/') && r.method() !== 'GET') {
      state.writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
    }
  });
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await page.clock.setFixedTime(NOW);
  await prepare(page);
  await signIn(page, { permissions: OFFICER.permissions });
  await mock(page);
  await page.goto('/training/admin?page=settings&tab=session-waivers');

  const main = page.getByRole('main');
  const ccHeading = main.getByRole('heading', { name: 'Copy decisions to', exact: true });
  const decidesHeading = main.getByRole('heading', { name: 'Who decides', exact: true });
  const ccBoxes = main.getByRole('group', { name: 'Positions copied on waiver decisions' });
  const decideBoxes = main.getByRole('group', { name: 'Positions that decide waiver requests' });
  const ccCaptain = ccBoxes.getByRole('checkbox', { name: 'Captain' });
  const ccNote = main.getByText(/^Everyone holding a chosen position is told when a request is approved/);
  await ccHeading.waitFor();
  await settle(page);

  await recordShots(page, '8ex-copying-decisions-to-positions', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByRole('heading', { name: 'Session waiver requests' })).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('settings', async () => {
      await expect(main.getByRole('tab', { name: /^Settings & Data/ })).toHaveAttribute('aria-selected', 'true');
      await expect(main.getByRole('tab', { name: 'Session Waivers', exact: true })).toHaveAttribute(
        'aria-selected',
        'true'
      );
      await page.waitForTimeout(1800);
    });

    await shot('tick', async () => {
      await centre(page, ccHeading);
      await page.waitForTimeout(700);
      await expect(ccBoxes.getByRole('checkbox')).toHaveCount(POSITIONS.length);
      await expect(ccCaptain).not.toBeChecked();
      await tap(page, ccCaptain);
      await expect(ccCaptain).toBeChecked();
      await page.waitForTimeout(900);
    });

    await shot('separate', async () => {
      await centre(page, decidesHeading);
      await expect(decideBoxes.getByRole('checkbox', { name: 'Training Officer' })).toBeChecked();
      await expect(decideBoxes.getByRole('checkbox', { name: 'Captain' })).not.toBeChecked();
      await page.waitForTimeout(1500);
      await centre(page, ccHeading);
      await page.waitForTimeout(900);
    });

    await shot(
      'save',
      async () => {
        const save = main.getByRole('button', { name: 'Save', exact: true });
        await tap(page, save);
        await expect.poll(() => state.saves.length).toBe(1);
        expect(state.saves).toEqual([{ ...POLICY, cc_position_ids: ['pos-captain'] }]);
        await expect(page.getByText('Waiver request settings saved')).toBeVisible();
        await expect(main.getByText('No unsaved changes')).toBeVisible();
        await page.waitForTimeout(800);
      },
      async () => {
        state.user = CAPTAIN;
        await page.goto('/notifications?tab=inbox');
        await main.getByRole('button', { name: new RegExp(`^${SUBJECT}`) }).waitFor();
        await settle(page);
      }
    );

    const card = main.getByRole('button', { name: new RegExp(`^${SUBJECT}`) });
    const body = main.getByText(SENTENCE, { exact: true });

    await shot('notice', async () => {
      await page.waitForTimeout(900);
      for (let attempt = 0; attempt < 3 && (await card.getAttribute('aria-expanded')) !== 'true'; attempt += 1) {
        await tap(page, card);
        await page.waitForTimeout(700);
      }
      await expect(card).toHaveAttribute('aria-expanded', 'true');
      await expect(body).toBeVisible();
      await page.waitForTimeout(1200);
    });

    await shot(
      'leaves',
      async () => {
        await centre(page, body);
        await expect(main.getByRole('button', { name: 'View Event' })).toBeVisible();
        // notificationCategoryDisplay aliases attendance_waiver_cc to Event.
        await expect(main.getByText('Attendance Waiver Cc')).toHaveCount(0);
        await expect(main.getByRole('region').getByText('Event', { exact: true })).toBeVisible();
        for (const absent of POLICY.categories) await expect(main.getByText(absent)).toHaveCount(0);
        await page.waitForTimeout(1500);
      },
      async () => {
        state.user = OFFICER;
        await page.goto('/training/admin?page=settings&tab=session-waivers');
        await ccHeading.waitFor();
        await settle(page);
      }
    );

    await shot('email', async () => {
      await expect(ccCaptain).toBeChecked();
      await centre(page, ccNote);
      await expect(ccNote).toContainText('The copy is an in-app notice');
      await expect(ccNote).toContainText('Training Waiver Decided email template');
      await page.waitForTimeout(1800);
    });
  });

  expect(state.writes).toEqual(['PUT /api/v1/training/waivers/requests/policy']);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
