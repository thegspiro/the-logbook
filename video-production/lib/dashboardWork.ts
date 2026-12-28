import type {
  DashboardWork,
  WorkAreaId,
  WorkFigure,
  WorkItem,
} from '../../frontend/src/services/communicationsServices';

/**
 * `GET /dashboard/work`: "Your work" at the top of the dashboard's My
 * Department tab. A capture passes rows in the words the backend uses
 * (OPERATIONS_WORK and ASSET_WORK in backend/app/api/v1/endpoints/dashboard.py,
 * and each hub's queue in admin_hub_service.py) and in the order rank_items
 * puts them: urgent first, the member's areas taking turns.
 */
export const workRow = (
  key: string,
  area: WorkAreaId,
  count: number,
  what: string,
  action_label: string,
  href: string,
  rest: Partial<Pick<WorkItem, 'detail' | 'severity'>> = {}
): WorkItem => ({
  key,
  area,
  title: `${String(count)} ${what}`,
  detail: '',
  action_label,
  href,
  severity: 'warning',
  count,
  ...rest,
});

export const dashboardWork = (
  titles: string[],
  areas: WorkAreaId[],
  items: WorkItem[],
  figures: WorkFigure[] = []
): DashboardWork => ({
  titles,
  areas: areas.map((id) => ({ id, visible: true })),
  personal: false,
  items,
  figures,
  unavailable: [],
});

/** A member whose positions carry no department work, and so has no My Department tab. */
export const NO_WORK = dashboardWork([], [], []);

/** The Fire Chief's areas. The rank names no lead area, so they keep the built-in order. */
export const CHIEF_AREAS: WorkAreaId[] = [
  'scheduling',
  'apparatus',
  'training',
  'events',
  'members',
  'gear',
  'facilities',
  'grants',
  'communications',
];

/**
 * The account that set the department up, before anything has been entered: the
 * tab is there, since their permissions reach every area these departments have
 * switched on, and nothing waits in it.
 */
export const NOTHING_WAITING = dashboardWork(
  ['IT Manager'],
  ['scheduling', 'apparatus', 'training', 'events', 'members', 'gear'],
  []
);
