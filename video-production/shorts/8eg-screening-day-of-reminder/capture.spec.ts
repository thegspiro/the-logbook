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
import {
  PROFILE,
  byType,
  mock as mockTemplates,
  state as templateState,
} from '../../guides/07-secretary-08-email-templates/templates';

/**
 * Short 8EG — "The Reminder on the Day of a Physical", on a phone (handbook
 * 13, "The reminder on the day"). The sibling of 8EC, the day-before one.
 *
 * The email first, as a member's phone shows it on the morning of the
 * appointment: reminder.py renders it with the backend's own code, the
 * context `ScreeningAppointmentReminderService._context` builds for an Annual
 * Physical today at 1:30 PM, through `render_default` (a department with no
 * stored row) for `DAY_OF_TEMPLATE`, the department's light/dark choice and
 * the CSS inliner. Its button carries the members' Physicals page on the
 * `.invalid` decoy origin. The email is asserted to say "today", name the
 * screening, the date, the time and the office, and carry none of a record's
 * status words.
 *
 * Then Communications → Email Templates opens Medical Screening Day-Of
 * Reminder under Training & Certifications, its name, description and bodies
 * exactly as DEFAULT_TEMPLATE_DEFS ships them (reminder.py). The switch is
 * turned off and confirmed: asserted to PUT exactly `{is_active: false}` to
 * that template, once, with the "Template deactivated" toast and "Off — not
 * sent" beside the switch, and in the list this row reads Off while Medical
 * Screening Appointment Reminder keeps its Active dot: the two are separate
 * rows, and `is_switched_off` is asked per template type.
 *
 * Templates, footers and the roster come from guide 07's mock. Every name,
 * address and number is invented. Every GET the signIn fixtures' catch-all
 * answers with `{}` is recorded and fails the capture.
 */

const TYPE = 'screening_appointment_day_of';
const DAY_BEFORE = 'screening_appointment_reminder';
const PERMISSIONS = [...TEST_USER.permissions, 'settings.manage', 'medical_screening.view'];
const OFFICER = {
  ...TEST_USER,
  username: 'rcastillo',
  email: 'robin.castillo@example.com',
  first_name: 'Robin',
  last_name: 'Castillo',
  permissions: PERMISSIONS,
};
const MEMBER = { first: 'Jordan', name: 'Jordan Avery', email: 'jordan.avery@example.com' };

/**
 * The first weekday at least a day out on a two-digit day of the month, so
 * the email's date ("%B %d, %Y") reads without a leading zero. The capture's
 * clock is that morning, inside the 06:00–12:00 window and before the
 * appointment's 1:30 PM.
 */
