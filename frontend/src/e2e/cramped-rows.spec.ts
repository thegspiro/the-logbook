/**
 * Rows that kept everything on one line at the cost of the text in them.
 *
 * Each put a name or a field beside controls that cannot shrink, so on a phone
 * (or, for the ID card options, a tablet with the side navigation open) the
 * text was the part that gave way: a word to a line, a name cut to a few
 * letters, or a button past the edge of its card. jsdom does no layout, so
 * these are measured in a browser.
 */

import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { json, signIn } from './helpers';

const PHONE = { width: 390, height: 844 };
const TABLET = { width: 820, height: 1180 };
const LAPTOP = { width: 1366, height: 768 };

const box = async (locator: Locator) => {
  await expect(locator).toBeVisible();
  const found = await locator.boundingBox();
  if (!found) throw new Error('nothing drawn to measure');
  return found;
};

/** How many lines an element's text is drawn on. */
const lineCount = async (locator: Locator): Promise<number> => {
  await expect(locator).toBeVisible();
  return locator.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
  });
};

/** How far a select's chosen option is wider than the room it is drawn in. */
const selectShortfall = async (select: Locator, optionText: string): Promise<number> => {
  await expect(select).toBeVisible();
  return select.evaluate((el: HTMLSelectElement, text) => {
    const style = getComputedStyle(el);
    const probe = document.createElement('span');
    probe.style.font = style.font;
    probe.style.whiteSpace = 'nowrap';
    probe.style.position = 'absolute';
    probe.textContent = text;
    document.body.append(probe);
    const needed = probe.getBoundingClientRect().width;
    probe.remove();
    return needed - (el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight));
  }, optionText);
};

const overlaps = (
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }
) => a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1;

const enableModules = (page: Page, modules: string[]) =>
  page.route('**/api/v1/organization/modules', (route) =>
    route.fulfill(json({ configured: true, enabled_modules: modules, module_settings: {} }))
  );

