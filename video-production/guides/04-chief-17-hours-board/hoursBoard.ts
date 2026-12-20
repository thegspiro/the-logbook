import type { Page } from '@playwright/test';

import { TEST_USER } from '../../../frontend/src/e2e/helpers';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * The Hours Board, mocked the way `hours_board_service` answers, for the
 * chief's setup guide and the member's view of it.
 *
 * Settings are held here and written by the section's autosave
 * (`PUT /hours-board/settings`). The board itself is built from those settings
 * on each read: a list's rank filter picks its rows, a Leadership only list is
 * left out for a viewer without leadership, rows are ordered by the chosen
 * column and given places. Two award years are kept, so Earlier shows last
 * year's. Every name and figure is invented.
 */

export const COLUMNS = ['shift_hours', 'training_hours', 'admin_hours', 'total_hours', 'calls'] as const;

export const RANKS = [
  { code: 'chief', name: 'Chief' },
  { code: 'captain', name: 'Captain' },
  { code: 'lieutenant', name: 'Lieutenant' },
  { code: 'engineer', name: 'Engineer' },
  { code: 'firefighter', name: 'Firefighter' },
];

// id, name, rank, then shift, training, admin hours and calls for this year and last.
type Year = [number, number, number, number];
const PEOPLE: [string, string, string, Year, Year][] = [
  ['u-riya', 'Riya Patel', 'engineer', [1086, 96.5, 8, 214], [990, 88, 6, 201]],
  ['u-dana', 'Dana Smith', 'captain', [1122, 118, 31.25, 197], [1040, 124, 28, 188]],
  ['u-jordan', 'Jordan Lee', 'firefighter', [948, 74, 0, 188], [610, 52, 0, 120]],
  ['u-taylor', 'Taylor Brooks', 'lieutenant', [1010, 131.5, 22, 171], [1098, 110, 19.5, 192]],
  [TEST_USER.id, 'Alex Tester', 'firefighter', [812, 92.25, 6, 158], [744, 70, 4, 139]],
  ['u-morgan', 'Morgan Kim', 'firefighter', [702, 88, 4.5, 143], [688, 81, 2, 137]],
  ['u-casey', 'Casey Moreno', 'chief', [640, 104, 96.75, 121], [602, 98, 88, 117]],
  ['u-sam', 'Sam Ortiz', 'firefighter', [655, 61, 0, 129], [701, 66, 0, 140]],
  ['u-jamie', 'Jamie Nguyen', 'firefighter', [590, 52.75, 2, 112], [12, 18, 0, 3]],
];
const rankName = (code: string) => RANKS.find((r) => r.code === code)?.name ?? code;

export interface List {
  id: string;
  name: string;
  visibility: 'members' | 'leadership';
  member_classes: string[];
  ranks: string[];
  position_ids: string[];
}

export const EVERYONE: List = {
  id: 'all',
  name: 'All Members',
  visibility: 'members',
  member_classes: [],
  ranks: [],
  position_ids: [],
};

export const board = {
  settings: {
    enabled: false,
    period_start_month: 1,
    period_start_day: 1,
    period: 'year',
    columns: [...COLUMNS] as string[],
    order: 'ranked',
    rank_by: 'total_hours',
    ranking_style: 'medals',
    include_former_members: false,
    lists: [EVERYONE] as List[],
  },
  writes: [] as Record<string, unknown>[],
  /** Whether the signed-in viewer counts as leadership. */
  leadership: true,
  reads: [] as (string | null)[],
};

const THIS_YEAR = '2026-01-01';
const LAST_YEAR = '2025-01-01';

function rows(list: List, year: 0 | 1) {
  const rankBy = board.settings.rank_by as (typeof COLUMNS)[number];
  const built = PEOPLE.filter(([, , rank]) => list.ranks.length === 0 || list.ranks.includes(rank)).map(
    ([id, name, rank, now, then]) => {
      const [shift, training, admin, calls] = year === 0 ? now : then;
      return {
        user_id: id,
        name,
        rank: rankName(rank),
        former_member: false,
        place: null as number | null,
        shift_hours: shift,
        training_hours: training,
        admin_hours: admin,
        total_hours: shift + training + admin,
        calls,
        events_attended: null,
        meetings_attended: null,
        external_hours: null,
      };
    }
  );
  built.sort((a, b) => b[rankBy] - a[rankBy]);
  built.forEach((row, i) => {
    row.place = i + 1;
  });
  return built;
}

function result(start: string | null) {
  const year = start === LAST_YEAR ? 1 : 0;
  const lists = board.settings.lists.filter((l) => board.leadership || l.visibility === 'members');
  return {
    enabled: board.settings.enabled,
    period: 'year',
    period_start: year === 0 ? THIS_YEAR : LAST_YEAR,
    period_end: year === 0 ? '2026-12-31' : '2025-12-31',
    previous_start: year === 0 ? LAST_YEAR : '2024-01-01',
    next_start: year === 0 ? null : THIS_YEAR,
    columns: board.settings.columns,
    order: board.settings.order,
    rank_by: board.settings.rank_by,
    ranking_style: board.settings.ranking_style,
    lists: lists.map((l) => ({ id: l.id, name: l.name, visibility: l.visibility, rows: rows(l, year) })),
    can_manage: board.leadership,
  };
}

export async function mockHoursBoard(page: Page) {
  await page.route('**/api/v1/hours-board**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (path.endsWith('/hours-board/status')) return json(route, { enabled: board.settings.enabled });
    if (path.endsWith('/hours-board/options'))
      return json(route, { member_classes: ['operational', 'administrative'], ranks: RANKS, positions: [] });
    if (path.endsWith('/hours-board/settings')) {
      if (request.method() === 'PUT') {
        const body = request.postDataJSON() as typeof board.settings;
        board.writes.push(body as unknown as Record<string, unknown>);
        board.settings = { ...board.settings, ...body };
      }
      return json(route, board.settings);
    }
    const start = url.searchParams.get('start');
    board.reads.push(start);
    return json(route, result(start));
  });
}