function visitOffset(): number {
  for (let offset = 1; offset < 60; offset += 1) {
    const day = zoneDay(offset);
    if (day.getUTCDay() >= 2 && day.getUTCDay() <= 5 && day.getUTCDate() >= 10) return offset;
  }
  throw new Error('no weekday found');
}
const OFFSET = visitOffset();
const VISIT = dayKey(zoneDay(OFFSET));
const VISIT_LABEL = new Date(`${VISIT}T00:00:00Z`).toLocaleString('en-US', {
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
interface Definition {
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
}
interface Shipped {
  template: Definition;
  day_before: Definition;
  email: Rendered;
}

/** reminder.py: the shipped templates and the reminder this member gets. */
function shipped(): Shipped {
  const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
  const script = join(VIDEO_ROOT, 'shorts', '8eg-screening-day-of-reminder', 'reminder.py');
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
      VISIT,
      '13:30',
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
 * plain message header (subject, from, to) at the top of its body. No
 * attachment: the reminder carries no calendar invite. Links do not navigate.
 */
function inbox(mail: Rendered): string {
  const header =
    '<section aria-label="Message headers" style="background:#ffffff;border-bottom:1px solid #d1d5db;' +
    "padding:14px 16px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#475569;font-size:13px;\">" +
    `<h1 style="margin:0 0 8px 0;font-size:17px;line-height:1.3;color:#0f172a;">${escape(mail.subject)}</h1>` +
    `<p style="margin:2px 0;"><strong>From:</strong> ${PROFILE.name} &lt;no-reply@oakville-fire.example.org&gt;</p>` +
    `<p style="margin:2px 0;"><strong>To:</strong> ${MEMBER.name} &lt;${MEMBER.email}&gt;</p>` +
    `<p style="margin:2px 0;"><strong>Received:</strong> today, 8:20 AM</p></section>` +
    "<script>document.addEventListener('click',(e)=>{if(e.target.closest('a'))e.preventDefault();});</script>";
  const html = mail.html_body.replace(/<body([^>]*)>/, (m) => `${m}${header}`);
  if (html === mail.html_body) throw new Error('the email has no <body> to put the header in');
  return html;
}

const state = { unmocked: new Set<string>() };

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page, reminder: Shipped) {
  const row = Object.assign(byType(TYPE), reminder.template, { sent_count: 0 });
  expect(row.never_copied).toBe(true);
  const sibling = Object.assign(byType(DAY_BEFORE), reminder.day_before, { sent_count: 0 });
  expect(sibling.is_active).toBe(true);
  await mockTemplates(page);
  await page.route('**/reminder-email', (route) =>
    route.fulfill({ contentType: 'text/html', body: inbox(reminder.email) })
  );
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/auth/me', (route) => json(route, OFFICER));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, {
      configured: true,
      enabled_modules: ['scheduling', 'training', 'medical_screening', 'communications'],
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
  return { row, sibling };
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8eg-screening-day-of-reminder', async ({ page }) => {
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
  expect(mail.subject).toBe('Reminder: your appointment is today');
  expect(mail.text_body).toContain(`Hello ${MEMBER.first},`);
  expect(mail.text_body.replace(/\s+/g, ' ')).toContain(
    `A reminder that your Annual Physical is scheduled for today, ${VISIT_LABEL} at 1:30 PM.`
  );
  expect(mail.text_body).toContain('Where: Oakville Occupational Health, 200 Example Avenue, Oakville, IL 60000');
  expect(mail.text_body).toContain(`Information page: ${INFO_LINK}`);
  expect(mail.html_body).toContain(`href="${INFO_LINK}"`);
  for (const word of ['Scheduled', 'Passed', 'Failed', 'Pending Review', 'Waived', 'result', 'note']) {
    expect(mail.text_body).not.toContain(word);
  }

  await prepare(page);
  // The morning of the appointment, inside the 06:00–12:00 window.
  await page.clock.setFixedTime(zoned(zoneDay(OFFSET), 8, 20));
  await signIn(page, { permissions: PERMISSIONS });
  const { row, sibling: dayBefore } = await mock(page, reminder);
  await page.goto('/reminder-email');

  const headers = page.getByRole('region', { name: 'Message headers' });
  const main = page.getByRole('main');
  const group = main
    .getByRole('button', { name: /^Training & Certifications/ })
    .locator('visible=true')
    .first();
  const listed = main.getByText(row.name, { exact: true }).locator('visible=true').first();
  const description = main.getByText(row.description, { exact: true });
  const toggle = main.getByRole('button', { name: 'Switch this email off' });
  const status = () => main.getByRole('button', { name: /^Switch this email (off|on)$/ });
  const listRow = (name: string) => main.getByRole('button').filter({ hasText: name }).locator('visible=true').first();
  const ownRow = listRow(row.name);
  const siblingRow = listRow(dayBefore.name);

  await headers.waitFor();
  await settle(page);

  await recordShots(page, '8eg-screening-day-of-reminder', async (shot) => {
    await shot('hook', async () => {
      await expect(headers.getByRole('heading', { name: 'Reminder: your appointment is today' })).toBeVisible();
      await page.waitForTimeout(3500);
      await centre(page, page.getByText('Your Screening Is Today').first());
    });

    await shot(
      'email',
      async () => {
        await page.waitForTimeout(600);
        await centre(page, page.getByText(`${VISIT_LABEL} at 1:30 PM`).last());
        await page.waitForTimeout(2200);
        await centre(page, page.getByText('Oakville Occupational Health').first());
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
      await page.waitForTimeout(1800);
      await centre(page, listed);
      await page.waitForTimeout(1800);
    });

    await shot('skip', async () => {
      await expect(description).toBeVisible();
      await centre(page, description);
    });

    await shot('general', async () => {
      await page.waitForTimeout(400);
      await centre(page, toggle);
      await expect(toggle.locator('xpath=preceding-sibling::span[1]')).toHaveText('Active');
    });

    await shot('off', async () => {
      await tap(page, toggle);
      await expect(page.getByText(`${row.name} will not be sent to anyone until you switch it back on.`)).toBeVisible();
      await page.waitForTimeout(600);
      await tap(page, page.getByRole('button', { name: 'Switch off', exact: true }));
      await expect.poll(() => templateState.puts.length).toBe(1);
      expect(templateState.puts[0]).toEqual({ id: row.id, body: { is_active: false } });
      await expect(page.getByText('Template deactivated')).toBeVisible();
      await expect(status().locator('xpath=preceding-sibling::span[1]')).toHaveText('Off — not sent');
      // The list says it too: this row reads Off, and the day-before
      // reminder beside it keeps its green dot.
      await expect(ownRow.locator('[title="Off"]')).toBeAttached();
      await expect(siblingRow.locator('[title="Active"]')).toBeAttached();
      await centre(page, ownRow);
    });
  });

  expect(templateState.puts).toHaveLength(1);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
