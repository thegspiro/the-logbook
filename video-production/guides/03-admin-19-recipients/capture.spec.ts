import { expect, test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import { SECRETARY_PERMISSIONS, byType, mock } from '../07-secretary-08-email-templates/templates';

/**
 * IT Manager Guide, Chapter 7 — "Who Is Getting What: The Recipients Tab", on
 * a landscape tablet.
 *
 * Email Templates → Recipients, Email, the last 30 days. By position opens
 * the Fire Chief's row and lists what the holder received; By message opens
 * Training Approval Request, its members and its "Change it in:" links, and
 * an evaluation message is counted without naming anyone.
 *
 * The report is built here from one list of deliveries, the way
 * `recipient_report_service.build_report` builds it: a message row per
 * template type, a position credited with what its holder received, rows
 * ranked by count, and a message whose key holds "evaluation", "screening",
 * "medical" or "leave" counted in `hidden_count` and attributed to nobody.
 * The request is asserted (channel email, 30 days). The email-templates mock
 * from the Secretary's guide answers the rest of the page. message_history's
 * schema has no alias generator, so the body is snake_case. Every name is
 * invented. The browser clock is fixed at 10 AM.
 */

const SCREEN = { width: 1180, height: 820 };
const NOW = zoned(zoneDay(0), 10, 0);
const DAYS = 30;
const daysAgo = (n: number, hour = 9) => zoned(zoneDay(-n), hour, 0).toISOString();

/** Who holds what today, by member. */
const MEMBERS: Record<string, { name: string; positions: string[] }> = {
  'u-morgan': { name: 'Pat Morgan', positions: ['Fire Chief'] },
  'u-smith': { name: 'Dana Smith', positions: ['Captain'] },
  'u-patel': { name: 'Chris Patel', positions: ['Lieutenant', 'Treasurer'] },
  'u-shah': { name: 'Riya Shah', positions: ['Lieutenant', 'Training Officer'] },
  'e2e-user-id': { name: 'Alex Tester', positions: ['Firefighter', 'Secretary'] },
  'u-lee': { name: 'Morgan Lee', positions: ['Firefighter'] },
  'u-brooks': { name: 'Taylor Brooks', positions: ['Firefighter'] },
};
const POSITION_IDS: Record<string, string> = {
  'Fire Chief': 'pos-chief',
  Captain: 'pos-captain',
  Lieutenant: 'pos-lieutenant',
  Treasurer: 'pos-treasurer',
  'Training Officer': 'pos-training',
  Firefighter: 'pos-firefighter',
  Secretary: 'pos-secretary',
};

/** [template type, member, how many, days since the last one]. */
const DELIVERIES: [string, string, number, number][] = [
  ['event_reminder', 'u-morgan', 14, 1],
  ['event_reminder', 'u-smith', 12, 1],
  ['event_reminder', 'u-patel', 11, 1],
  ['event_reminder', 'u-shah', 13, 1],
  ['event_reminder', 'e2e-user-id', 12, 1],
  ['event_reminder', 'u-lee', 9, 2],
  ['event_reminder', 'u-brooks', 10, 1],
  ['training_approval', 'u-morgan', 11, 0],
  ['training_approval', 'u-shah', 17, 0],
  ['post_event_validation', 'u-morgan', 8, 2],
  ['post_event_validation', 'u-shah', 5, 3],
  ['shift_assignment', 'u-smith', 6, 4],
  ['shift_assignment', 'u-lee', 7, 4],
  ['shift_assignment', 'u-brooks', 7, 4],
  ['shift_decline', 'u-morgan', 4, 6],
  ['shift_decline', 'u-smith', 4, 6],
  ['cert_expiration', 'u-morgan', 3, 8],
  ['cert_expiration', 'u-lee', 1, 8],
  ['minutes_circulated', 'u-morgan', 2, 12],
  ['minutes_circulated', 'u-smith', 2, 12],
  ['minutes_circulated', 'u-patel', 2, 12],
  ['minutes_circulated', 'e2e-user-id', 2, 12],
  ['evaluation_step_waiting', 'u-morgan', 3, 5],
  ['evaluation_step_waiting', 'u-smith', 2, 5],
];

const SENSITIVE = ['evaluation', 'screening', 'medical', 'leave'];
const isSensitive = (key: string) => key.split('_').some((w) => SENSITIVE.includes(w));
const labelOf = (key: string) => byType(key).name;

const byCountThenName = <T>(rows: T[], count: (r: T) => number, name: (r: T) => string) =>
  rows.sort((a, b) => count(b) - count(a) || name(a).localeCompare(name(b)));

function report() {
  const keys = [...new Set(DELIVERIES.map(([key]) => key))];
  const latest = (rows: [string, string, number, number][]) => daysAgo(Math.min(...rows.map((r) => r[3])));
  const messages = keys.map((key) => {
    const rows = DELIVERIES.filter(([k]) => k === key);
    const total = rows.reduce((n, r) => n + r[2], 0);
    const sensitive = isSensitive(key);
    const positions = new Map<string, number>();
    for (const [, user, count] of rows) {
      for (const p of MEMBERS[user]?.positions ?? []) positions.set(p, (positions.get(p) ?? 0) + count);
    }
    return {
      key,
      label: labelOf(key),
      sensitive,
      total,
      member_count: rows.length,
      non_member_count: 0,
      last_sent_at: latest(rows),
      recipients: sensitive
        ? []
        : byCountThenName(
            rows.map(([, user, count, ago]) => ({
              user_id: user,
              name: MEMBERS[user]?.name ?? user,
              positions: MEMBERS[user]?.positions ?? [],
              count,
              last_sent_at: daysAgo(ago),
            })),
            (r) => r.count,
            (r) => r.name
          ),
      positions: sensitive
        ? []
        : byCountThenName(
            [...positions].map(([name, count]) => ({ position_id: POSITION_IDS[name] ?? null, name, count })),
            (r) => r.count,
            (r) => r.name
          ),
      subjects: [],
    };
  });
  const open = DELIVERIES.filter(([key]) => !isSensitive(key));
  const positions = Object.keys(POSITION_IDS).map((name) => {
    const rows = open.filter(([, user]) => MEMBERS[user]?.positions.includes(name));
    const holders = Object.entries(MEMBERS)
      .filter(([, m]) => m.positions.includes(name))
      .map(([user_id, m]) => ({ user_id, name: m.name }));
    const perKey = [...new Set(rows.map(([key]) => key))].map((key) => {
      const mine = rows.filter(([k]) => k === key);
      return { key, label: labelOf(key), count: mine.reduce((n, r) => n + r[2], 0), last_sent_at: latest(mine) };
    });
    const perMember = holders.map((h) => ({
      user_id: h.user_id,
      name: h.name,
      count: rows.filter(([, u]) => u === h.user_id).reduce((n, r) => n + r[2], 0),
      current: true,
    }));
    return {
      position_id: POSITION_IDS[name] ?? null,
      name,
      holders: holders.sort((a, b) => a.name.localeCompare(b.name)),
      total: rows.reduce((n, r) => n + r[2], 0),
      messages: byCountThenName(
        perKey,
        (r) => r.count,
        (r) => r.label
      ),
      members: byCountThenName(
        perMember,
        (r) => r.count,
        (r) => r.name
      ),
    };
  });
  return {
    channel: 'email',
    days: DAYS,
    max_days: 365,
    since: daysAgo(DAYS, 0),
    until: NOW.toISOString(),
    total: DELIVERIES.reduce((n, r) => n + r[2], 0),
    member_count: Object.keys(MEMBERS).length,
    non_member_count: 0,
    hidden_count: DELIVERIES.filter(([key]) => isSensitive(key)).reduce((n, r) => n + r[2], 0),
    messages: byCountThenName(
      messages,
      (r) => r.total,
      (r) => r.label
    ),
    positions: byCountThenName(
      positions,
      (r) => r.total,
      (r) => r.name
    ),
  };
}

const requests: URLSearchParams[] = [];

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 03-admin-19-recipients', async ({ page }) => {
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
  await page.clock.setFixedTime(NOW);
  await signIn(page, { permissions: [...SECRETARY_PERMISSIONS, 'settings.manage'] });
  await mock(page);
  await page.route('**/api/v1/message-history/recipients**', (route) => {
    requests.push(new URL(route.request().url()).searchParams);
    return json(route, report());
  });
  await page.goto('/communications/email-templates');

  const main = page.getByRole('main');
  const sections = page.getByRole('navigation', { name: 'Email settings sections' });
  await sections.getByRole('button', { name: /^Recipients/ }).waitFor();
  await settle(page);

  const views = main.getByRole('group', { name: 'Group recipients' });
  const row = (name: string) => main.getByRole('button', { name: new RegExp(`^${name}`) });

  await recordShots(page, '03-admin-19-recipients', async (shot) => {
    // ── The Recipients tab ──

    await shot('open', async () => {
      await tap(page, sections.getByRole('button', { name: /^Recipients/ }));
      await expect(main.getByText(/reached 7 members between/)).toBeVisible();
      await settle(page);
    });

    await shot('reads', async () => {
      await expect(
        main.getByRole('group', { name: 'Kind of message' }).getByRole('button', { name: 'Email' })
      ).toHaveAttribute('aria-pressed', 'true');
      await centre(page, main.locator('#recipients-period'));
      await expect(main.locator('#recipients-period')).toHaveValue(String(DAYS));
      await page.waitForTimeout(2000);
    });

    // ── By position ──

    await shot('position', async () => {
      await tap(page, views.getByRole('button', { name: 'By position' }));
      await expect(views.getByRole('button', { name: 'By position' })).toHaveAttribute('aria-pressed', 'true');
      await expect(row('Fire Chief')).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('chief', async () => {
      const chief = row('Fire Chief');
      await tap(page, chief);
      const received = main.getByRole('list', { name: 'Messages received as Fire Chief' });
      await expect(received).toContainText('Event Reminder');
      await expect(received).toContainText('Training Approval Request');
      await centre(page, received);
      await page.waitForTimeout(2500);
    });

    // ── By message ──

    await shot('message', async () => {
      await centre(page, views);
      await tap(page, views.getByRole('button', { name: 'By message' }));
      await expect(row('Event Reminder')).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('members', async () => {
      await tap(page, row('Training Approval Request'));
      const members = main.getByRole('list', { name: 'Members who received Training Approval Request' });
      await expect(members).toContainText('Riya Shah');
      await expect(members).toContainText('Pat Morgan');
      await centre(page, members);
      await page.waitForTimeout(2000);
    });

    await shot('change', async () => {
      const links = main.getByText(/^Change it in:/);
      await expect(links.getByRole('link', { name: 'Template and copies (CC)' })).toBeVisible();
      await centre(page, links);
      await page.waitForTimeout(2500);
    });

    await shot('sensitive', async () => {
      const note = main.getByText(
        'Recipients are not shown for evaluation, medical screening, leave, waiver and staffing clearance messages.'
      );
      await centre(page, note);
      await page.waitForTimeout(2500);
    });

    await shot('outro', async () => {
      await page.waitForTimeout(1000);
    });
  });

  expect(requests[0]?.get('channel')).toBe('email');
  expect(requests[0]?.get('days')).toBe(String(DAYS));
});
