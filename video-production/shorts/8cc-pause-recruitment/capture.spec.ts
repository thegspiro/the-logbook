import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8CC — "Pause Recruitment Without Losing Applicants", on a phone.
 *
 * Prospective Members › Pipeline Settings, the Pause Recruitment card: Close
 * the application form is chosen, Also put applicants already in the pipeline
 * on hold is ticked (the card counts the three in progress), a message is
 * typed, and Pause Recruitment is confirmed. The capture asserts the body of
 * POST /recruitment-pause: mode "closed", freeze_applicants true, the
 * message, no re-opening date and no retention limit. After a cut (an
 * in-app navigation, so no reload), the public application form shows Applications are closed for now with
 * that message and no questions (it reads `recruitment_pause` from the public
 * form endpoint, as `public_pause_notice` in
 * backend/app/services/recruitment_pause_service.py serves it). Back on the
 * card, Re-open Recruitment is confirmed and POST /recruitment-reopen is
 * asserted.
 *
 * What each choice does is RecruitmentPauseService.pause (the freeze puts
 * every active applicant On Hold, marked in_progress) and
 * MembershipPipelineService.create_prospect (a closed pipeline refuses a new
 * application). Every name is invented; the form has no address on screen.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const PIPELINE_ID = 'pipeline-1';
const SLUG = 'membership-application';
const MESSAGE = 'Our spring recruit class is full. Applications open again in March.';
const PAUSED_AT = zoned(zoneDay(0), 9, 2).toISOString();
const IN_PROGRESS = 3;

const step = (id: string, name: string, sortOrder: number) => ({
  id,
  pipeline_id: PIPELINE_ID,
  name,
  description: null,
  step_type: 'manual_approval',
  action_type: null,
  is_first_step: sortOrder === 1,
  is_final_step: sortOrder === 4,
  sort_order: sortOrder,
  email_template_id: null,
  required: true,
  config: null,
  inactivity_timeout_days: null,
  notify_prospect_on_completion: false,
  public_visible: false,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
});

const STEPS = [
  step('step-app', 'Application Received', 1),
  step('step-interview', 'Officer Interview', 2),
  step('step-check', 'Background Check', 3),
  step('step-vote', 'Membership Vote', 4),
];

const pipeline = {
  id: PIPELINE_ID,
  organization_id: 'org-1',
  name: 'Volunteer Firefighter',
  description: null,
  is_template: false,
  is_default: true,
  is_active: true,
  auto_transfer_on_approval: false,
  inactivity_config: null,
  conversion_config: {
    operational: { member_class: 'operational', member_status: 'probationary' },
    administrative: { member_class: 'administrative', member_status: 'regular' },
  },
  public_status_enabled: false,
  public_show_future_stages: false,
  report_stage_groups: null,
  created_by: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  steps: STEPS,
  prospect_count: IN_PROGRESS,
};

const state = {
  paused: false,
  pauses: [] as Record<string, unknown>[],
  reopens: 0,
  unmocked: new Set<string>(),
};

/** RecruitmentStatusResponse, as RecruitmentPauseService._status_of builds it. */
function recruitmentStatus() {
  if (!state.paused)
    return {
      pipeline_id: PIPELINE_ID,
      paused: false,
      mode: 'hold',
      freeze_applicants: false,
      message: null,
      effective_message:
        'We are not processing new applications right now. You can still apply: we will keep your application on file and contact you when recruitment re-opens.',
      paused_at: null,
      reopens_at: null,
      retention_days: null,
      held_new_count: 0,
      held_in_progress_count: 0,
      active_count: IN_PROGRESS,
    };
  return {
    pipeline_id: PIPELINE_ID,
    paused: true,
    mode: 'closed',
    freeze_applicants: true,
    message: MESSAGE,
    effective_message: MESSAGE,
    paused_at: PAUSED_AT,
    reopens_at: null,
    retention_days: null,
    held_new_count: 0,
    held_in_progress_count: IN_PROGRESS,
    // The freeze moved them from Active to On Hold.
    active_count: 0,
  };
}

