import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8AA — "Change Your Email Footer Once, Not Thirty-Five Times".
 *
 * On a phone, in Communications → Email Templates. Three templates' previews
 * close with the same Internal footer; the Footers tab holds the library: the
 * three footers seeded by `DEFAULT_FOOTERS` in email_footers.py, word for word,
 * with Internal the default and a usage count on each (35 templates between
 * them). Deleting Public asks first and says its three templates fall back to
 * the default; the capture keeps it, so nothing is saved.
 *
 * The preview is rendered by the server; this mock wraps each template's body
 * in a plain stand-in for the email design and closes it with the footer it
 * names. The department's contact details are invented, and the website and
 * email use the reserved .invalid domain, so nothing on screen leads anywhere.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const DEPARTMENT = 'Oakville Fire Department';
const CONTACT = {
  phone: '(555) 010-0100',
  email: 'office@oakville-fire.invalid',
  website: 'oakville-fire.invalid',
  mailing_address: '100 Main Street, Oakville',
};

const FOOTERS = [
  {
    key: 'internal',
    name: 'Internal — members',
    description: 'Routine automated mail to members. The default.',
    lines: ['This is an automated message from {{organization_name}}.'],
    show_mailing_address: false,
  },
  {
    key: 'public',
    name: 'Public — outside the department',
    description:
      'Mail to people who are not members: event requesters, applicants. Invites a reply and carries the mailing address.',
    lines: ['Sent by {{organization_name}}.', 'Replies to this message reach the department office.'],
    show_mailing_address: true,
  },
  {
    key: 'official',
    name: 'Official notice — on the record',
    description: "Notices that form part of a member's record: separations, property return, election results.",
    lines: [
      'This is an official department notice from {{organization_name}}.',
      'Please retain this notice for your records.',
    ],
    show_mailing_address: true,
  },
].map((f) => ({ ...f, show_contact: true, show_phone: true, show_email: true, show_website: true }));

const USAGE = { internal: 28, public: 3, official: 4 };

const base = {
  organization_id: 'org-1',
  description: '',
  text_body: '',
  css_styles: '',
  footer_key: null,
  header_accent: null,
  status_chip: null,
  layout: 'notice',
  allow_attachments: false,
  is_active: true,
  default_cc: [],
  default_bcc: [],
  default_cc_position_ids: [],
  available_variables: [{ name: 'first_name', description: "The member's first name" }],
  is_customized: true,
  always_sent: false,
  never_copied: false,
  created_at: '2024-03-02T15:00:00Z',
  updated_at: '2026-09-28T15:00:00Z',
  attachments: [],
};

const TEMPLATES = [
  [
    'tpl-welcome',
    'welcome',
    'Welcome',
    'Welcome to {{organization_name}}',
    'Your account is ready. Sign in to see your schedule, training and messages.',
  ],
  [
    'tpl-reminder',
    'event_reminder',
    'Event Reminder',
    'Reminder: Tuesday drill',
    'Drill is Tuesday at 7 PM at Station 1. Bring your turnout gear.',
  ],
  [
    'tpl-inactivity',
    'inactivity_warning',
    'Inactivity Warning',
    'We have not seen you lately',
    'You have not logged an hour in ninety days. Talk to your officer about getting back on the schedule.',
  ],
].map(([id, template_type, name, subject, text]) => ({
  ...base,
  id,
  template_type,
  name,
  subject,
  html_body: `<p>Hi {{first_name}},</p>\n<p>${text}</p>`,
  sent_count: 40,
}));

const CONTEXT: Record<string, string> = { first_name: 'Jordan', organization_name: DEPARTMENT };
const fill = (s: string) => s.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name: string) => CONTEXT[name] ?? '');

const footerHtml = (key: string) => {
  const f = FOOTERS.find((x) => x.key === key) ?? FOOTERS[0];
  if (!f) return '';
  const contact = [CONTACT.phone, CONTACT.email, CONTACT.website].join(' · ');
  return [...f.lines.map(fill), contact, ...(f.show_mailing_address ? [CONTACT.mailing_address] : [])]
    .map((l) => `<div>${l}</div>`)
    .join('');
};

const email = (subject: string, body: string, footer: string) =>
  `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:Arial,sans-serif">
<div style="max-width:560px;margin:0 auto;background:#ffffff">
<div style="border-top:6px solid #991b1b;padding:20px 24px 8px"><div style="font-size:13px;color:#475569">${DEPARTMENT}</div>
<div style="font-size:22px;font-weight:bold;color:#0f172a;margin-top:6px">${subject}</div></div>
<div style="padding:8px 24px 24px;font-size:15px;line-height:1.55;color:#1e293b">${body}</div>
<div style="padding:16px 24px;border-top:1px solid #e2e8f0;font-size:12px;line-height:1.6;color:#64748b">${footer}</div>
</div></body></html>`;

