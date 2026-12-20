import { expect, test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, choose, prepare, recordShots, settle, tap } from '../../lib/recorder';
import {
  BACKUP,
  CARD_END,
  DIGEST,
  FOOTERS,
  IDENTIFIED,
  MINUTES,
  OLD_SUBJECT,
  PHONE,
  REMINDER,
  SECRETARY_PERMISSIONS,
  SIGNED,
  byType,
  caretAfter,
  caretBefore,
  mock,
  state,
  type,
} from './templates';

/**
 * Secretary & Administrative Officer, Chapter 6 — "Email Templates: finding
 * things, signing them, and closing them", on a landscape tablet.
 *
 * The list holds all 101 shipped templates in their ten groups. A search
 * opens every group; Meetings & Minutes and Elections & Voting are opened.
 * Open Action Items Digest is switched off after the confirmation (asserted:
 * PUT {is_active: false}) and the Off filter lists it. Password Reset reads
 * Always sent, with its switch disabled.
 *
 * Minutes Ready for Review gets a closing line signed with
 * {{secretary_name}} / {{secretary_title}} from the officer palette. The
 * preview (asserted: the draft it was sent) shows the officeholder, the save
 * is asserted as one html_body PUT, and Send Test to Me as its POST. The
 * Officers tab shows the Secretary auto-detected from positions.
 *
 * Footers: the three seeded footers; Official notice drops its phone
 * (asserted: the whole library PUT); deleting Public is asked about and kept
 * (asserted: nothing sent). Back on the template, Closes with is set to
 * Official notice and the department identifier pair is inserted from
 * Available Variables (asserted: the PUT carries both). Event Reminder loads
 * its pre-redesign wording from Previous version (asserted: subject, HTML and
 * text equal the backup's restored_* fields); Reset is opened and cancelled.
 *
 * Every page GET this capture makes is answered here: templates, footers,
 * the light/dark appearance (auto, the default), officers, backups, previews, users, the organization profile and the
 * email link-domain check. email_template.py and officer.py have no alias
 * generator, so every body is snake_case. The preview is the server's job;
 * the mock renders the shipped shell with DEFAULT_CSS's rules, substituting
 * the organization, the officeholders, the resolved footer and the sample
 * values, as the preview endpoint does.
 *
 * The Secretary position lacks settings.manage, which every endpoint here and
 * the route itself require, so the sign-in adds it to the position's own
 * permissions; the narration says who grants it. Names, addresses
 * (example.com, example.org, .invalid), phone numbers (555-01xx) and the FDID
 * are invented.
 */

