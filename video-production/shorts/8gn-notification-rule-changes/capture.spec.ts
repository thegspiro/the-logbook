import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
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
 * Short 8GN — "Changing or Deleting a Notification Rule", on a phone
 * (handbook 07, "Changing or deleting a rule").
 *
 * Notifications → Notification Rules lists four rules: two Event Reminder
 * rules, both on; Gear request notices, the only Equipment Request Update
 * rule, switched off; and a Training Expiry rule. The officer edits the drill
 * reminder's description and saves, asserted to PATCH that rule with exactly
 * the name, the unchanged trigger and the new description (no category, as
 * the trigger did not move). Then the gear rule is opened and its trigger set
 * to Suggestion Submitted, which brings up the dialog's warning, and the edit
 * is cancelled. Its bin opens "Delete this rule?" with the warning that the
 * rule is what keeps those notices off, and Keep it leaves it. Last, the
 * business-meeting reminder is deleted, where the dialog says nothing changes,
 * asserted to DELETE that rule and no other.
 *
 * The warnings' wording is the page's own (effectOfRemoving and editEffect in
 * NotificationsPage.tsx), which mirrors NotificationRuleResolver: no rule
 * means the default, which sends; otherwise any enabled rule keeps it on.
 *
 * Every name is invented. Every GET the signIn fixtures' catch-all answers
 * with `{}` is recorded and fails the capture.
 */

const ORG = 'org-1';
const PERMISSIONS = [...TEST_USER.permissions, 'notifications.view', 'notifications.manage'];
const STAMP = zoned(zoneDay(-90), 9, 0).toISOString();

interface Rule {
  id: string;
  organization_id: string;
  name: string;
  description: string | null;
  trigger: string;
  category: string;
  channel: string;
  enabled: boolean;
  config: null;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  enforced: boolean;
}

function rule(
  id: string,
  name: string,
  trigger: string,
  category: string,
  enabled: boolean,
  description: string
): Rule {
  return {
    id,
    organization_id: ORG,
    name,
    description,
    trigger,
    category,
    channel: 'in_app',
    enabled,
    config: null,
    created_at: STAMP,
    updated_at: STAMP,
    created_by: null,
    enforced: true,
  };
}

const DRILL = rule(
  'rule-drill',
  'Drill reminder — 24 hours out',
  'event_reminder',
  'events',
  true,
  'Reminds members the day before each drill'
);
const GEAR = rule(
  'rule-gear',
  'Gear request notices',
  'equipment_request_update',
  'general',
  false,
  'Tells members when their gear request is decided'
);
const MEETING = rule(
  'rule-meeting',
  'Business meeting reminder',
  'event_reminder',
  'events',
  true,
  'Reminds members before the monthly business meeting'
);
const CERTS = rule(
  'rule-certs',
  'Cert expiry alerts',
  'training_expiry',
  'training',
  true,
  'Warns members before a certification lapses'
);
const NEW_DESCRIPTION = 'Reminds members the day before each drill and training night';

