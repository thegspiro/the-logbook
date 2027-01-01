import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { mockPlainProfile } from '../../lib/clearance';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import {
  ENROLLMENT,
  PHASES,
  PROGRAM,
  PROGRAM_REQUIREMENTS,
  REQS,
  inDays,
  json,
  record,
  type ReqKey,
} from '../10-pipelines-01-progress/pipeline';

/**
 * Training Officer guide, Chapter 7 — "Clear Recruits When They Finish School",
 * on a landscape tablet.
 *
 * Riley Thompson joined 170 days ago and is not cleared: still in training.
 * On Members Admin › Settings › Clearance to Staff the recruit academy is
 * ticked as a program that clears a member (the PATCH is asserted). Riley's
 * last requirement, the certification, is then marked complete on the program's
 * Enrollments tab (asserted), which completes the enrollment and, as
 * StaffingClearanceService.finish_training does, ends the hold with
 * "Completed <program>". Every name is invented. The browser clock is fixed at
 * 9 AM.
 */

const SCREEN = { width: 1180, height: 820 };
const NOW = zoned(zoneDay(0), 9, 0);
const stamp = (n: number) => `${inDays(n)}T15:00:00Z`;
const RILEY = 'u-riley';
const JOINED = inDays(-170);

const done = (key: ReqKey, value: number, daysAgo: number) =>
  record(key, 'completed', 100, value, {
    completed_at: stamp(-daysAgo),
    verified_by: 'officer-1',
    progress_notes: key === 'orientation' ? { checklist_done: ['ck-1', 'ck-2', 'ck-3', 'ck-4'] } : null,
  });
const ROWS = [
  done('orientation', 4, 160),
  done('sog', 2, 150),
  done('hours', 40, 90),
  done('ladders', 1, 80),
  done('hose', 1, 75),
  done('rides', 6, 60),
  done('exam', 1, 50),
  done('livefire', 1, 6),
  record('cert', 'not_started', 0, 0),
];
const state = {
  rows: ROWS as Record<string, unknown>[],
  finished: false,
  programs: [] as string[],
  settings: [] as unknown[],
  patches: [] as unknown[],
};

const enrollment = () => ({
  ...ENROLLMENT,
  user_id: RILEY,
  user_name: 'Riley Thompson',
  enrolled_at: stamp(-170),
  target_completion_date: inDays(10),
  current_phase_id: 'ph-3',
  current_phase: PHASES[2],
  progress_percentage: state.finished ? 100 : 89,
  status: state.finished ? 'completed' : 'active',
});
const HOLD = {
  id: 'h-riley',
  reason: 'in_training',
  state: 'in_effect',
  automatic: true,
  effective_at: stamp(-170),
};
const clearance = () => ({
  applies: true,
  cleared: state.finished,
  can_see_reason: true,
  can_change: false,
  can_add: false,
  reasons: state.finished ? [] : ['in_training'],
  stops: [],
  leave_start: null,
  leave_end: null,
  holds: [
    state.finished
      ? {
          ...HOLD,
          state: 'ended',
          fixed_at: NOW.toISOString(),
          ended_at: NOW.toISOString(),
          end_note: `Completed ${PROGRAM.name}`,
        }
      : HOLD,
  ],
  lapses: [],
});

const programPath = `/api/v1/training/programs/programs/${PROGRAM.id}`;

async function mock(page: Page) {
  await mockPlainProfile(page, JOINED, ['training', 'scheduling']);
  await page.route(`**/api/v1/users/${RILEY}/clearance`, (route) => json(route, clearance()));
  await page.route('**/api/v1/users/*/with-roles', (route) =>
    json(route, {
      ...TEST_USER,
      id: RILEY,
      username: 'rthompson',
      email: 'riley@oakville-fire.invalid',
      first_name: 'Riley',
      last_name: 'Thompson',
      full_name: 'Riley Thompson',
      organization_id: 'org-1',
      membership_number: '141',
      status: 'probationary',
      membership_type: 'probationary',
      member_class: 'operational',
      member_status: 'probationary',
      service_since: JOINED,
      emergency_contacts: [],
      positions: [],
      roles: [],
    })
  );
  // Riley has worked no shift yet.
  const month = (m: number) => ({ year: NOW.getUTCFullYear(), month: m, shifts: 0, calls: 0, hours: 0 });
  const none = { shifts: 0, calls: 0, hours: 0 };
  await page.route('**/api/v1/scheduling/members/*/hours-history**', (route) =>
    json(route, {
      year: NOW.getUTCFullYear(),
      earliest_year: null,
      timezone: ZONE,
      months: Array.from({ length: 12 }, (_, i) => month(i + 1)),
      totals: none,
      all_time: none,
      current_month: month(NOW.getUTCMonth() + 1),
      previous_month: month(NOW.getUTCMonth() || 12),
      years: [],
    })
  );
  // A department that has turned no lapse on, so the page is short.
  const off = { enabled: false, warn_days: 30, grace_days: 30, requirement_ids: [] };
  await page.route('**/api/v1/organization/settings/clearance-lapses', (route) =>
    json(route, {
      minimum_notice_days: 14,
      automatic_return: false,
      certification: off,
      training: off,
      activity: off,
      physical: { enabled: false, warn_days: 90 },
      meetings: { enabled: false, min_pct: 50, months: 12, grace_days: 30 },
      dues: { enabled: false, warn_days: 7, grace_days: 60 },
    })
  );
  await page.route('**/api/v1/training/compliance-summary/**', (route) =>
    json(route, {
      user_id: RILEY,
      requirements_met: 3,
      requirements_total: 3,
      certs_expiring_soon: 0,
      certs_expired: 0,
      expiring_certificate_ids: [],
      compliance_status: 'green',
      compliance_label: 'Compliant',
      hours_this_year: 62,
      active_certifications: 0,
    })
  );
  await page.route('**/api/v1/organization/settings/clearance', (route) => {
    const body = route.request().postDataJSON() as { clearing_program_ids: string[] };
    state.settings.push(body);
    state.programs = body.clearing_program_ids;
    return json(route, body);
  });
  await page.route('**/api/v1/training/programs/programs?*', (route) =>
    json(route, [
      { id: PROGRAM.id, name: PROGRAM.name, active: true },
      { id: 'pg-driver', name: 'Driver Operator', active: true },
    ])
  );
  await page.route(
    (url) => url.pathname === programPath,
    (route) =>
      json(route, {
        ...PROGRAM,
        active: true,
        time_limit_days: 180,
        prerequisite_programs: [],
        phases: PHASES,
        requirements: Object.values(REQS),
        milestones: [],
        total_requirements: PROGRAM_REQUIREMENTS.length,
        total_required: PROGRAM_REQUIREMENTS.length,
      })
  );
  await page.route(`**${programPath}/phases**`, (route) => json(route, PHASES));
  await page.route(`**${programPath}/requirements**`, (route) => json(route, PROGRAM_REQUIREMENTS));
  await page.route(`**${programPath}/enrollments**`, (route) => json(route, [enrollment()]));
  await page.route('**/api/v1/training/programs/enrollments/**', (route) =>
    json(route, {
      enrollment: enrollment(),
      program: PROGRAM,
      current_phase: PHASES[2],
      requirement_progress: state.rows,
      completed_requirements: state.finished ? 9 : 8,
      total_requirements: 9,
      next_milestones: [],
      milestones: [],
      time_remaining_days: 10,
      is_behind_schedule: false,
      locked_requirements: {},
    })
  );
  await page.route('**/api/v1/training/programs/progress/**', (route) => {
    state.patches.push(route.request().postDataJSON());
    state.finished = true;
    state.rows = [...ROWS.slice(0, -1), { ...done('cert', 1, 0), completed_at: NOW.toISOString() }];
    return json(route, state.rows.at(-1));
  });
}

