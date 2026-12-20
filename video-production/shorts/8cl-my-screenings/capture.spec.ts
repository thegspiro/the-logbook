import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
  ZONE,
  centre,
  dayKey,
  offCamera,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8CL — "How Much Members See of Their Screenings", on a phone, cutting
 * between a medical officer (medical_screening.view and .manage) and an
 * ordinary member with no medical-screening permission.
 *
 * The officer's Info Page tab opens with What members see about their own
 * screenings on its default, Requirements and due dates (`standing`). The
 * member's Physicals page then shows Your physicals as `list_mine` builds it
 * under `standing`: the duty line (the Annual Physical is Required for duty
 * and up to date, so "You are cleared for duty."), each requirement with its
 * due date and Set date / Mark done, and no record or result.
 *
 * The officer chooses Full record and saves; the capture asserts one PUT
 * /medical-screening/settings with exactly {member_view: "full"} and the
 * toast "Saved what members see". The member's page then also reads GET
 * /medical-screening/my/records (asserted) and shows Your records. Then
 * Determination only is saved (asserted {member_view: "determination"}),
 * and the member's box holds only the duty line: no requirement, no Set date
 * or Mark done, and no request to my/records. The last cut is the setting's
 * own sentence that it never shows one member anything about another.
 *
 * The mocked server follows the backend: my/screenings sends no items under
 * `determination` (`ScreeningSelfService.list_mine`), and my/records answers
 * 403 unless the view is `full` (`list_my_records`). The record and its
 * result are invented. Every GET the signIn fixtures' catch-all answers with
 * `{}` is recorded and fails the capture.
 */

type View = 'determination' | 'standing' | 'full';

const OFFICER_PERMISSIONS = [...TEST_USER.permissions, 'medical_screening.view', 'medical_screening.manage'];
const MEMBER = { ...TEST_USER, id: 'member-jordan', first_name: 'Jordan', last_name: 'Reyes' };
const STAMP = zoned(zoneDay(-120), 10, 0).toISOString();

const PHYSICAL = 'req-annual-physical';
const DRUG = 'req-drug-screening';
const PHYSICAL_DONE = dayKey(zoneDay(-120));
const PHYSICAL_DUE = dayKey(zoneDay(245));
const DRUG_DONE = dayKey(zoneDay(-40));
const DRUG_DUE = dayKey(zoneDay(325));

const CLEARED = 'You are cleared for duty.';
const NEVER_ANOTHER =
  "Applies to each member's dashboard and physicals page. It never shows one member anything about another.";

/** formatCalendarDate's output, so the on-screen text is asserted exactly. */
const calendar = (key: string) =>
  new Date(`${key}T00:00:00Z`).toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

/** The department's physicals page, invented. */
const INFO_PAGE = {
  is_configured: true,
  office_name: 'Oakville Occupational Health',
  address_line1: '200 Example Avenue',
  address_line2: null,
  city: 'Oakville',
  state: 'IL',
  zip_code: '60000',
  phone: '(555) 555-0142',
  email: 'clinic@example.org',
  hours: 'Mon–Fri 7:30 AM – 3:30 PM',
  scheduling_instructions: 'Call the clinic to book, then add the date under Your physicals.',
  preparation_instructions: 'Bring photo ID and the questionnaire from Forms.',
  general_information: null,
  faq_entries: [],
  content_format: 'text',
  updated_at: '2026-12-01T12:00:00Z',
  documents: [],
  documents_folder_id: null,
  admin_hours_category_id: null,
};

const state = {
  who: 'officer' as 'officer' | 'member',
  view: 'standing' as View,
  puts: [] as unknown[],
  recordReads: 0,
  unmocked: new Set<string>(),
};