const state = {
  rules: [DRILL, GEAR, MEETING, CERTS],
  unmocked: new Set<string>(),
  patches: [] as { id: string; body: unknown }[],
  deletes: [] as string[],
};

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, {
      configured: true,
      enabled_modules: ['scheduling', 'training', 'communications', 'notifications'],
      module_settings: {},
    })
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
  await page.route('**/api/v1/notifications/my?**', (route) =>
    json(route, { logs: [], total: 0, skip: 0, limit: 20, next_cursor: null })
  );
  await page.route('**/api/v1/notifications/my/unread-count**', (route) => json(route, { unread_count: 0 }));
  await page.route('**/api/v1/notifications/my/unread-by-category**', (route) => json(route, { categories: {} }));
  await page.route('**/api/v1/notifications/logs?**', (route) =>
    json(route, { logs: [], total: 0, skip: 0, limit: 50, next_cursor: null })
  );
  await page.route('**/api/v1/notifications/summary', (route) =>
    json(route, {
      total_rules: state.rules.length,
      active_rules: state.rules.filter((r) => r.enabled).length,
      emails_sent_this_month: 41,
      notifications_sent_this_month: 63,
    })
  );
  await page.route('**/api/v1/notifications/rules**', (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.pathname.endsWith('/notifications/rules') && req.method() === 'GET') {
      return json(route, { rules: state.rules, total: state.rules.length });
    }
    const one = url.pathname.match(/\/notifications\/rules\/([^/]+)$/);
    const id = one?.[1] ?? '';
    const target = state.rules.find((r) => r.id === id);
    if (!target) return json(route, { detail: 'Notification rule not found' }, 404);
    if (req.method() === 'PATCH') {
      const body = req.postDataJSON() as Partial<Rule>;
      state.patches.push({ id, body });
      Object.assign(target, body);
      return json(route, target);
    }
    if (req.method() === 'DELETE') {
      state.deletes.push(id);
      state.rules = state.rules.filter((r) => r.id !== id);
      return route.fulfill({ status: 204, body: '' });
    }
    return json(route, { detail: 'Not expected in this capture' }, 400);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8gn-notification-rule-changes', async ({ page }) => {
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
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await page.clock.setFixedTime(zoned(zoneDay(0), 10, 0));
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto('/notifications?tab=rules');

  const main = page.getByRole('main');
  const card = (r: Rule) => main.locator('.stat-card').filter({ hasText: r.name });
  const edit = (r: Rule) => main.getByRole('button', { name: `Edit ${r.name}`, exact: true });
  const bin = (r: Rule) => main.getByRole('button', { name: `Delete ${r.name}`, exact: true });
  const ruleDialog = page.getByRole('dialog', { name: 'Edit Notification Rule' });
  const confirmDialog = page.getByRole('dialog', { name: 'Delete this rule?' });
  const total = main.getByRole('region', { name: 'Notification statistics' }).locator('.card').first();

  await expect(card(CERTS)).toBeVisible();
  await expect(main.getByRole('tab', { name: 'Notification Rules' })).toHaveAttribute('aria-selected', 'true');
  await settle(page);

  await recordShots(page, '8gn-notification-rule-changes', async (shot) => {
    await shot('hook', async () => {
      await expect(total).toContainText('4');
      await page.waitForTimeout(1500);
      await centre(page, card(DRILL));
      await expect(card(DRILL).getByText('Active', { exact: true })).toBeVisible();
      await expect(card(GEAR).getByText('Disabled', { exact: true })).toBeVisible();
      await expect(edit(DRILL)).toBeVisible();
      await expect(bin(DRILL)).toBeVisible();
      await page.waitForTimeout(800);
    });

    await shot('edit', async () => {
      await tap(page, edit(DRILL));
      await ruleDialog.waitFor();
      const name = ruleDialog.getByRole('textbox', { name: /Rule Name/ });
      const trigger = ruleDialog.getByRole('combobox', { name: 'Trigger Event' });
      const description = ruleDialog.getByRole('textbox', { name: 'Description' });
      await expect(name).toHaveValue(DRILL.name);
      await expect(trigger).toHaveValue('event_reminder');
      await expect(description).toHaveValue('Reminds members the day before each drill');
      await page.waitForTimeout(1200);
      await tap(page, description);
      await description.press('End');
      await description.pressSequentially(' and training night', { delay: 45 });
      await expect(description).toHaveValue(NEW_DESCRIPTION);
      await page.waitForTimeout(400);
      await tap(page, ruleDialog.getByRole('button', { name: 'Save Changes' }));
      await expect(ruleDialog).toBeHidden();
      // Trigger unchanged, so no category; every field the dialog owns is sent.
      expect(state.patches).toEqual([
        { id: DRILL.id, body: { name: DRILL.name, trigger: 'event_reminder', description: NEW_DESCRIPTION } },
      ]);
      await expect(card(DRILL).getByText(NEW_DESCRIPTION, { exact: true })).toBeVisible();
      await page.waitForTimeout(600);
    });

    await shot('warn', async () => {
      await centre(page, card(GEAR));
      await tap(page, edit(GEAR));
      await ruleDialog.waitFor();
      const trigger = ruleDialog.getByRole('combobox', { name: 'Trigger Event' });
      await expect(trigger).toHaveValue('equipment_request_update');
      await page.waitForTimeout(400);
      await choose(page, trigger, 'suggestion_submitted');
      const warning = ruleDialog.getByRole('status');
      await expect(warning).toHaveText(
        'Saving this changes the trigger. Equipment Request Update notifications go out again for the whole department, with their default settings. Suggestion Submitted notifications stop for the whole department, because this rule is switched off.'
      );
      await centre(page, warning);
      await page.waitForTimeout(1200);
    });

    await shot('delete', async () => {
      // The trigger change is cancelled, so nothing is saved.
      await tap(page, ruleDialog.getByRole('button', { name: 'Cancel', exact: true }));
      await expect(ruleDialog).toBeHidden();
      expect(state.patches).toHaveLength(1);
      await expect(card(GEAR).getByText('Equipment Request Update', { exact: true })).toBeVisible();
      await tap(page, bin(GEAR));
      await confirmDialog.waitFor();
      await expect(confirmDialog).toContainText(
        'Equipment Request Update notifications are switched off by this rule. With no rule left for that trigger, they go out again for the whole department with their default settings.'
      );
      await page.waitForTimeout(1500);
    });

    await shot('keep', async () => {
      await expect(confirmDialog).toContainText(
        'To change who receives it without that, edit the rule or switch it on or off instead.'
      );
      await page.waitForTimeout(2200);
      await tap(page, confirmDialog.getByRole('button', { name: 'Keep it', exact: true }));
      await expect(confirmDialog).toBeHidden();
      expect(state.deletes).toEqual([]);
      await expect(card(GEAR)).toBeVisible();
    });

    await shot('gone', async () => {
      await centre(page, card(MEETING));
      await page.waitForTimeout(400);
      await tap(page, bin(MEETING));
      await confirmDialog.waitFor();
      await expect(confirmDialog).toContainText(
        '“Business meeting reminder” is removed. Whether Event Reminder notifications go out does not change.'
      );
      await page.waitForTimeout(2200);
      await tap(page, confirmDialog.getByRole('button', { name: 'Delete rule', exact: true }));
      await expect(confirmDialog).toBeHidden();
      await expect(card(MEETING)).toHaveCount(0);
      expect(state.deletes).toEqual([MEETING.id]);
      await page.waitForTimeout(900);
    });
  });

  expect(state.patches).toHaveLength(1);
  expect(state.deletes).toEqual([MEETING.id]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