/** An in-app navigation, as a link makes; page.goto would reload the app and flash its loading screen. */
async function goInApp(page: Page, path: string) {
  await page.evaluate((to) => {
    window.history.pushState({}, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
  await settle(page);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 05-officer-07-recruit-clearance', async ({ page }) => {
  test.setTimeout(600_000);
  await page.clock.setFixedTime(NOW);
  await prepare(page);
  await signIn(page, {
    memberRecord: true,
    permissions: [
      ...TEST_USER.permissions,
      'members.view',
      'members.manage',
      'members.confirm_clearance',
      'training.view',
      'training.view_all',
      'training.manage',
    ],
  });
  await mock(page);
  await page.goto(`/members/${RILEY}`);

  const main = page.getByRole('main');
  const card = main.getByRole('region', { name: 'Cleared to staff' });
  await card.waitFor();
  await settle(page);

  await recordShots(page, '05-officer-07-recruit-clearance', async (shot) => {
    await shot('start', async () => {
      await page.waitForTimeout(1500);
      await centre(page, card);
      await expect(card.getByText('Still in training')).toBeVisible();
      await expect(card.getByText('Set when they joined', { exact: false })).toBeVisible();
      await page.waitForTimeout(3000);
    });

    await shot('settings', async () => {
      await goInApp(page, '/members/admin/settings/clearance');
      await main.getByRole('heading', { name: 'Clearance to Staff', level: 2 }).waitFor();
      await page.waitForTimeout(2500);
    });

    const academy = main.getByRole('checkbox', { name: PROGRAM.name });
    await shot('tick', async () => {
      await centre(page, academy);
      await page.waitForTimeout(1500);
      await tap(page, academy);
      await expect(academy).toBeChecked();
      await expect.poll(() => state.programs).toEqual([PROGRAM.id]);
      await page.waitForTimeout(1200);
    });

    await shot('driver', async () => {
      await expect(main.getByRole('checkbox', { name: 'Driver Operator' })).not.toBeChecked();
      await page.waitForTimeout(3000);
    });

    const modal = page.getByRole('dialog', { name: /^Progress —/ });
    await shot('last', async () => {
      await goInApp(page, `/training/programs/${PROGRAM.id}?tab=enrollments`);
      const manage = main.getByRole('button', { name: 'Manage progress for Riley Thompson' });
      await manage.waitFor();
      await tap(page, manage);
      const cert = modal.locator('div.bg-theme-surface-secondary', { hasText: REQS.cert.name }).first();
      await cert.waitFor();
      await centre(page, cert);
      await page.waitForTimeout(1500);
      await tap(page, cert.getByRole('button', { name: 'Mark complete' }));
      await expect.poll(() => state.patches).toEqual([{ status: 'completed' }]);
      await page.waitForTimeout(800);
    });

    await shot('done', async () => {
      await tap(page, modal.getByRole('button', { name: 'Done' }));
      await modal.waitFor({ state: 'hidden' });
      await page.waitForTimeout(1500);
    });

    await shot('cleared', async () => {
      await goInApp(page, `/members/${RILEY}`);
      await card.waitFor();
      await centre(page, card);
      await expect(card.locator('p', { hasText: 'Cleared to staff' })).toBeVisible();
      await page.waitForTimeout(1800);
      await tap(page, card.getByText('Earlier (1)'));
      await expect(card.getByText(`Resolved automatically: Completed ${PROGRAM.name}`)).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('outro', async () => {
      await settle(page);
    });
  });
});