async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/prospective-members/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace('/api/v1/prospective-members', '');
    const method = req.method();
    if (path === `/pipelines/${PIPELINE_ID}/recruitment-pause` && method === 'POST') {
      state.pauses.push(req.postDataJSON() as Record<string, unknown>);
      state.paused = true;
      return json(route, recruitmentStatus());
    }
    if (path === `/pipelines/${PIPELINE_ID}/recruitment-reopen` && method === 'POST') {
      // The endpoint answers with the counts held at the moment of
      // re-opening and releases them afterwards.
      const before = recruitmentStatus();
      state.reopens += 1;
      state.paused = false;
      return json(route, {
        ...before,
        paused: false,
        paused_at: null,
        reopens_at: null,
      });
    }
    if (method !== 'GET') {
      state.unmocked.add(`${method} ${url.pathname}`);
      return json(route, { detail: 'unexpected' }, 500);
    }
    // The navigation asks whether this officer is assigned any applicants.
    if (path === '/my-applicants') return json(route, []);
    if (path === `/pipelines/${PIPELINE_ID}/recruitment-status`) return json(route, recruitmentStatus());
    if (path === `/pipelines/${PIPELINE_ID}`) return json(route, pipeline);
    if (path === `/pipelines/${PIPELINE_ID}/stats`)
      return json(route, {
        pipeline_id: PIPELINE_ID,
        total_prospects: IN_PROGRESS,
        active_count: state.paused ? 0 : IN_PROGRESS,
        on_hold_count: state.paused ? IN_PROGRESS : 0,
        inactive_count: 0,
        approved_count: 0,
        rejected_count: 0,
        withdrawn_count: 0,
        transferred_count: 0,
        by_step: [],
        avg_days_to_transfer: null,
        conversion_rate: 0,
      });
    if (path === '/pipelines')
      return json(route, [
        {
          id: PIPELINE_ID,
          name: pipeline.name,
          description: null,
          is_template: false,
          is_default: true,
          is_active: true,
          auto_transfer_on_approval: false,
          step_count: STEPS.length,
          prospect_count: IN_PROGRESS,
          created_at: '2026-01-01T00:00:00Z',
        },
      ]);
    state.unmocked.add(url.pathname);
    return json(route, []);
  });
  // The public application form, as GET /public/v1/forms/{slug} serves it.
  await page.route(`**/api/public/v1/forms/${SLUG}`, (route) =>
    json(route, {
      id: 'form-application',
      name: 'Membership Application',
      description: 'Join our volunteer company.',
      category: 'membership',
      allow_multiple_submissions: true,
      require_authentication: false,
      fields: [
        { id: 'f-name', label: 'Full name', field_type: 'text', required: true, sort_order: 0, width: 'full' },
        { id: 'f-email', label: 'Email', field_type: 'email', required: true, sort_order: 1, width: 'full' },
      ],
      organization_name: 'Oakville Fire Department',
      recruitment_pause: state.paused ? { mode: 'closed', message: MESSAGE, reopens_at: null } : null,
    })
  );
}

const seen = (l: Locator) => l.locator('visible=true').first();

