import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
  SHOWN_ORIGIN,
  VIDEO_ROOT,
  ZONE,
  centre,
  dayKey,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';
import { PROFILE, byType, mock as mockTemplates } from '../../guides/07-secretary-08-email-templates/templates';

/**
 * Short 8FE — "When a Screening Falls Due", on a phone (handbook 13,
 * "Reminder Emails"). Not the appointment reminders of 8EC and 8EG: this is
 * the email a member gets before a screening they hold lapses.
 *
 * The email first, as a member's phone shows it: reminder.py renders it with
 * the backend's own code, the context `ScreeningReminderService._context`
 * builds for an Annual Physical due in 20 days, through `render_default` (a
 * department with no stored row) for `SCREENING_EXPIRY_REMINDER`, the
 * department's light/dark choice and the CSS inliner. reminder.py also
 * reports `_tiers_reached(20)`, asserted to be 90, 60 and 30 with 30 the one
 * sent: the "recorded 20 days out gets the 30-day email once" the narration
 * says. The email is asserted to name the screening, the due date and the
 * office, carry the Physicals link on the `.invalid` decoy origin, and none of
 * a record's status words; its subject is asserted to name neither the
 * screening nor the date.
 *
 * Then Communications → Email Templates opens Medical Screening Due Reminder
 * under Training & Certifications, its name, description and bodies exactly
 * as DEFAULT_TEMPLATE_DEFS ships them (reminder.py). Nothing is switched off
 * there (8EG shows that switch). Last, Notifications → Notification Rules:
 * the department's Medical Screening Expiry rule is switched off, asserted to
 * POST once to that rule's toggle with `enabled=false` and a JSON `null` body, as
 * `notificationsService.toggleRule` sends it, and the row then reads
 * Disabled.
 *
 * Templates, footers and the roster come from guide 07's mock. Every name,
 * address and number is invented. Every GET the signIn fixtures' catch-all
 * answers with `{}` is recorded and fails the capture.
 */

const TYPE = 'screening_expiry_reminder';
const PERMISSIONS = [
  ...TEST_USER.permissions,
  'settings.manage',
  'medical_screening.view',
  'notifications.view',
  'notifications.manage',
];
const OFFICER = {
  ...TEST_USER,
  username: 'rcastillo',
  email: 'robin.castillo@example.com',
  first_name: 'Robin',
  last_name: 'Castillo',
  permissions: PERMISSIONS,
};
const MEMBER = { first: 'Jordan', name: 'Jordan Avery', email: 'jordan.avery@example.com' };
const DAYS_UNTIL = 20;

/**
 * The first day, today or later, whose date 20 days on falls on a two-digit
 * day of the month, so the email's date ("%B %d, %Y") reads without a leading
 * zero. The capture's clock is that morning.
 */
function todayOffset(): number {
  for (let offset = 0; offset < 40; offset += 1) {
    if (zoneDay(offset + DAYS_UNTIL).getUTCDate() >= 10) return offset;
  }
  throw new Error('no day found');
}
const OFFSET = todayOffset();
const DUE = dayKey(zoneDay(OFFSET + DAYS_UNTIL));
const DUE_LABEL = new Date(`${DUE}T00:00:00Z`).toLocaleString('en-US', {
  month: 'long',
  day: '2-digit',
  year: 'numeric',
  timeZone: 'UTC',
});
const INFO_LINK = `${SHOWN_ORIGIN}/medical-screening/info`;

/** The department's physicals page, invented. */
const OFFICE = {
  office_name: 'Oakville Occupational Health',
  address_line1: '200 Example Avenue',
  address_line2: null,
  city: 'Oakville',
  state: 'IL',
  zip_code: '60000',
  phone: '(555) 555-0142',
  hours: 'Mon–Fri 7:30 AM – 3:30 PM',
};

interface Rendered {
  subject: string;
  html_body: string;
  text_body: string;
}
interface Shipped {
  template: {
    template_type: string;
    name: string;
    description: string;
    subject: string;
    html_body: string;
    text_body: string;
    footer_key: string | null;
    header_accent: string;
    status_chip: string;
    layout: string;
    available_variables: { name: string; description: string }[];
  };
  tiers: { all: number[]; reached: number[]; sent: number | null };
  email: Rendered;
}