test.describe('Rows on a phone', () => {
  test.use({ viewport: PHONE });

  test('Email footers: the name and description take the width of the card', async ({ page }) => {
    await signIn(page, { permissions: ['settings.manage', 'notifications.manage'] });
    await page.goto('/communications/email-templates?tab=footers');
    const name = page.getByRole('textbox', { name: 'Footer name' }).nth(1);
    await name.scrollIntoViewIfNeeded();
    const line = await box(page.getByRole('textbox', { name: 'Footer line 1' }).nth(1));
    expect((await box(name)).width).toBeGreaterThan(line.width);
    expect((await box(page.getByRole('textbox', { name: 'Footer description' }).nth(1))).width).toBeGreaterThan(
      line.width
    );
  });

  test('Skill sheet builder: a section name can be read', async ({ page }) => {
    await signIn(page, { permissions: ['training.manage'] });
    await page.goto('/training/skills-testing/templates/new');
    const name = page.getByRole('textbox', { name: 'Section name' });
    await name.fill('Donning and Doffing Checks');
    expect((await box(name)).width).toBeGreaterThan(200);
    expect(await name.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  });

  test('Equipment check templates: the name and counts have the row', async ({ page }) => {
    await signIn(page, { permissions: ['inventory.check_manage'] });
    await enableModules(page, ['inventory', 'scheduling']);
    await page.route('**/api/v1/equipment-checks/templates**', (route) =>
      route.fulfill(
        json([
          {
            id: 'tmpl-1',
            organizationId: 'org-1',
            name: 'Engine 1 Daily Check',
            description: 'Checked by the oncoming crew.',
            checkTiming: 'start_of_shift',
            templateType: 'equipment',
            apparatusType: 'engine',
            assignedPositions: ['driver', 'officer'],
            isActive: true,
            sortOrder: 0,
            compartments: [],
          },
        ])
      )
    );
    await page.goto('/inventory/admin/checklists');
    const name = page.getByText('Engine 1 Daily Check', { exact: true });
    await name.scrollIntoViewIfNeeded();
    expect(await lineCount(name)).toBe(1);
    expect(await name.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    // One line of small text, beside its icon, is 16px tall.
    expect((await box(page.getByText(/0 compartments, 0 items/))).height).toBeLessThan(24);
  });

  test('Share Form: the Public Access switch keeps its shape', async ({ page }) => {
    await signIn(page, { permissions: ['forms.manage'] });
    await page.route(/\/api\/v1\/forms\/?(\?.*)?$/, (route) =>
      route.fulfill(
        json({
          forms: [
            {
              id: 'form-1',
              organization_id: 'org-1',
              name: 'Station Tour Request',
              description: 'Bring a class to see the station.',
              category: 'operations',
              status: 'published',
              allow_multiple_submissions: true,
              require_authentication: true,
              notify_on_submission: true,
              is_public: true,
              allow_embed: false,
              public_slug: 'station-tour',
              version: 1,
              is_template: false,
              field_count: 3,
              submission_count: 0,
              created_at: '2026-09-01T15:00:00Z',
              updated_at: '2026-09-01T15:00:00Z',
              published_at: '2026-09-01T15:00:00Z',
            },
          ],
          total: 1,
        })
      )
    );
    await page.goto('/forms');
    await page
      .getByRole('button', { name: /^Share/ })
      .first()
      .click();
    expect((await box(page.getByRole('button', { name: 'Disable public access' }))).width).toBe(44);
  });

  for (const panel of ['Put away', 'Check contents']) {
    test(`Storage Areas, ${panel}: the Camera button stays inside the card`, async ({ page }) => {
      await signIn(page, { permissions: ['inventory.view', 'inventory.manage'] });
      await page.goto('/inventory/storage-areas');
      await page.getByRole('button', { name: panel }).click();
      const card = page.locator('.card-secondary').filter({ has: page.getByRole('heading', { name: panel }) });
      const cardBox = await box(card);
      // The button shrinks before it leaves the card, taking its icon with it.
      const camera = card.getByRole('button', { name: 'Camera' });
      const cameraBox = await box(camera);
      expect(cameraBox.x + cameraBox.width).toBeLessThanOrEqual(cardBox.x + cardBox.width - 12);
      expect(await camera.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      expect((await box(camera.locator('svg'))).width, 'the camera icon is squashed').toBe(14);
      expect((await box(card.getByRole('textbox'))).width).toBeGreaterThan(200);
    });
  }

  test('Pipeline stages: the name and its labels stay clear of the buttons', async ({ page }) => {
    await signIn(page, { permissions: ['prospective_members.manage'], prospectiveMembers: true });
    await page.route('**/api/v1/prospective-members/pipelines/pipe-1', (route) =>
      route.fulfill(
        json({
          id: 'pipe-1',
          organization_id: 'org-1',
          name: 'Volunteer Firefighter Recruitment',
          description: null,
          is_template: false,
          is_default: true,
          is_active: true,
          auto_transfer_on_approval: true,
          inactivity_config: null,
          conversion_config: {
            operational: { member_status: 'active', role_ids: [] },
            administrative: { member_status: 'active', role_ids: [] },
          },
          public_status_enabled: false,
          public_show_future_stages: false,
          report_stage_groups: null,
          created_by: null,
          created_at: '2026-01-10T12:00:00Z',
          updated_at: '2026-01-10T12:00:00Z',
          prospect_count: 12,
          steps: [
            {
              id: 'step-1',
              pipeline_id: 'pipe-1',
              name: 'Background check',
              description: 'The county returns this in about two weeks.',
              step_type: 'checkbox',
              action_type: null,
              is_first_step: true,
              is_final_step: false,
              sort_order: 0,
              email_template_id: null,
              required: true,
              config: null,
              inactivity_timeout_days: null,
              notify_prospect_on_completion: true,
              public_visible: false,
              created_at: '2026-01-10T12:00:00Z',
              updated_at: '2026-01-10T12:00:00Z',
            },
          ],
        })
      )
    );
    await page.goto('/prospective-members/settings');
    await page.getByText('Volunteer Firefighter Recruitment', { exact: true }).click();
    const row = page.locator('.drop-surface').filter({ hasText: 'Background check' });
    await row.scrollIntoViewIfNeeded();
    const name = row.getByText('Background check', { exact: true });
    expect(await name.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);

    const rowBox = await box(row);
    const buttons = await Promise.all((await row.getByRole('button').all()).map(box));
    for (const label of ['Background check', 'Required', 'Notify', 'Hidden']) {
      const labelBox = await box(row.getByText(label, { exact: true }));
      expect(labelBox.x + labelBox.width, `${label} runs out of the row`).toBeLessThanOrEqual(rowBox.x + rowBox.width);
      for (const button of buttons) expect(overlaps(labelBox, button), `${label} is under a button`).toBe(false);
    }
  });

  for (const [where, path, api] of [
    ['Training', '/training/admin?page=records&tab=waiver-report', '**/api/v1/training/waivers/requests/report?**'],
    ['Meeting', '/minutes/attendance/waiver-report', '**/api/v1/meetings/waiver-requests/report?**'],
  ] as const) {
    test(`${where} waiver report: a Chief override leaves the row its width`, async ({ page }) => {
      await signIn(page, { permissions: ['training.manage', 'training.view', 'meetings.manage', 'meetings.view'] });
      await enableModules(page, ['training', 'minutes']);
      await page.route(api, (route) =>
        route.fulfill(
          json({
            items: [
              {
                id: 'waiver-1',
                user_id: 'user-riley',
                member_name: 'Riley Okafor',
                event_title: 'Ladder Operations Drill',
                event_start: '2026-12-22T23:00:00Z',
                session_date: '2026-12-22',
                status: 'approved',
                chief_override: true,
                submitted_at: '2026-12-10T15:00:00Z',
                decided_at: '2026-12-11T15:00:00Z',
                decided_by_name: 'Morgan Ellis',
              },
            ],
            total: 1,
            skip: 0,
            limit: 50,
          })
        )
      );
      await page.goto(path);
      const row = page.getByRole('listitem').filter({ hasText: 'Riley Okafor' });
      await row.scrollIntoViewIfNeeded();
      const session = await box(row.getByText(/^Ladder Operations Drill/));
      expect(session.width).toBeGreaterThan((await box(row)).width * 0.8);
      const badge = await box(row.getByText('Approved (Chief override)', { exact: true }));
      expect(badge.y).toBeGreaterThan(session.y + session.height - 1);
    });
  }

  test('Start from a standard: a requirement is not squeezed by its duty box', async ({ page }) => {
    await signIn(page, { permissions: ['medical_screening.view', 'medical_screening.manage'] });
    await enableModules(page, ['medical_screening']);
    await page.route('**/api/v1/medical-screening/standards', (route) =>
      route.fulfill(
        json([
          {
            key: 'nfpa_1582',
            name: 'NFPA 1582 annual medical evaluation',
            reference: 'NFPA 1582',
            note: 'Check against your edition.',
            components: [
              {
                key: 'nfpa1582.hearing',
                name: 'Hearing (audiometry)',
                screening_type: 'vision_hearing',
                description: 'Hearing thresholds in each ear at the frequencies the standard lists.',
                frequency_months: 12,
                adopted_requirement_id: null,
              },
            ],
          },
        ])
      )
    );
    await page.goto('/medical-screening');
    await page.getByRole('button', { name: 'Start from a standard' }).click();
    const row = page.getByRole('dialog').getByRole('listitem');
    expect(await lineCount(row.getByText('Hearing (audiometry)', { exact: true }))).toBe(1);
    expect(await lineCount(row.getByText(/^Hearing thresholds/))).toBeLessThanOrEqual(3);
    const pick = await box(row.locator('label').first());
    expect((await box(row.getByText('Required for duty', { exact: true }))).y).toBeGreaterThan(
      pick.y + pick.height - 1
    );
  });
});

const ROSTER_WIDTHS = [
  { name: 'phone', size: PHONE },
  { name: 'tablet', size: TABLET },
  { name: 'laptop', size: LAPTOP },
];

for (const { name, size } of ROSTER_WIDTHS) {
  test(`Member roster on a ${name}: each filter shows its whole choice`, async ({ page }) => {
    await page.setViewportSize(size);
    await signIn(page);
    await page.goto('/members');
    for (const [label, text] of [
      ['Filter by status', 'All Statuses'],
      ['Filter by member class', 'All Classes'],
      ['Filter by membership status', 'All Membership Statuses'],
    ] as const) {
      const short = await selectShortfall(page.getByRole('combobox', { name: label, exact: true }), text);
      expect(short, `"${text}" is cut`).toBeLessThanOrEqual(0);
    }
  });
}

test.describe('ID card options', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, { permissions: ['members.manage_id_cards'] });
    await page.route('**/api/v1/labels/preview', (route) =>
      route.fulfill(json({ items: [{ name: 'Laura Adams', barcode_value: 'MB-1', subtitle: null }] }))
    );
    await page.route('**/api/v1/member-id-cards/layout', (route) =>
      route.fulfill(json({ orientation: 'landscape', sides: 'both', symbology: 'code128', certifications: false }))
    );
    await page.route('**/api/v1/member-badges/settings', (route) => route.fulfill(json({ accept_legacy: false })));
  });

  test('each choice has room for its hint on a tablet with the side navigation open', async ({ page }) => {
    await page.setViewportSize(TABLET);
    await page.goto('/members/print-id-cards?ids=u1');
    const group = page.getByRole('group', { name: 'Orientation' });
    expect((await box(group)).width).toBeGreaterThan(200);
  });

  test('the three groups still sit side by side on a laptop', async ({ page }) => {
    await page.setViewportSize(LAPTOP);
    await page.goto('/members/print-id-cards?ids=u1');
    const first = await box(page.getByRole('group', { name: 'Orientation' }));
    const last = await box(page.getByRole('group', { name: 'Code' }));
    expect(last.y).toBe(first.y);
  });
});
