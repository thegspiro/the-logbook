import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8AV — "Your Old Email Wording Is Still There".
 *
 * On a phone, in Communications → Email Templates. The Welcome email carries
 * the shipped wording after the redesign reset it; the department's own
 * wording was kept as a backup (`GET /email-templates/{id}/backups`). The
 * Previous version panel shows it, Load this wording puts the backup's
 * `restored_*` fields (the department's words in the current design) into the
 * editor, the Preview shows them, and Save sends them (asserted). The preview
 * is rendered by the server; this mock wraps the draft in a plain stand-in for
 * the current design, so the old design's header and colours appear nowhere.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const STOCK_SUBJECT = 'Welcome to {{organization_name}}';
const STOCK_BODY = [
  '<p>Hi {{first_name}},</p>',
  '<p>Your account for {{organization_name}} is ready. Sign in to see your schedule, training and messages.</p>',
].join('\n');

const OUR_SUBJECT = 'Welcome to the company, {{first_name}}!';
const OUR_TEXT = [
  'Hi {{first_name}},',
  '',
  'Welcome to the company. Drill is every Tuesday at 7 PM at Station 1; come early on your first night and the',
  'duty officer will get you a locker and your turnout gear.',
  '',
  'Your probationary task book is in The Logbook under Training. Your mentor will sign it off as you go.',
  '',
  'Questions? Reply to this email and it comes straight to the membership committee.',
].join('\n');
const OUR_BODY = OUR_TEXT.split('\n\n')
  .map((p) => `<p>${p.replace(/\n/g, ' ')}</p>`)
  .join('\n');

const template = {
  id: 'tpl-welcome',
  organization_id: 'org-1',
  template_type: 'welcome',
  name: 'Welcome',
  description: 'Sent when a member account is created.',
  subject: STOCK_SUBJECT,
  html_body: STOCK_BODY,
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
  available_variables: [
    { name: 'first_name', description: "The member's first name" },
    { name: 'organization_name', description: 'Your department name' },
  ],
  is_customized: false,
  sent_count: 41,
  always_sent: true,
  never_copied: false,
  created_at: '2024-03-02T15:00:00Z',
  updated_at: '2026-09-28T15:00:00Z',
  attachments: [],
};

const others = [
  ['tpl-reminder', 'event_reminder', 'Event Reminder', 388],
  ['tpl-property', 'property_return_reminder', 'Property Return Reminder', 9],
].map(([id, type, name, sent]) => ({
  ...template,
  id,
  template_type: type,
  name,
  description: '',
  subject: name,
  always_sent: false,
  sent_count: sent,
}));

const backup = {
  id: 'bk-welcome',
  template_id: 'tpl-welcome',
  reason: '15c5bc7700aa',
  created_at: '2026-09-28T15:00:00Z',
  subject: OUR_SUBJECT,
  html_body: `<table bgcolor="#7f1d1d" width="100%"><tr><td><h1>OAKVILLE FIRE</h1></td></tr></table>\n${OUR_BODY}`,
  text_body: OUR_TEXT,
  restored_subject: OUR_SUBJECT,
  restored_html_body: OUR_BODY,
  restored_text_body: OUR_TEXT,
};

const CONTEXT: Record<string, string> = { first_name: 'Jordan', organization_name: 'Oakville Fire Department' };
const render = (html: string) => html.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name: string) => CONTEXT[name] ?? '');

const email = (
  subject: string,
  body: string
) => `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:Arial,sans-serif">
<div style="max-width:560px;margin:0 auto;background:#ffffff">
<div style="border-top:6px solid #991b1b;padding:20px 24px 8px"><div style="font-size:13px;color:#475569">Oakville Fire Department</div>
<div style="font-size:22px;font-weight:bold;color:#0f172a;margin-top:6px">${subject}</div></div>
<div style="padding:8px 24px 24px;font-size:15px;line-height:1.55;color:#1e293b">${body}</div>
<div style="padding:16px 24px;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b">Oakville Fire Department · 100 Main Street</div>
</div></body></html>`;

let saved: Record<string, unknown> | null = null;