/** reminder.py: the shipped template and the reminder this member gets. */
function shipped(): Shipped {
  const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
  const script = join(VIDEO_ROOT, 'shorts', '8fe-screening-reminder-emails', 'reminder.py');
  const run = spawnSync(
    python,
    [
      '-I',
      script,
      SHOWN_ORIGIN,
      PROFILE.name,
      ZONE,
      MEMBER.first,
      'Annual Physical',
      DUE,
      String(DAYS_UNTIL),
      JSON.stringify(OFFICE),
    ],
    { encoding: 'utf8', timeout: 120_000 }
  );
  if (run.status !== 0) throw new Error(`reminder.py did not run: ${run.stderr}`);
  return JSON.parse(run.stdout) as Shipped;
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * The email as a member's phone shows it: the backend's document, with a
 * plain message header (subject, from, to) at the top of its body. Links do
 * not navigate.
 */
function inbox(mail: Rendered): string {
  const header =
    '<section aria-label="Message headers" style="background:#ffffff;border-bottom:1px solid #d1d5db;' +
    "padding:14px 16px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#475569;font-size:13px;\">" +
    `<h1 style="margin:0 0 8px 0;font-size:17px;line-height:1.3;color:#0f172a;">${escape(mail.subject)}</h1>` +
    `<p style="margin:2px 0;"><strong>From:</strong> ${PROFILE.name} &lt;no-reply@oakville-fire.example.org&gt;</p>` +
    `<p style="margin:2px 0;"><strong>To:</strong> ${MEMBER.name} &lt;${MEMBER.email}&gt;</p>` +
    `<p style="margin:2px 0;"><strong>Received:</strong> today, 6:20 AM</p></section>` +
    "<script>document.addEventListener('click',(e)=>{if(e.target.closest('a'))e.preventDefault();});</script>";
  const html = mail.html_body.replace(/<body([^>]*)>/, (m) => `${m}${header}`);
  if (html === mail.html_body) throw new Error('the email has no <body> to put the header in');
  return html;
}

const stamp = new Date(zoned(zoneDay(OFFSET - 30), 9, 0)).toISOString();
const rule = (id: string, name: string, trigger: string, category: string, description: string) => ({
  id,
  organization_id: 'org-1',
  name,
  description,
  trigger,
  category,
  channel: 'email',
  enabled: true,
  enforced: true,
  config: null,
  created_at: stamp,
  updated_at: stamp,
  created_by: null,
});
const RULES = [
  rule(
    'rule-events',
    'Event reminders',
    'event_reminder',
    'events',
    'Reminders before drills, meetings and other scheduled events.'
  ),
  rule(
    'rule-screening',
    'Screening due reminders',
    'medical_screening_expiry',
    'general',
    'Emails members before one of their medical screenings falls due.'
  ),
];
const SCREENING_RULE = (() => {
  const found = RULES.find((r) => r.trigger === 'medical_screening_expiry');
  if (!found) throw new Error('no screening rule');
  return found;
})();

const state = {
  unmocked: new Set<string>(),
  toggles: [] as { id: string; enabled: string | null; body: string | null }[],
};

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page, reminder: Shipped) {
  const row = Object.assign(byType(TYPE), reminder.template, { sent_count: 0 });
  expect(row.never_copied).toBe(true);
  expect(row.is_active).toBe(true);
  await mockTemplates(page);
  await page.route('**/reminder-email', (route) =>
    route.fulfill({ contentType: 'text/html', body: inbox(reminder.email) })
  );
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/auth/me', (route) => json(route, OFFICER));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, {
      configured: true,
      enabled_modules: ['scheduling', 'training', 'medical_screening', 'communications', 'notifications'],
      module_settings: {},
    })
  );
  await page.route('**/api/v1/organization/settings', (route) =>
    json(route, {
      contact_info_visibility: { enabled: true, show_email: false, show_phone: false, show_mobile: false },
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
  // The Notifications page: an empty inbox and send log, and two rules.
  await page.route('**/api/v1/notifications/my?**', (route) =>
    json(route, { logs: [], total: 0, skip: 0, limit: 20, next_cursor: null })
  );
  await page.route('**/api/v1/notifications/my/unread-count**', (route) => json(route, { unread_count: 0 }));
  await page.route('**/api/v1/notifications/my/unread-by-category**', (route) => json(route, { categories: {} }));
  await page.route('**/api/v1/notifications/logs?**', (route) =>
    json(route, { logs: [], total: 0, skip: 0, limit: 25, next_cursor: null })
  );
  await page.route('**/api/v1/notifications/summary', (route) =>
    json(route, {
      total_rules: RULES.length,
      active_rules: RULES.filter((r) => r.enabled).length,
      emails_sent_this_month: 38,
      notifications_sent_this_month: 52,
    })
  );
  await page.route('**/api/v1/notifications/rules**', (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const toggle = url.pathname.match(/\/notifications\/rules\/([^/]+)\/toggle$/);
    if (toggle && req.method() === 'POST') {
      const id = toggle[1] ?? '';
      const enabled = url.searchParams.get('enabled');
      state.toggles.push({ id, enabled, body: req.postData() });
      const target = RULES.find((r) => r.id === id);
      if (!target) return json(route, { detail: 'No such rule' }, 404);
      target.enabled = enabled === 'true';
      return json(route, target);
    }
    if (url.pathname.endsWith('/notifications/rules') && req.method() === 'GET') {
      return json(route, { rules: RULES, total: RULES.length });
    }
    return json(route, { detail: 'Not expected in this capture' }, 400);
  });
  return row;
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8fe-screening-reminder-emails', async ({ page }) => {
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

  const reminder = shipped();
  const mail = reminder.email;
  // 90, 60 and 30 are reached 20 days out; only the 30-day one is sent.
  expect(reminder.tiers.all).toEqual([90, 60, 30, 7]);
  expect(reminder.tiers.reached).toEqual([90, 60, 30]);
  expect(reminder.tiers.sent).toBe(30);
  expect(mail.subject).toBe('A medical screening is due soon');
  expect(mail.subject).not.toContain('Annual Physical');
  expect(mail.subject).not.toContain(DUE_LABEL);
  expect(mail.text_body).toContain(`Hello ${MEMBER.first},`);
  expect(mail.text_body.replace(/\s+/g, ' ')).toContain(
    `Your Annual Physical is due on ${DUE_LABEL} (in ${DAYS_UNTIL} days).`
  );
  expect(mail.text_body).toContain('Where: Oakville Occupational Health, 200 Example Avenue, Oakville, IL 60000');
  expect(mail.text_body).toContain(`Information page: ${INFO_LINK}`);
  expect(mail.html_body).toContain(`href="${INFO_LINK}"`);
  for (const word of ['Scheduled', 'Passed', 'Failed', 'Pending Review', 'Waived', 'result', 'note']) {
    expect(mail.text_body).not.toContain(word);
  }

  await prepare(page);
  await page.clock.setFixedTime(zoned(zoneDay(OFFSET), 6, 20));
  await signIn(page, { permissions: PERMISSIONS });
  const row = await mock(page, reminder);
  await page.goto('/reminder-email');

  const headers = page.getByRole('region', { name: 'Message headers' });
  const main = page.getByRole('main');
  const group = main
    .getByRole('button', { name: /^Training & Certifications/ })
    .locator('visible=true')
    .first();
  const listed = main.getByText(row.name, { exact: true }).locator('visible=true').first();
  const description = main.getByText(row.description, { exact: true });
  const templateSwitch = main.getByRole('button', { name: 'Switch this email off' });
  const ruleSwitch = (on: boolean) =>
    main.getByRole('switch', { name: `${SCREENING_RULE.name}: notifications ${on ? 'on' : 'off'}` });
  const ruleCard = main.locator('.stat-card').filter({ hasText: SCREENING_RULE.name });

  await headers.waitFor();
  await settle(page);

  await recordShots(page, '8fe-screening-reminder-emails', async (shot) => {
    await shot('hook', async () => {
      await expect(headers.getByRole('heading', { name: 'A medical screening is due soon' })).toBeVisible();
      await page.waitForTimeout(3000);
      await centre(page, page.getByText('Medical Screening Due').first());
    });

    await shot('once', async () => {
      await page.waitForTimeout(400);
      await centre(page, page.getByText(`(in ${DAYS_UNTIL} days)`).first());
    });

    await shot(
      'says',
      async () => {
        await page.waitForTimeout(1600);
        await centre(page, page.getByText('Oakville Occupational Health').first());
        await page.waitForTimeout(1600);
        await centre(page, page.getByRole('link', { name: 'Open the Information Page' }));
        await expect(page.getByText(`Or open this link: ${INFO_LINK}`)).toBeAttached();
      },
      async () => {
        await page.goto(`/communications/email-templates?tab=templates&template=${TYPE}`);
        await main.locator('#template-html').waitFor();
        await expect(main.locator('#template-html')).toHaveValue(row.html_body);
        await settle(page);
        await page.evaluate(() => window.scrollTo({ top: 0 }));
      }
    );

    await shot('template', async () => {
      await page.waitForTimeout(600);
      await expect(group).toHaveAttribute('aria-expanded', 'true');
      await centre(page, group);
      await page.waitForTimeout(1000);
      await centre(page, listed);
    });

    await shot('who', async () => {
      await expect(description).toBeVisible();
      await centre(page, description);
    });

    await shot(
      'off',
      async () => {
        await page.waitForTimeout(400);
        await centre(page, templateSwitch);
        await expect(templateSwitch.locator('xpath=preceding-sibling::span[1]')).toHaveText('Active');
      },
      async () => {
        await page.goto('/notifications?tab=rules');
        await expect(ruleSwitch(true)).toBeVisible();
        await settle(page);
        await page.evaluate(() => window.scrollTo({ top: 0 }));
      }
    );

    await shot('rule', async () => {
      await expect(main.getByRole('tab', { name: 'Notification Rules' })).toHaveAttribute('aria-selected', 'true');
      await page.waitForTimeout(500);
      await centre(page, ruleCard);
      await expect(ruleCard.getByText('Medical Screening Expiry', { exact: true })).toBeVisible();
      await page.waitForTimeout(900);
      await tap(page, ruleSwitch(true));
      await expect(ruleSwitch(false)).toBeVisible();
      await expect(ruleCard.getByText('Disabled', { exact: true })).toBeVisible();
      // toggleRule posts a null body, which axios sends as the JSON `null`; the
      // endpoint reads only the `enabled` query parameter.
      expect(state.toggles).toEqual([{ id: SCREENING_RULE.id, enabled: 'false', body: 'null' }]);
    });

    await shot('member', async () => {
      await page.waitForTimeout(600);
      await expect(ruleCard.getByText('Disabled', { exact: true })).toBeVisible();
    });
  });

  expect(state.toggles).toHaveLength(1);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
