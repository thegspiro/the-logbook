import { test } from '@playwright/test';
import { json, signIn } from './helpers';
import { TABLE_FIT_VIEWPORTS, expectTableFitsItsCard } from './tableFit';

const NAMES = [
  'Alexandra Ayala-Montgomery',
  'Christopher Vandenberghe-Whitfield',
  'Maria-Guadalupe Fernandez-Castellanos',
  'Jonathan Okonkwo-Richardson',
];

// Every column a department can choose, with four-digit hours and a long rank,
// so the widest board a department can build is the one measured.
const rows = NAMES.map((name, i) => ({
  user_id: `board-${i}`,
  name,
  rank: 'Deputy Chief of Operations',
  former_member: i === 3,
  place: i + 1,
  shift_hours: 1128.75,
  training_hours: 1142.5,
  admin_hours: 1012.25,
  total_hours: 3283.5,
  calls: 1231,
  events_attended: 148,
  meetings_attended: 24,
  external_hours: 1096.25,
}));

const board = {
  enabled: true,
  period: 'year',
  period_start: '2026-01-01',
  period_end: '2026-12-31',
  previous_start: '2025-01-01',
  next_start: null,
  columns: [
    'shift_hours',
    'training_hours',
    'admin_hours',
    'total_hours',
    'calls',
    'events_attended',
    'meetings_attended',
    'external_hours',
  ],
  order: 'ranked',
  rank_by: 'total_hours',
  ranking_style: 'medals',
  lists: [{ id: 'all', name: 'All Members', visibility: 'members', rows }],
  can_manage: false,
};

const VIEWPORTS = [{ name: 'iPhone 390x844', width: 390, height: 844 }, ...TABLE_FIT_VIEWPORTS];

// The hours board with every column on: member with medal, rank and the
// former-member note, then eight figures.
test.describe('Hours board table fits its card', () => {
  for (const viewport of VIEWPORTS) {
    test(`/members/hours-board — ${viewport.name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await signIn(page);
      await page.route(
        (url) => url.pathname === '/api/v1/hours-board',
        (route) => void route.fulfill(json(board))
      );
      await page.goto('/members/hours-board');

      const table = page
        .getByRole('table')
        .filter({ has: page.getByRole('columnheader', { includeHidden: true, name: 'Other-agency hours' }) });
      await table.waitFor();
      await expectTableFitsItsCard(table, 'Hours board table');
    });
  }
});