async function mockTemplates(page: Page) {
  await page.route('**/api/v1/email-templates/footers**', (route) =>
    json(route, {
      default_key: 'internal',
      footers: FOOTERS,
      variables: [{ name: 'organization_name', description: 'Your department name' }],
      usage: USAGE,
      contact_details: CONTACT,
    })
  );
  await page.route('**/api/v1/email-templates/*/preview', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').slice(-2)[0];
    const t = TEMPLATES.find((x) => x.id === id) ?? TEMPLATES[0];
    const sent = route.request().postDataJSON() as { subject?: string; html_body?: string } | null;
    const subject = fill(sent?.subject ?? t?.subject ?? '');
    return json(route, {
      subject,
      html_body: email(subject, fill(sent?.html_body ?? t?.html_body ?? ''), footerHtml(t?.footer_key ?? 'internal')),
      text_body: '',
    });
  });
  await page.route('**/api/v1/email-templates/*/backups', (route) => json(route, []));
  // The Footers tab opens with the light/dark card. Unanswered, the
  // catch-all's `{}` drew both choices unselected.
  await page.route('**/api/v1/email-templates/appearance', (route) => json(route, { appearance: 'auto' }));
  await page.route(
    (url) => url.pathname === '/api/v1/email-templates',
    (route) => json(route, TEMPLATES)
  );
  for (const t of TEMPLATES) await page.route(`**/api/v1/email-templates/${t.id}`, (route) => json(route, t));
  await page.route('**/api/v1/officers', (route) => json(route, { offices: [], variables: [] }));
}

const seen = (l: Locator) => l.locator('visible=true').first();

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8aa-email-footer', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(15_000);
  await signIn(page, { permissions: ['settings.manage'] });
  await mockTemplates(page);
  await prepare(page);

  await page.goto('/communications/email-templates');
  await page.locator('#template-html').waitFor();
  await settle(page);
  const previewTab = seen(page.getByRole('button', { name: 'Preview', exact: true }));
  const editTab = seen(page.getByRole('button', { name: 'Edit', exact: true }));
  const frame = page.frameLocator('iframe').first();

  const showFooter = async (subject: string) => {
    await centre(page, previewTab);
    await tap(page, previewTab);
    await frame.getByText(subject).waitFor();
    await centre(page, page.locator('iframe').first());
    await frame.getByText(/automated message from/).evaluate((el) => el.scrollIntoView({ block: 'center' }));
  };

  const open = async (name: string) => {
    await centre(page, editTab);
    await tap(page, editTab);
    const row = page.getByRole('button', { name: new RegExp(`^${name}`) });
    if (!(await row.first().isVisible())) {
      for (const header of await page.locator('button[aria-expanded="false"]').all()) {
        if (await header.isVisible()) await header.click();
      }
    }
    await centre(page, seen(row));
    await tap(page, seen(row));
    await page.waitForTimeout(500);
  };

  await recordShots(page, '8aa-email-footer', async (shot) => {
    await shot('hook', async () => {
      await showFooter('Welcome to Oakville Fire Department');
      await page.waitForTimeout(2500);
    });
    await shot('flick', async () => {
      await open('Event Reminder');
      await showFooter('Reminder: Tuesday drill');
      await page.waitForTimeout(2500);
    });
    const library = seen(page.getByRole('heading', { name: 'Footers', exact: true }));
    await shot('library', async () => {
      const tab = seen(page.getByRole('button', { name: 'Footers', exact: true }));
      await centre(page, tab);
      await tap(page, tab);
      await library.waitFor();
      await centre(page, library);
      await page.waitForTimeout(2000);
    });
    // A footer card is taller than a phone screen, so show each from its top:
    // the name, the Default badge or Make default, and the description.
    const top = async (index: number) => {
      await page.locator(`#footer-${index}-name`).evaluate((el) => {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      await page.waitForTimeout(700);
      await page.evaluate(() => window.scrollBy({ top: -110, behavior: 'smooth' }));
      await page.waitForTimeout(600);
    };
    await shot('three', async () => {
      await top(0);
      await page.waitForTimeout(3000);
      await top(1);
      await page.waitForTimeout(3200);
      await top(2);
      await page.waitForTimeout(2000);
    });
    await shot('public', async () => {
      await centre(page, page.locator('#footer-1-lines-label'));
      await page.waitForTimeout(2500);
    });
    await shot('usage', async () => {
      const count = seen(page.getByText('3 templates close with this footer.'));
      await centre(page, count);
      await page.waitForTimeout(1800);
      await tap(page, seen(page.getByRole('button', { name: 'Delete footer Public — outside the department' })));
      const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'));
      await seen(dialog.getByText(/3 templates currently close with it/)).waitFor();
      await page.waitForTimeout(3000);
      await tap(page, seen(dialog.getByRole('button', { name: 'Keep it' })));
      await page.waitForTimeout(800);
    });
  });
});
