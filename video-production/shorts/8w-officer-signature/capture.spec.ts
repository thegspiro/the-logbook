import { test, type Locator, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8W — "Sign Your Notices With the Right Officer's Name".
 *
 * On a phone, in Communications → Email Templates. The Inactivity Warning (a
 * notice the nightly job sends) closes "The Membership Committee". The
 * Officer Signature Variables palette (`GET /officers` → `variables`) puts
 * {{president_name}} and {{president_title}} into the body, and the Preview
 * tab shows them filled with the member who holds the office. The preview is
 * rendered by the server; this mock substitutes the office directory's values
 * the way `OfficerService.overlay_preview_context` does, and the capture
 * asserts the draft sent for preview carries both variables. Then the
 * Officers tab: five offices auto-detected from the members' positions,
 * the rest, the Quartermaster among them, vacant.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const BODY = [
  '<p>Hi {{first_name}},</p>',
  '<p>Our records show no meetings, drills or shifts from you in the last {{inactive_days}} days.',
  'Under the bylaws, a member inactive for six months is reviewed by the membership committee.</p>',
  '<p>If something is keeping you away, reply to this email. We would like to help.</p>',
  '<p>Regards,<br>',
].join('\n');

const template = {
  id: 'tpl-inactivity',
  organization_id: 'org-1',
  template_type: 'inactivity_warning',
  name: 'Inactivity Warning',
  description: 'Sent by the nightly membership check when a member passes the inactivity threshold.',
  subject: 'We have missed you at the station',
  html_body: BODY,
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
    { name: 'inactive_days', description: 'Days since their last recorded activity' },
    { name: 'organization_name', description: 'Your department name' },
  ],
  is_customized: true,
  sent_count: 14,
  always_sent: false,
  never_copied: false,
  created_at: '2026-03-02T15:00:00Z',
  updated_at: '2026-10-14T15:00:00Z',
  attachments: [],
};

const others = [
  ['tpl-welcome', 'welcome', 'Welcome', 41],
  ['tpl-reminder', 'event_reminder', 'Event Reminder', 388],
  ['tpl-property', 'property_return_reminder', 'Property Return Reminder', 9],
].map(([id, type, name, sent]) => ({
  ...template,
  id,
  template_type: type,
  name,
  description: '',
  subject: name,
  is_customized: false,
  sent_count: sent,
}));

const office = (
  key: string,
  label: string,
  category: string,
  holder: { id: string; name: string; email: string; phone: string } | null
) => ({
  office_key: key,
  label,
  category,
  default_title: label,
  position_slugs: [key],
  user_id: holder?.id ?? null,
  name: holder?.name ?? '',
  title: holder ? label : '',
  email: holder?.email ?? '',
  phone: holder?.phone ?? '',
  source: holder ? 'auto' : 'unset',
  override_name: null,
  override_title: null,
  override_email: null,
  override_phone: null,
  auto_candidates: holder ? [{ id: holder.id, name: holder.name }] : [],
});

const holder = (id: string, name: string, mail: string, phone: string) => ({
  id,
  name,
  email: `${mail}@your-department.invalid`,
  phone,
});

// The whole OFFICE_CATALOG, in its order, as GET /officers returns it: five
// offices matched to a member by position, the rest vacant.
const OFFICES = [
  office('chief', 'Chief', 'operational', holder('u-ruiz', 'Daniel Ruiz', 'chief', '555-0100')),
  office('deputy_chief', 'Deputy Chief', 'operational', null),
  office('assistant_chief', 'Assistant Chief', 'operational', null),
  office('safety_officer', 'Safety Officer', 'operational', null),
  office(
    'training_officer',
    'Training Officer',
    'operational',
    holder('u-priya', 'Priya Natarajan', 'training', '555-0103')
  ),
  office('president', 'President', 'administrative', holder('u-alvarez', 'Maria Alvarez', 'president', '555-0101')),
  office('vice_president', 'Vice President', 'administrative', null),
  office('secretary', 'Secretary', 'administrative', holder('u-okafor', 'Grace Okafor', 'secretary', '555-0102')),
  office('assistant_secretary', 'Assistant Secretary', 'administrative', null),
  office('treasurer', 'Treasurer', 'administrative', holder('u-reyes', 'Marco Reyes', 'treasurer', '555-0104')),
  office('quartermaster', 'Quartermaster', 'administrative', null),
  office('compliance_officer', 'Compliance Officer', 'administrative', null),
  office('ems_supply_officer', 'EMS Supply Officer', 'operational', null),
];