const SCREEN = { width: 1180, height: 820 };

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 07-secretary-08-email-templates', async ({ page }) => {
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
  // settings.manage: Email Templates, its footers and officers all require
  // it, and the Secretary position does not carry it.
  await signIn(page, { permissions: [...SECRETARY_PERMISSIONS, 'settings.manage'] });
  await mock(page);
  await page.goto('/communications/email-templates');

  const main = page.getByRole('main');
  const sections = page.getByRole('navigation', { name: 'Email settings sections' });
  const filter = main.getByRole('textbox', { name: 'Filter templates' });
  const list = main
    .locator('div.card')
    .filter({ has: page.getByRole('textbox', { name: 'Filter templates' }) })
    .last();
  const row = (name: string) => list.getByRole('button', { name: new RegExp(`^${name.replace(/[()]/g, '\\$&')}`) });
  const group = (label: string) => list.getByRole('button', { name: new RegExp(`^${label}`, 'i') });
  const html = main.locator('#template-html');
  const save = main.getByRole('button', { name: 'Save', exact: true });
  const editTab = main.getByRole('button', { name: 'Edit', exact: true });
  const previewTab = main.getByRole('button', { name: 'Preview', exact: true });
  const email = page.frameLocator('iframe[title="Email template preview"]');
  const lastPreview = (id: string) => [...state.previews].reverse().find((p) => p.id === id)?.body;
  // Toasts sit over the section bar. One stays while the pointer rests on it,
  // so move the pointer away, let them all go, then bring the bar into view.
  const clearToasts = async () => {
    await page.mouse.move(SCREEN.width / 2, SCREEN.height * 0.75);
    await expect(page.locator('[data-rht-toaster] [role="status"]')).toHaveCount(0, {
      timeout: 15_000,
    });
  };
  const toSection = async (name: string) => {
    await clearToasts();
    await sections.evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    await page.waitForTimeout(800);
    await tap(page, sections.getByRole('button', { name, exact: true }));
  };
  const chip = (name: string) => main.getByRole('button', { name: `{{${name}}}`, exact: true });

  await row('Welcome Email').waitFor({ timeout: 15_000 });
  await settle(page);
  // Start with every group closed, so the list opens on its ten headings.
  const open = list.locator('button[aria-expanded="true"]');
  while ((await open.count()) > 0) await open.first().click();
  await expect(list.locator('button[aria-expanded="false"]')).toHaveCount(10);
  await page.evaluate(() => window.scrollTo(0, 0));
  await settle(page);

  await recordShots(page, '07-secretary-08-email-templates', async (shot) => {
    // ── Finding a template ──
    await shot('list', async () => {
      await expect(main.getByRole('heading', { name: 'Email Templates', level: 1 })).toBeVisible();
      for (const [label, count] of [
        ['Members & Accounts', 5],
        ['Prospective Members', 15],
        ['Events & Scheduling', 13],
        ['Training & Certifications', 29],
        ['Meetings & Minutes', 8],
        ['Elections & Voting', 10],
        ['Inventory & Property', 3],
        ['Performance Evaluations', 7],
        ['Suggestion Boxes', 1],
        ['Department Store', 10],
      ] as const) {
        await expect(group(label)).toHaveText(new RegExp(`${count}$`));
      }
      await expect(group('Other')).toHaveCount(0);
      await centre(page, group('Meetings & Minutes'));
      await page.waitForTimeout(1500);
    });

    await shot('search', async () => {
      await type(page, filter, 'reminder');
      await expect(row('Event Reminder')).toBeVisible();
      await expect(row('Shift Reminder')).toBeVisible();
      await expect(row('Action Item Reminder (Minutes)')).toBeVisible();
      await expect(list.locator('button[aria-expanded="false"]')).toHaveCount(0);
      await page.waitForTimeout(2200);
      await filter.fill('');
      await expect(list.locator('button[aria-expanded="false"]')).toHaveCount(10);
    });

    await shot('groups', async () => {
      await tap(page, group('Meetings & Minutes'));
      await expect(row('Minutes Ready for Review')).toBeVisible();
      await expect(row('Open Action Items Digest')).toBeVisible();
      await page.waitForTimeout(900);
      await tap(page, group('Elections & Voting'));
      await expect(row('Nominations Open')).toBeVisible();
      await expect(row('Pre-Meeting Package')).toBeVisible();
      await centre(page, group('Elections & Voting'));
    });

    // ── Off means off ──
    const toggleOff = main.getByRole('button', { name: 'Switch this email off' });
    await shot('off', async () => {
      await tap(page, row('Open Action Items Digest'));
      await expect(main.locator('#template-subject')).toHaveValue(DIGEST.subject);
      await centre(page, toggleOff);
      await expect(toggleOff.locator('xpath=..').getByText('Active', { exact: true })).toBeVisible();
      await tap(page, toggleOff);
      const ask = page.getByRole('dialog', { name: 'Switch this email off?' });
      await expect(ask).toContainText('Open Action Items Digest will not be sent to anyone');
      await page.waitForTimeout(1200);
      await tap(page, ask.getByRole('button', { name: 'Switch off' }));
      await expect.poll(() => state.puts.length).toBe(1);
      expect(state.puts[0]).toEqual({ id: DIGEST.id, body: { is_active: false } });
      await expect(main.getByText('Off — not sent', { exact: true })).toBeVisible();
      await page.waitForTimeout(800);
      await tap(page, list.getByRole('button', { name: 'Off', exact: true }));
      await expect(row('Open Action Items Digest')).toContainText('Off');
      await expect(list.locator('button[aria-expanded]')).toHaveCount(1);
      await centre(page, list);
    });

    await shot('always', async () => {
      await tap(page, list.getByRole('button', { name: 'All', exact: true }));
      await tap(page, group('Members & Accounts'));
      await tap(page, row('Password Reset'));
      await expect(main.locator('#template-subject')).toHaveValue(byType('password_reset').subject);
      const status = main.getByText('Always sent', { exact: true });
      await centre(page, status);
      await expect(toggleOff).toBeDisabled();
    });

    // ── Signing them ──
    await shot('signature', async () => {
      await tap(page, row('Minutes Ready for Review'));
      await expect(main.locator('#template-subject')).toHaveValue(MINUTES.subject);
      await centre(page, html);
      await caretBefore(html, CARD_END);
      await html.pressSequentially('\n        <p>Regards,<br />', { delay: 30 });
      const officers = main.getByRole('button', { name: /^Officer Signature Variables \(52\)/ });
      await tap(page, officers);
      await tap(page, chip('secretary_name'));
      await page.waitForTimeout(300);
      await caretAfter(html, '{{secretary_name}}');
      await html.pressSequentially('<br />', { delay: 30 });
      await tap(page, chip('secretary_title'));
      await page.waitForTimeout(300);
      await caretAfter(html, '{{secretary_title}}');
      await html.pressSequentially('</p>', { delay: 30 });
      await expect(html).toHaveValue(SIGNED);
      await centre(page, html);
    });

    await shot('preview', async () => {
      await clearToasts();
      await tap(page, previewTab);
      await expect(main.getByText('Unsaved', { exact: true })).toBeVisible();
      await expect(email.getByText('Alex Tester')).toBeVisible();
      expect(lastPreview(MINUTES.id)).toEqual({
        context: {},
        subject: MINUTES.subject,
        html_body: SIGNED,
        text_body: MINUTES.text_body,
        footer_key: '',
        header_accent: MINUTES.header_accent,
        status_chip: MINUTES.status_chip,
        layout: MINUTES.layout,
      });
      const signed = email.locator('p', { hasText: 'Regards,' });
      await expect(signed).toContainText('Alex Tester');
      await expect(signed).toContainText('Secretary');
      await centre(page, main.locator('iframe[title="Email template preview"]'));
      await signed.evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'center' }));
      await page.waitForTimeout(1500);
      await clearToasts();
      await tap(page, save);
      await expect.poll(() => state.puts.length).toBe(2);
      expect(state.puts[1]).toEqual({ id: MINUTES.id, body: { html_body: SIGNED } });
      await expect(page.getByText('Template saved').last()).toBeVisible();
      const sendTest = main.getByRole('button', { name: 'Send Test to Me' });
      await expect(sendTest).toBeEnabled();
      await tap(page, sendTest);
      await expect.poll(() => state.tests.length).toBe(1);
      expect(state.tests[0]).toEqual({ to_email: '', template_id: MINUTES.id });
      await expect(page.getByText('Test email sent to your inbox')).toBeVisible();
    });

    await shot('officers', async () => {
      await toSection('Officers');
      await main.getByRole('heading', { name: 'Department Officers', level: 2 }).waitFor();
      const office = (label: string) =>
        main
          .locator('div.card')
          .filter({ has: page.getByRole('heading', { name: label, level: 4, exact: true }) })
          .last();
      await expect(office('Secretary')).toContainText('Auto-detected');
      await expect(office('Secretary')).toContainText('Alex Tester — Secretary');
      await expect(office('Chief')).toContainText('Pat Morgan');
      await expect(office('Vice President')).toContainText('Vacant');
      await expect(office('Vice President')).toContainText('No holder');
      await centre(page, office('Secretary'));
    });

    // ── Footers ──
    const footerCard = (i: number) =>
      main
        .locator(`#footer-${i}-name`)
        .locator('xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " card ")][1]');
    await shot('footers', async () => {
      await toSection('Footers');
      await main.getByRole('heading', { name: 'Footers', level: 2 }).waitFor();
      await expect(main.locator('#footer-0-name')).toHaveValue('Internal — members');
      await expect(main.locator('#footer-1-name')).toHaveValue('Public — outside the department');
      await expect(main.locator('#footer-2-name')).toHaveValue('Official notice — on the record');
      await expect(footerCard(0).getByText('Default', { exact: true })).toBeVisible();
      await centre(page, footerCard(0));
      await page.waitForTimeout(2200);
      await expect(footerCard(1).getByRole('checkbox', { name: /^Mailing address/ })).toBeChecked();
      await centre(page, footerCard(1));
      await page.waitForTimeout(2600);
      await centre(page, footerCard(2));
    });

    await shot('contact', async () => {
      const phone = footerCard(2).getByRole('checkbox', { name: /^Phone/ });
      await centre(page, phone);
      await tap(page, phone);
      await expect(phone).not.toBeChecked();
      await page.waitForTimeout(900);
      const card = main.getByRole('heading', { name: 'Department contact details' });
      await centre(page, card);
      await expect(main.getByLabel('Phone', { exact: true })).toHaveValue(PHONE);
      await page.waitForTimeout(1800);
      await clearToasts();
      await tap(page, save);
      await expect.poll(() => state.footerPuts.length).toBe(1);
      expect(state.footerPuts[0]).toEqual({
        default_key: 'internal',
        footers: [FOOTERS[0], FOOTERS[1], { ...FOOTERS[2], show_phone: false, show_contact: true }],
      });
      await expect(page.getByText('Footers saved')).toBeVisible();
    });

    await shot('usage', async () => {
      const used = footerCard(1).getByText('12 templates close with this footer.');
      await centre(page, used);
      await expect(footerCard(0)).toContainText('84 templates close with this footer.');
      await expect(footerCard(2)).toContainText('5 templates close with this footer.');
      await page.waitForTimeout(900);
      await tap(page, main.getByRole('button', { name: 'Delete footer Public — outside the department' }));
      const ask = page.getByRole('dialog', { name: 'Delete this footer?' });
      await expect(ask).toContainText(
        '12 templates currently close with it; they will fall back to the default footer.'
      );
      await page.waitForTimeout(2200);
      await tap(page, ask.getByRole('button', { name: 'Keep it' }));
      await ask.waitFor({ state: 'detached' });
      await expect(main.locator('#footer-1-name')).toHaveValue('Public — outside the department');
      expect(state.footerPuts).toHaveLength(1);
    });

    const footerSelect = main.locator('#template-footer');
    await shot('pick', async () => {
      await toSection('Templates');
      await clearToasts();
      await tap(page, editTab);
      await expect(footerSelect).toHaveValue('');
      await expect(footerSelect.locator('option').first()).toHaveText('Department default — Internal — members');
      await centre(page, footerSelect);
      await choose(page, footerSelect, 'official');
      await expect(main.locator('#footer-hint')).toHaveText(FOOTERS[2]?.description ?? '');
      await page.waitForTimeout(1500);
      await clearToasts();
      await tap(page, previewTab);
      const closing = email.locator('.footer');
      await expect(closing).toContainText('This is an official department notice from Oakville Fire Department.');
      await expect(closing).not.toContainText(PHONE);
      expect(lastPreview(MINUTES.id)?.footer_key).toBe('official');
      await centre(page, main.locator('iframe[title="Email template preview"]'));
      await closing.evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    });

    // ── Nine more things you can put in an email ──
    await shot('identifier', async () => {
      await clearToasts();
      await tap(page, editTab);
      const variables = main.getByRole('button', { name: /^Available Variables \(23\)/ });
      await tap(page, variables);
      await expect(chip('organization_tax_id')).toBeVisible();
      await expect(chip('organization_county')).toBeVisible();
      await expect(chip('organization_founded_year')).toBeVisible();
      await centre(page, chip('organization_identifier_label'));
      await page.waitForTimeout(1200);
      await caretBefore(html, `</p>${CARD_END}`);
      await html.pressSequentially('<br />', { delay: 30 });
      await tap(page, chip('organization_identifier_label'));
      await page.waitForTimeout(300);
      await caretAfter(html, '{{organization_identifier_label}}');
      await html.pressSequentially(' ', { delay: 30 });
      await tap(page, chip('organization_identifier'));
      await page.waitForTimeout(300);
      await caretAfter(html, '{{organization_identifier}}');
      await expect(html).toHaveValue(IDENTIFIED);
      await clearToasts();
      await tap(page, previewTab);
      const signed = email.locator('p', { hasText: 'Regards,' });
      await expect(signed).toContainText('FDID 27104');
      await centre(page, main.locator('iframe[title="Email template preview"]'));
      await signed.evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'center' }));
      await page.waitForTimeout(1200);
      await clearToasts();
      await tap(page, save);
      await expect.poll(() => state.puts.length).toBe(3);
      expect(state.puts[2]).toEqual({ id: MINUTES.id, body: { html_body: IDENTIFIED, footer_key: 'official' } });
      await expect(page.getByText('Template saved').last()).toBeVisible();
    });

    // ── Your emails look different now ──
    await shot('previous', async () => {
      await clearToasts();
      await tap(page, editTab);
      // The group may already be open from earlier in the walkthrough, and a
      // tap would close it.
      const events = group('Events & Scheduling');
      if ((await events.getAttribute('aria-expanded')) !== 'true') await tap(page, events);
      // Let the group finish opening before reaching into it.
      await page.waitForTimeout(600);
      await centre(page, row('Event Reminder'));
      await page.waitForTimeout(800);
      await tap(page, row('Event Reminder'));
      await expect(main.locator('#template-subject')).toHaveValue(REMINDER.subject);
      const panel = main.getByRole('region', { name: 'Previous version (before the redesign)' });
      await panel.waitFor();
      await expect(panel).toContainText(OLD_SUBJECT);
      await centre(page, panel);
      await page.waitForTimeout(1500);
      await tap(page, panel.getByRole('button', { name: 'Load this wording' }));
      await expect(page.getByText('Loaded into the editor. Check the preview, then Save to keep it.')).toBeVisible();
      await expect(main.locator('#template-subject')).toHaveValue(OLD_SUBJECT);
      await clearToasts();
      await tap(page, previewTab);
      await expect(email.getByText('Doors open fifteen minutes early', { exact: false })).toBeVisible();
      await centre(page, main.locator('iframe[title="Email template preview"]'));
      await page.waitForTimeout(1500);
      await clearToasts();
      await tap(page, save);
      await expect.poll(() => state.puts.length).toBe(4);
      expect(state.puts[3]).toEqual({
        id: REMINDER.id,
        body: {
          subject: BACKUP.restored_subject,
          html_body: BACKUP.restored_html_body,
          text_body: BACKUP.restored_text_body,
        },
      });
      await expect(page.getByText('Template saved').last()).toBeVisible();
    });

    await shot('reset', async () => {
      await clearToasts();
      await tap(page, editTab);
      const reset = main.getByRole('button', { name: 'Reset', exact: true });
      await centre(page, reset);
      await tap(page, reset);
      const ask = page.getByRole('dialog', { name: 'Reset to Default' });
      await expect(ask).toContainText('You cannot undo this.');
      await page.waitForTimeout(2200);
      await tap(page, ask.getByRole('button', { name: 'Cancel', exact: true }));
      await ask.waitFor({ state: 'detached' });
      expect(state.resets).toEqual([]);
      const edited = row('Event Reminder');
      await expect(edited).toContainText('Edited · sent 388 times');
      await expect(row('Shift Reminder')).toContainText('Default · sent 1,204 times');
      await centre(page, edited);
    });
  });
});