/** MyScreenings as `ScreeningSelfService.list_mine` shapes it for each view. */
function mine() {
  const items =
    state.view === 'determination'
      ? []
      : [
          {
            requirement_id: PHYSICAL,
            requirement_name: 'Annual Physical',
            is_compliant: true,
            expiring_soon: false,
            due_date: PHYSICAL_DUE,
            in_grace_period: false,
            last_done: PHYSICAL_DONE,
            self_recorded: false,
            appointment: null,
          },
          {
            requirement_id: DRUG,
            requirement_name: 'Drug Screening',
            is_compliant: true,
            expiring_soon: false,
            due_date: DRUG_DUE,
            in_grace_period: false,
            last_done: DRUG_DONE,
            self_recorded: false,
            appointment: null,
          },
        ];
  return { member_view: state.view, duty_clearance: 'cleared', items, claims_admin_hours: false };
}

/** The member's own records, as `list_my_records` returns them (narrative included). */
function record(id: string, requirement: string, name: string, done: string, due: string, extra: object) {
  return {
    id,
    organization_id: 'org-1',
    requirement_id: requirement,
    user_id: MEMBER.id,
    prospect_id: null,
    screening_type: 'physical_exam',
    status: 'passed',
    scheduled_date: null,
    scheduled_time: null,
    completed_date: done,
    expiration_date: due,
    provider_name: 'Oakville Occupational Health',
    result_summary: null,
    result_data: null,
    reviewed_by: null,
    reviewed_at: null,
    self_recorded: false,
    notes: null,
    user_name: 'Jordan Reyes',
    prospect_name: null,
    reviewer_name: null,
    requirement_name: name,
    created_at: STAMP,
    updated_at: STAMP,
    ...extra,
  };
}
const RECORDS = [
  record('rec-physical', PHYSICAL, 'Annual Physical', PHYSICAL_DONE, PHYSICAL_DUE, {
    result_summary: 'Fit for full duty. No restrictions.',
    notes: 'Bring the updated questionnaire next year.',
  }),
  record('rec-drug', DRUG, 'Drug Screening', DRUG_DONE, DRUG_DUE, { screening_type: 'drug_screening' }),
];