async function mockTemplates(page: Page) {
  await page.route('**/api/v1/email-templates/footers**', (route) =>
    json(route, {
      default_key: 'standard',
      footers: [
        {
          key: 'standard',
          name: 'Standard',
          description: '',
          lines: ['Oakville Fire Department · 100 Main Street'],
          show_contact: false,
          show_phone: false,
          show_email: false,
          show_website: false,
          show_mailing_address: false,
        },
      ],
      variables: [],
      usage: { standard: 3 },
      contact_details: { phone: '', email: '', website: '', mailing_address: '' },
    })
  );
  await page.route('**/api/v1/email-templates/tpl-welcome/preview', (route) => {
    const sent = route.request().postDataJSON() as { subject?: string; html_body?: string };
    return json(route, {
      subject: render(sent.subject ?? template.subject),
      html_body: email(render(sent.subject ?? template.subject), render(sent.html_body ?? template.html_body)),
      text_body: '',
    });
  });
  // Later routes answer first, so the catch-all goes before the one template that has a backup.
  await page.route('**/api/v1/email-templates/*/backups', (route) => json(route, []));
  await page.route('**/api/v1/email-templates/tpl-welcome/backups', (route) => json(route, [backup]));
  await page.route(
    (url) => url.pathname === '/api/v1/email-templates',
    (route) => json(route, [template, ...others])
  );
  await page.route('**/api/v1/email-templates/tpl-welcome', (route) => {
    if (route.request().method() === 'PUT') {
      saved = route.request().postDataJSON() as Record<string, unknown>;
      return json(route, { ...template, ...saved, is_customized: true });
    }
    return json(route, template);
  });
  await page.route('**/api/v1/officers', (route) => json(route, { offices: [], variables: [] }));
}

const seen = (l: Locator) => l.locator('visible=true').first();

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8av-old-wording', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(15_000);
  await signIn(page, { permissions: ['settings.manage'] });
  await mockTemplates(page);
  await prepare(page);

  await page.goto('/communications/email-templates');
  const body = page.locator('#template-html');
  await body.waitFor();
  await settle(page);
  const panel = seen(page.getByRole('heading', { name: 'Previous version (before the redesign)' }));
  const previewTab = seen(page.getByRole('button', { name: 'Preview', exact: true }));
  const editTab = seen(page.getByRole('button', { name: 'Edit', exact: true }));
  const frame = page.frameLocator('iframe').first();

  await recordShots(page, '8av-old-wording', async (shot) => {
    await shot('hook', async () => {
      await centre(page, previewTab);
      await tap(page, previewTab);
      await frame.getByText('Your account for Oakville Fire Department is ready.').waitFor();
      await centre(page, page.locator('iframe').first());
      await page.waitForTimeout(2500);
    });
    await shot('panel', async () => {
      await centre(page, editTab);
      await tap(page, editTab);
      await panel.waitFor();
      await centre(page, panel);
      await page.waitForTimeout(2500);
    });
    await shot('old', async () => {
      const show = seen(page.getByRole('button', { name: 'Show the old wording' }));
      await centre(page, show);
      await tap(page, show);
      await page.waitForTimeout(600);
      await centre(page, seen(page.getByText(/Drill is every Tuesday at 7 PM/)));
      await page.waitForTimeout(2200);
    });
    await shot('load', async () => {
      const load = seen(page.getByRole('button', { name: 'Load this wording' }));
      await centre(page, load);
      await tap(page, load);
      await seen(page.getByText(/Loaded into the editor/)).waitFor();
      await page.waitForTimeout(900);
      await centre(page, previewTab);
      await tap(page, previewTab);
      await frame.getByText(/Drill is every Tuesday at 7 PM/).waitFor();
      await centre(page, page.locator('iframe').first());
      await page.waitForTimeout(2500);
    });
    await shot('save', async () => {
      const save = seen(page.getByRole('button', { name: 'Save', exact: true }));
      await centre(page, save);
      await page.waitForTimeout(600);
      await tap(page, save);
      await seen(page.getByText('Template saved')).waitFor();
      if (saved?.['html_body'] !== OUR_BODY || saved['subject'] !== OUR_SUBJECT)
        throw new Error('the restored wording was not saved');
      await page.waitForTimeout(2500);
    });
  });
});