/** An in-app navigation, as a link makes; page.goto would reload the app and flash its loading screen. */
async function goInApp(page: Page, path: string) {
  await page.evaluate((to) => {
    window.history.pushState({}, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
  await settle(page);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8cc-pause-recruitment', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\//, '/'));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, {
    permissions: [...TEST_USER.permissions, 'prospective_members.view', 'prospective_members.manage'],
  });
  await mock(page);
  await page.goto('/prospective-members/settings');

  const card = page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Pause Recruitment' }) });
  const heading = card.getByRole('heading', { name: 'Pause Recruitment' });
  const closeForm = card.getByRole('radio', { name: /Close the application form/ });
  const freeze = card.getByRole('checkbox', { name: /Also put applicants already in the pipeline on hold/ });
  const message = card.getByRole('textbox', { name: /Message on the application form/ });
  // The page opens on its pipeline list; nothing is selected until one is picked.
  const choosePipeline = page.getByRole('main').getByRole('button', { name: /Volunteer Firefighter/ });
  await choosePipeline.waitFor();
  await settle(page);

  // Between shots, off camera. The officer's toast is hidden, or it would ride
  // over onto the public form; the visitor never sees it.
  const toTheForm = async () => {
    await page.evaluate(() => {
      const style = document.createElement('style');
      style.id = 'hide-toasts';
      style.textContent = '[data-rht-toaster] { visibility: hidden; }';
      document.head.append(style);
    });
    await goInApp(page, `/f/${SLUG}`);
    await page.getByRole('heading', { name: 'Applications are closed for now' }).waitFor();
    await settle(page);
  };

  await recordShots(page, '8cc-pause-recruitment', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1200);
      await tap(page, choosePipeline);
      await freeze.waitFor();
      await page.waitForTimeout(600);
      await centre(page, heading);
      await page.waitForTimeout(600);
    });

    await shot('choose', async () => {
      const choices = card.getByText('New applications during the pause');
      await centre(page, choices);
      await page.waitForTimeout(1500);
      await tap(page, closeForm);
      await expect(closeForm).toBeChecked();
    });

    await shot('hold', async () => {
      await centre(page, freeze);
      await expect(card.getByText(`${IN_PROGRESS} applicants in progress now.`, { exact: false })).toBeVisible();
      await page.waitForTimeout(900);
      await tap(page, freeze);
      await expect(freeze).toBeChecked();
    });

    await shot(
      'message',
      async () => {
        await centre(page, message);
        await tap(page, message);
        await message.fill(MESSAGE);
        await page.waitForTimeout(1200);
        const pause = card.getByRole('button', { name: 'Pause Recruitment' });
        await centre(page, pause);
        await tap(page, pause);
        const dialog = page.getByRole('dialog').filter({ hasText: 'Pause recruitment?' });
        await dialog.waitFor();
        await expect(dialog).toContainText(
          `${IN_PROGRESS} applicants already in the pipeline will be put on hold until recruitment re-opens.`
        );
        await page.waitForTimeout(700);
        await tap(page, dialog.getByRole('button', { name: 'Pause recruitment', exact: true }));
        await seen(page.getByText('Recruitment paused', { exact: true })).waitFor();
        expect(state.pauses).toEqual([
          {
            mode: 'closed',
            freeze_applicants: true,
            message: MESSAGE,
            reopens_at: null,
            retention_days: null,
            expect_paused: false,
          },
        ]);
        const banner = card.getByText('Recruitment is paused', { exact: false });
        await centre(page, banner);
      },
      toTheForm
    );

    await shot(
      'form',
      async () => {
        await expect(page.getByText(MESSAGE)).toBeVisible();
        await expect(page.getByLabel(/Full name/)).toHaveCount(0);
        await expect(page.getByRole('button', { name: /Submit/ })).toHaveCount(0);
        await page.waitForTimeout(1000);
      },
      async () => {
        await page.evaluate(() => document.getElementById('hide-toasts')?.remove());
        await goInApp(page, '/prospective-members/settings');
        // The store keeps the pipeline picked before; pick it again if not.
        if (!(await heading.isVisible())) await choosePipeline.click();
        await card.getByRole('button', { name: 'Re-open Recruitment' }).waitFor();
        await settle(page);
      }
    );

    await shot('reopen', async () => {
      await centre(page, card.getByText('Recruitment is paused', { exact: false }));
      await page.waitForTimeout(1000);
      const reopen = card.getByRole('button', { name: 'Re-open Recruitment' });
      await centre(page, reopen);
      await tap(page, reopen);
      const dialog = page.getByRole('dialog').filter({ hasText: 'Re-open recruitment?' });
      await dialog.waitFor();
      await expect(dialog).toContainText(
        `${IN_PROGRESS} held applicants will be released and emailed that recruitment has re-opened.`
      );
      await page.waitForTimeout(1000);
      await tap(page, dialog.getByRole('button', { name: 'Re-open recruitment', exact: true }));
      await seen(page.getByText('Recruitment re-opened. Held applicants are being released.')).waitFor();
      expect(state.reopens).toBe(1);
      await page.waitForTimeout(1500);
    });
  });

  expect([...state.unmocked]).toEqual([]);
});