async function mock(page: Page) {
  await page.route('**/api/v1/auth/me', (route) =>
    json(route, state.who === 'officer' ? { ...TEST_USER, permissions: OFFICER_PERMISSIONS } : MEMBER)
  );
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, {
      configured: true,
      enabled_modules: ['events', 'scheduling', 'training', 'medical_screening'],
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
  await page.route('**/api/v1/admin-hours/categories**', (route) => json(route, []));
  await page.route('**/api/v1/medical-screening/requirements**', (route) => json(route, []));
  await page.route('**/api/v1/medical-screening/records**', (route) => json(route, []));
  await page.route('**/api/v1/medical-screening/expiring**', (route) => json(route, []));
  await page.route('**/api/v1/medical-screening/info', (route) => json(route, INFO_PAGE));
  await page.route('**/api/v1/medical-screening/my/screenings', (route) => json(route, mine()));
  await page.route('**/api/v1/medical-screening/my/records', (route) => {
    state.recordReads += 1;
    if (state.view !== 'full') {
      return json(route, { detail: 'Your department does not show members their screening records.' }, 403);
    }
    return json(route, RECORDS);
  });
  await page.route('**/api/v1/medical-screening/settings', (route) => {
    const req = route.request();
    if (req.method() === 'GET') return json(route, { member_view: state.view });
    if (req.method() !== 'PUT') return json(route, { detail: 'unexpected' }, 405);
    const sent = req.postDataJSON() as { member_view: View };
    state.puts.push(sent);
    state.view = sent.member_view;
    return json(route, { member_view: state.view });
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8cl-my-screenings', async ({ page }) => {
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
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await page.clock.setFixedTime(zoned(zoneDay(0), 10, 0));
  await signIn(page, { permissions: OFFICER_PERMISSIONS });
  await mock(page);

  const main = page.getByRole('main');
  const setting = main.getByRole('region', { name: 'What members see about their own screenings' });
  const radio = (name: string) => setting.getByRole('radio', { name: new RegExp(`^${name}`) });
  const save = setting.getByRole('button', { name: 'Save', exact: true });
  const panel = main.getByRole('region', { name: 'Your physicals' });
  const cleared = panel.getByText(CLEARED, { exact: true });

  const asOfficer = async () => {
    state.who = 'officer';
    await page.goto('/medical-screening?tab=info');
    await expect(setting.getByRole('radio')).toHaveCount(3);
    await expect(radio(labelOf(state.view))).toBeChecked();
    await settle(page);
    await centre(page, setting);
  };
  const asMember = async () => {
    state.who = 'member';
    await page.goto('/medical-screening/info');
    await expect(cleared).toBeVisible();
    await expect(main.getByRole('heading', { name: 'Oakville Occupational Health' })).toBeVisible();
    await expect(main.getByRole('link', { name: /Edit this page/ })).toHaveCount(0);
    await settle(page);
  };

  let readsBeforeDetermination = 0;

  await asOfficer();
  await expect(radio('Requirements and due dates')).toBeChecked();

  await recordShots(page, '8cl-my-screenings', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(2500);
      await offCamera(asMember);
    });

    await shot('standing', async () => {
      await expect(panel.getByText(`Up to date until ${calendar(PHYSICAL_DUE)}`, { exact: true })).toBeVisible();
      await expect(panel.getByRole('button', { name: 'Set date for Annual Physical' })).toBeVisible();
      await expect(panel.getByRole('button', { name: 'Mark done for Drug Screening' })).toBeVisible();
      await expect(panel.getByRole('heading', { name: 'Your records' })).toHaveCount(0);
      expect(state.recordReads).toBe(0);
      await page.waitForTimeout(800);
      await centre(page, panel.getByRole('list'));
      await page.waitForTimeout(1500);
      await offCamera(asOfficer);
    });

    await shot('full', async () => {
      await tap(page, radio('Full record'));
      await expect(radio('Full record')).toBeChecked();
      await tap(page, save);
      await expect.poll(() => state.puts.length).toBe(1);
      expect(state.puts[0]).toEqual({ member_view: 'full' });
      await expect(page.getByText('Saved what members see')).toBeVisible();
      await page.waitForTimeout(700);
      await offCamera(asMember);
    });

    await shot('records', async () => {
      const records = panel.getByRole('heading', { name: 'Your records' });
      await expect(records).toBeVisible();
      // React's StrictMode runs the load twice in the dev server; at least one read.
      expect(state.recordReads).toBeGreaterThan(0);
      readsBeforeDetermination = state.recordReads;
      await expect(panel.getByText('Annual Physical — Passed', { exact: true })).toBeVisible();
      await expect(
        panel.getByText(
          `Completed ${calendar(PHYSICAL_DONE)} — expires ${calendar(PHYSICAL_DUE)} — Oakville Occupational Health`,
          { exact: true }
        )
      ).toBeVisible();
      await expect(panel.getByText('Fit for full duty. No restrictions.', { exact: true })).toBeVisible();
      await page.waitForTimeout(800);
      await centre(page, records);
      await page.waitForTimeout(1500);
      await offCamera(asOfficer);
    });

    await shot('determination', async () => {
      await tap(page, radio('Determination only'));
      await expect(radio('Determination only')).toBeChecked();
      await tap(page, save);
      await expect.poll(() => state.puts.length).toBe(2);
      expect(state.puts[1]).toEqual({ member_view: 'determination' });
      await expect(page.getByText('Saved what members see')).toBeVisible();
      await page.waitForTimeout(700);
      await offCamera(asMember);
    });

    await shot('cleared', async () => {
      await expect(panel.getByRole('listitem')).toHaveCount(0);
      await expect(panel.getByRole('button')).toHaveCount(0);
      await expect(panel.getByRole('heading', { name: 'Your records' })).toHaveCount(0);
      expect(state.recordReads).toBe(readsBeforeDetermination);
      await page.waitForTimeout(800);
      await centre(page, panel);
      await page.waitForTimeout(1500);
      await offCamera(asOfficer);
    });

    await shot('others', async () => {
      const sentence = setting.getByText(NEVER_ANOTHER, { exact: true });
      await expect(sentence).toBeVisible();
      await centre(page, sentence);
      await page.waitForTimeout(1500);
    });
  });

  expect(state.puts).toHaveLength(2);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});

function labelOf(view: View): string {
  return { determination: 'Determination only', standing: 'Requirements and due dates', full: 'Full record' }[view];
}