const SUFFIXES: [string, string][] = [
  ['name', 'Full name of the current {label}'],
  ['title', 'Signature title for the {label}'],
  ['email', 'Email address of the current {label}'],
  ['phone', 'Phone number of the current {label}'],
];
const VARIABLES = OFFICES.flatMap((o) =>
  SUFFIXES.map(([suffix, text]) => ({
    name: `${o.office_key}_${suffix}`,
    description: text.replace('{label}', o.label),
  }))
);
const CONTEXT: Record<string, string> = {
  first_name: 'Jordan',
  inactive_days: '120',
  organization_name: 'Oakville Fire Department',
  ...Object.fromEntries(
    OFFICES.flatMap((o) => [
      [`${o.office_key}_name`, o.name],
      [`${o.office_key}_title`, o.title],
      [`${o.office_key}_email`, o.email],
      [`${o.office_key}_phone`, o.phone],
    ])
  ),
};

const render = (html: string) => html.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name: string) => CONTEXT[name] ?? '');

let previewed = '';

const email = (
  body: string
) => `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:Arial,sans-serif">
<div style="max-width:560px;margin:0 auto;background:#ffffff">
<div style="border-top:6px solid #991b1b;padding:20px 24px 8px"><div style="font-size:13px;color:#475569">Oakville Fire Department</div>
<div style="font-size:22px;font-weight:bold;color:#0f172a;margin-top:6px">We have missed you at the station</div></div>
<div style="padding:8px 24px 24px;font-size:15px;line-height:1.55;color:#1e293b">${body}</div>
<div style="padding:16px 24px;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b">Oakville Fire Department · 100 Main Street</div>
</div></body></html>`;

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
      usage: { standard: 4 },
      contact_details: { phone: '', email: '', website: '', mailing_address: '' },
    })
  );
  await page.route('**/api/v1/email-templates/tpl-inactivity/preview', (route) => {
    const sent = route.request().postDataJSON() as { html_body?: string };
    previewed = sent.html_body ?? template.html_body;
    const html = render(previewed);
    return json(route, { subject: template.subject, html_body: email(html), text_body: '' });
  });
  await page.route('**/api/v1/email-templates/tpl-inactivity/backups', (route) => json(route, []));
  await page.route(
    (url) => url.pathname === '/api/v1/email-templates',
    (route) => json(route, [template, ...others])
  );
  await page.route('**/api/v1/email-templates/tpl-inactivity', (route) => json(route, template));
  await page.route('**/api/v1/officers', (route) => json(route, { offices: OFFICES, variables: VARIABLES }));
}

const seen = (l: Locator) => l.locator('visible=true').first();

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test.describe('short 8W', () => {
  test('capture', async ({ page }) => {
    test.setTimeout(240_000);
    await signIn(page, { permissions: ['settings.manage'] });
    await mockTemplates(page);
    await prepare(page);

    await page.goto('/communications/email-templates');
    const body = page.locator('#template-html');
    await body.waitFor();
    await settle(page);

    await recordShots(page, '8w-officer-signature', async (shot) => {
      await shot('hook', async () => {
        await centre(page, body);
        await body.evaluate((el: HTMLTextAreaElement) => {
          el.scrollTop = el.scrollHeight;
        });
        await page.waitForTimeout(2500);
      });
      await shot('variables', async () => {
        const palette = seen(page.getByRole('button', { name: /Officer Signature Variables/ }));
        await centre(page, palette);
        await tap(page, palette);
        await page.waitForTimeout(500);
        await tap(page, body);
        await page.keyboard.press('Control+End');
        await centre(page, palette);
        await page.waitForTimeout(500);
        await tap(page, seen(page.getByRole('button', { name: '{{president_name}}', exact: true })));
        await page.waitForTimeout(400);
        await page.keyboard.type('<br>\n', { delay: 60 });
        await tap(page, seen(page.getByRole('button', { name: '{{president_title}}', exact: true })));
        await page.waitForTimeout(400);
        await page.keyboard.type('</p>', { delay: 60 });
        await centre(page, body);
        await body.evaluate((el: HTMLTextAreaElement) => {
          el.scrollTop = el.scrollHeight;
        });
        await page.waitForTimeout(1500);
      });
      await shot('preview', async () => {
        const tab = seen(page.getByRole('button', { name: 'Preview', exact: true }));
        await centre(page, tab);
        await tap(page, tab);
        await page.waitForTimeout(1500);
        if (!previewed.includes('{{president_name}}') || !previewed.includes('{{president_title}}'))
          throw new Error('the preview was not sent the officer variables');
        const frame = page.frameLocator('iframe').first();
        const signed = frame.getByText('Maria Alvarez');
        await signed.waitFor();
        await centre(page, page.locator('iframe').first());
        await page.waitForTimeout(2500);
      });
      await shot('officers', async () => {
        const tab = seen(page.getByRole('button', { name: 'Officers', exact: true }));
        await centre(page, tab);
        await tap(page, tab);
        const president = seen(page.getByRole('heading', { name: 'President', exact: true }));
        await president.waitFor();
        await page.waitForTimeout(600);
        await centre(page, president);
        await page.waitForTimeout(2500);
        const vacant = seen(page.getByRole('heading', { name: 'Quartermaster', exact: true }));
        await centre(page, vacant);
        await page.waitForTimeout(2500);
      });
    });
  });
});
