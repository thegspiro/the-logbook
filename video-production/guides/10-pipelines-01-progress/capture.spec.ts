import { test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { ENROLLMENT_ID, MY_TRAINING_ENROLLMENT, inDays, json, mockPipeline } from './pipeline';
import { menuEntry } from '../../lib/sideMenu';

/**
 * Training Pipelines, Member's Guide, Chapters 1 and 2 — "Your Pipeline &
 * Where You Stand", on a landscape tablet.
 *
 * A recruit in Phase 2 of a three-phase academy: the dashboard's My Training
 * card, My Training's Pipeline Progress, then the full progression view with
 * its milestones, phases, the "You are here" marker, and a locked step. The
 * member holds only what the member position grants. The browser clock is
 * fixed at 10 AM on the render day.
 */

const SCREEN = { width: 1180, height: 820 };
const NOW = zoned(zoneDay(0), 10, 0);
const YEAR = Number(inDays(0).slice(0, 4));

// What an ordinary member holds, so the dashboard's cards are not gated off.
const PERMISSIONS = [
  'members.view',
  'organization.view',
  'events.view',
  'training.view',
  'scheduling.view',
  'documents.view',
  'meetings.view',
  'elections.view',
];

const VISIBILITY = {
  show_training_history: true,
  show_training_hours: true,
  show_certification_status: true,
  show_pipeline_progress: true,
  show_requirement_details: true,
  show_shift_reports: false,
  show_shift_stats: false,
  show_officer_narrative: false,
  show_performance_rating: false,
  show_areas_of_strength: false,
  show_areas_for_improvement: false,
  show_skills_observed: false,
  show_submission_history: true,
  allow_member_report_export: false,
  report_review_required: false,
  report_review_role: '',
  rating_label: '',
  rating_scale_type: '',
};

const myTraining = () => ({
  visibility: VISIBILITY,
  hours_summary: {
    total_records: 18,
    total_hours: 64,
    completed_courses: 18,
    year_to_date_courses: 18,
    year_to_date_hours: 64,
    year: YEAR,
    hours_this_month: 9,
  },
  requirements_summary: { total_requirements: 0, met_requirements: 0, avg_compliance: 0 },
  requirements_detail: [],
  optional_requirements_detail: [],
  leaves_of_absence: [],
  leave_month_rule: '',
  training_records: [],
  certifications: [],
  skill_test_expirations: [],
  enrollments: [MY_TRAINING_ENROLLMENT],
  shift_stats: null,
  shift_reports: [],
  submissions: [],
});

async function mockMember(page: Page) {
  await page.route('**/api/v1/training/module-config/my-training**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/my-training')) return json(route, myTraining());
    return json(route, { items: [], total: 0, page: 1, page_size: 25, years: [] });
  });
  await page.route('**/api/v1/training/module-config/config', (route) =>
    json(route, { practical_skills_method: 'skills_testing' })
  );
  await page.route('**/api/v1/training/shift-evaluations/mine**', (route) => json(route, []));
  await page.route('**/api/v1/training/cohorts/mine**', (route) => json(route, []));
  await page.route('**/api/v1/training/waivers/requests/attention**', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/training/waivers/requests/mine**', (route) => json(route, []));
  await page.route('**/api/v1/training/submissions/my**', (route) => json(route, []));
  await page.route('**/api/v1/training/submissions/crew/context**', (route) => json(route, { can_record: false }));
  await page.route('**/api/v1/messages/inbox**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return path.endsWith('/unread-count') ? json(route, { unread_count: 0 }) : json(route, []);
  });
  await page.route('**/api/v1/notifications/my?**', (route) => json(route, { logs: [], total: 0, skip: 0, limit: 10 }));
  await page.route('**/api/v1/notifications/my/unread-count**', (route) => json(route, { unread_count: 0 }));
  await page.route('**/api/v1/notifications/my/unread-by-category**', (route) => json(route, { categories: {} }));
  await page.route('**/api/v1/scheduling/my-shifts**', (route) => json(route, { shifts: [], total: 0 }));
  await page.route('**/api/v1/scheduling/shifts/open**', (route) => json(route, []));
  await page.route('**/api/v1/scheduling/my-hours-history**', (route) =>
    json(route, { current_month: { hours: 24, shifts: 2, calls: 5 }, months: [], years: [], all_time: { hours: 96 } })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/events',
    (route) => json(route, [])
  );
  await page.route('**/api/v1/medical-screening/compliance/me**', (route) =>
    json(route, { total_requirements: 0, non_compliant_count: 0, days_until_next_expiration: null })
  );
  await page.route('**/api/v1/admin-hours/summary**', (route) => json(route, { totalHours: 0 }));
  await page.route('**/api/v1/prospective-members/my-sign-offs**', (route) => json(route, []));
  await mockPipeline(page);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 10-pipelines-01-progress', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await page.clock.setFixedTime(NOW);
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mockMember(page);
  await page.goto('/dashboard');
  await settle(page);

  const main = page.getByRole('main');
  const nav = page.getByRole('navigation', { name: 'Side navigation' });
  const card = main.locator('section[aria-labelledby="training-progress-heading"]');

  await recordShots(page, '10-pipelines-01-progress', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1200);
    });
    await shot('phases', async () => {
      await page.waitForTimeout(400);
    });
    await shot('widget', async () => {
      await centre(page, card);
      await card.getByText(/Next requirement: Fundamentals Training Hours/).waitFor();
    });
    await shot('mytraining', async () => {
      await tap(page, menuEntry(nav, { name: 'Training', exact: true }));
      await page.waitForTimeout(400);
      await tap(page, menuEntry(nav, { name: 'My Training', exact: true }));
      await page.waitForURL('**/training/my-training');
      await settle(page);
      await centre(page, main.getByText('Pipeline Progress').first());
      await page.waitForTimeout(600);
      await centre(page, main.getByText('Recruit Academy, Spring Class').first());
    });
    await shot('open', async () => {
      await tap(page, main.getByRole('link', { name: /View full progress/ }).first());
      await page.waitForURL(`**/training/my-progress/${ENROLLMENT_ID}`);
      await settle(page);
      await main.getByText('4/9 requirements complete').waitFor();
    });
    await shot('milestones', async () => {
      await centre(page, main.getByText('Milestones').first());
    });
    await shot('here', async () => {
      await centre(page, main.getByText('You are here').first());
    });
    await shot('rows', async () => {
      await centre(page, main.getByText('26 / 40 hrs', { exact: false }).first());
      await page.waitForTimeout(1200);
      await centre(page, main.getByText('Pass ≥ 70%', { exact: false }).first());
    });
    await shot('locked', async () => {
      await centre(page, main.getByText('Locked until you finish Live Fire Evolutions.').first());
    });
    await shot('outro', async () => {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(800);
    });
  });
});
