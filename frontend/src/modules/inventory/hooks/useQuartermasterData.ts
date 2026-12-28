/**
 * What is waiting on the quartermaster: gear members have asked for, gear due
 * or offered back, members leaving with gear outstanding, and losses to decide.
 *
 * Loaded once by `QuartermasterLayout` for the figures and badges in its
 * header, and read by the Desk from there. Inventory Administration's Overview
 * reads the same hook for the one figure it links across with, so the two
 * pages cannot give different counts.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { inventoryService } from '../../../services/api';
import type { MemberInventorySummary } from '../../../services/api';
import type { EquipmentRequestItem, ReturnRequestItem, UserCheckoutItem, WriteOffRequestItem } from '../types';
import { hasList, settleSources } from '../utils/settleSources';
import type { Source } from '../utils/settleSources';

type ClearancePage = Awaited<ReturnType<typeof inventoryService.getDepartureClearances>>;
export type OpenClearance = ClearancePage['clearances'][number];

/** A list as the server returned it, with the department's whole count: the endpoints page. */
export interface QueueList<T> {
  items: T[];
  total: number;
}

export interface QuartermasterQueues {
  requests: QueueList<EquipmentRequestItem>;
  returns: QueueList<ReturnRequestItem>;
  overdueLoans: QueueList<UserCheckoutItem>;
  clearances: QueueList<OpenClearance>;
  writeOffs: QueueList<WriteOffRequestItem>;
}

export interface QuartermasterData {
  queues: QuartermasterQueues;
  /** Everything in the queues, added up. */
  waiting: number;
  members: MemberInventorySummary[];
  /** Items current members hold now. Undefined until it is known. */
  itemsOut: number | undefined;
  failedSources: string[];
  /** True until the first load settles; a later reload keeps what is on screen. */
  loading: boolean;
  /** True while any load is running, including a refresh. */
  refreshing: boolean;
  reload: () => Promise<void>;
}

const none = { items: [], total: 0 };
const EMPTY_QUEUES: QuartermasterQueues = {
  requests: none,
  returns: none,
  overdueLoans: none,
  clearances: none,
  writeOffs: none,
};

/**
 * Both statuses a clearance is open in. It opens as `initiated` and only
 * becomes `in_progress` once something is returned, so asking for the second
 * alone left out a member who had just been dropped (workflow review W15).
 * Asked for by status rather than filtered from the whole list, which is
 * paged: a department with fifty finished clearances would lose the open ones.
 */
const getOpenClearances = async (): Promise<ClearancePage | null> => {
  const pages = await Promise.all(
    ['initiated', 'in_progress'].map((status) => inventoryService.getDepartureClearances({ status }))
  );
  // Null fails the source's shape check, so a malformed page is reported.
  if (!pages.every((page) => hasList(page, 'clearances') && typeof page.total === 'number')) return null;
  return {
    clearances: pages.flatMap((page) => page.clearances),
    total: pages.reduce((sum, page) => sum + page.total, 0),
  };
};

type RequestPage = Pick<Awaited<ReturnType<typeof inventoryService.getEquipmentRequests>>, 'requests' | 'total'>;

/** The endpoint's largest page. */
const REQUESTS_PER_PAGE = 200;

/**
 * Every pending request, not the first page: the endpoint answers newest first,
 * so a page would leave out whoever has waited longest, and Member Gear would
 * not show that member's request at all.
 */
const getPendingRequests = async (): Promise<RequestPage | null> => {
  const found = new Map<string, EquipmentRequestItem>();
  for (;;) {
    const page = await inventoryService.getEquipmentRequests({
      status: 'pending',
      skip: found.size,
      limit: REQUESTS_PER_PAGE,
    });
    // Null fails the source's shape check, so a malformed page is reported.
    if (!hasList(page, 'requests') || typeof page.total !== 'number') return null;
    const before = found.size;
    for (const request of page.requests) found.set(request.id, request);
    // A page with nothing new: some were decided while this was reading.
    if (found.size >= page.total || found.size === before) return { requests: [...found.values()], total: page.total };
  }
};

const hasPage = (key: string) => (body: unknown) => hasList(body, key) && typeof body.total === 'number';

interface Options {
  enabled: boolean;
  /** Also load what each member holds, for the member search and the "Out to current members" figure. */
  withMembers: boolean;
  /** Reloads when this changes; the layout passes its path. */
  refreshKey?: string | undefined;
}

export function useQuartermasterData({ enabled, withMembers, refreshKey }: Options): QuartermasterData {
  const [queues, setQueues] = useState<QuartermasterQueues>(EMPTY_QUEUES);
  const [members, setMembers] = useState<MemberInventorySummary[]>([]);
  const [itemsOut, setItemsOut] = useState<number | undefined>(undefined);
  const [failedSources, setFailedSources] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const latest = useRef(0);

  const reload = useCallback(async () => {
    const run = ++latest.current;
    setRefreshing(true);
    const sources: Source[] = [
      ['gear requests', getPendingRequests(), hasPage('requests')],
      ['returns', inventoryService.getReturnRequests({ status: 'requested' }), Array.isArray],
      ['temporary loans', inventoryService.getOverdueCheckouts(), hasPage('checkouts')],
      ['departure clearances', getOpenClearances(), hasPage('clearances')],
      ['write-offs', inventoryService.getWriteOffRequests({ status: 'pending' }), Array.isArray],
    ];
    if (withMembers)
      sources.push(['members', inventoryService.getMembersSummary(), (body) => hasList(body, 'members')]);
    const { failed, value } = await settleSources(sources);
    // A slower earlier load must not put back rows a later one has cleared.
    if (run !== latest.current) return;

    const requests = value<{ requests: EquipmentRequestItem[]; total: number }>(0, { requests: [], total: 0 });
    const returns = value<ReturnRequestItem[]>(1, []);
    const loans = value<{ checkouts: UserCheckoutItem[]; total: number }>(2, { checkouts: [], total: 0 });
    const clearances = value<ClearancePage>(3, { clearances: [], total: 0 });
    const writeOffs = value<WriteOffRequestItem[]>(4, []);
    const roster = value<{ members: MemberInventorySummary[] } | null>(5, null);

    setQueues({
      requests: { items: requests.requests, total: requests.total },
      returns: { items: returns, total: returns.length },
      overdueLoans: { items: loans.checkouts, total: loans.total },
      clearances: { items: clearances.clearances, total: clearances.total },
      writeOffs: { items: writeOffs, total: writeOffs.length },
    });
    setMembers(roster?.members ?? []);
    setItemsOut(roster?.members.reduce((sum, member) => sum + member.total_items, 0));
    setFailedSources(failed);
    setLoading(false);
    setRefreshing(false);
  }, [withMembers]);

  useEffect(() => {
    if (!enabled) return;
    void reload();
    // refreshKey is a deliberate re-run trigger, not a value reload reads.
  }, [reload, enabled, refreshKey]);

  return {
    queues,
    waiting:
      queues.requests.total +
      queues.returns.total +
      queues.overdueLoans.total +
      queues.clearances.total +
      queues.writeOffs.total,
    members,
    itemsOut,
    failedSources,
    loading,
    refreshing,
    reload,
  };
}
