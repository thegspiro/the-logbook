/**
 * Member Gear: pick a member, and see and change everything they hold on one
 * screen (owner decision, 2026-12-26).
 *
 * The list stays beside the member where there is room. On a narrower screen
 * the page shows one or the other. Which member is open is `?user=` in the
 * address, so a link can name one and Back returns to the list. The figures
 * and the hand-out and take-back windows are the Quartermaster header's.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { AlertTriangle, ArrowLeft, ChevronRight, RefreshCw, ScanLine, Search, Users } from 'lucide-react';
import { inventoryService } from '../../../services/api';
import type { MemberInventorySummary } from '../../../services/eventServices';
import { MemberIdScannerModal } from '../../../components/MemberIdScannerModal';
import { OverduePropertyReturnsPanel } from '../../../components/members/OverduePropertyReturnsPanel';
import { Avatar, SkeletonRow } from '../../../components/ux';
import { useInventoryWebSocket } from '../../../hooks/useInventoryWebSocket';
import { useTimezone } from '../../../hooks/useTimezone';
import { useAuthStore } from '../../../stores/authStore';
import { getErrorMessage } from '../../../utils/errorHandling';
import { MemberGearPanel } from '../components/MemberGearPanel';
import { useCounterCompletion, useQuartermasterShell, useRefreshHeader } from '../components/quartermasterShell';
import type { EquipmentRequestItem, ReturnRequestItem } from '../types';
import { memberDisplayName, searchMembers } from '../utils/memberSearch';

type SortOption = 'name' | 'total_items' | 'overdue' | 'assigned';

const SORT_OPTIONS: { value: SortOption; label: string }[] = [
  { value: 'name', label: 'Name (A–Z)' },
  { value: 'total_items', label: 'Most items' },
  { value: 'overdue', label: 'Overdue first' },
  { value: 'assigned', label: 'Most assigned to keep' },
];

/** `searchMembers` answers in name order, which each of these keeps between equals. */
const COMPARE: Record<SortOption, (a: MemberInventorySummary, b: MemberInventorySummary) => number> = {
  name: () => 0,
  total_items: (a, b) => b.total_items - a.total_items,
  overdue: (a, b) => b.overdue_count - a.overdue_count || b.total_items - a.total_items,
  assigned: (a, b) => b.permanent_count - a.permanent_count,
};

/** The phone's fixed top bar; `scroll-mt-20` on the member's pane clears it. */
const TOP_BAR_PX = 80;

const NO_REQUESTS: EquipmentRequestItem[] = [];
const NO_RETURNS: ReturnRequestItem[] = [];

const byRequester = <T extends { requester_id: string }>(rows: T[]): Map<string, T[]> => {
  const grouped = new Map<string, T[]>();
  for (const row of rows) grouped.set(row.requester_id, [...(grouped.get(row.requester_id) ?? []), row]);
  return grouped;
};

/** "Asked for Structural gloves · Bringing 2 back", for the member's row in the list. */
const waitingNotes = (requests: EquipmentRequestItem[], returns: ReturnRequestItem[]): string[] => {
  const notes: string[] = [];
  if (requests.length === 1) notes.push(`Asked for ${requests[0]?.item_name ?? 'gear'}`);
  if (requests.length > 1) notes.push(`Asked for ${requests.length} things`);
  const bringing = returns.reduce((sum, request) => sum + request.quantity_returning, 0);
  if (bringing > 0) notes.push(`Bringing ${bringing} back`);
  return notes;
};

const memberHref = (userId: string) => `/inventory/admin/members?user=${userId}`;

const InventoryMembersPage: React.FC = () => {
  const shell = useQuartermasterShell();
  const tz = useTimezone();
  // Former members' outstanding property is a members.manage list (its
  // endpoints are gated so); a quartermaster without it does not see it.
  // Nor does a shared station, where the server refuses it.
  const atStation = useAuthStore((s) => Boolean(s.user?.station));
  const showsFormerMembers = useAuthStore((s) => s.checkPermission)('members.manage') && !atStation;
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedId = searchParams.get('user') ?? '';

  const [members, setMembers] = useState<MemberInventorySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<SortOption>('name');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  // The list is current members only, and a departure clearance is created
  // after the drop has made the member inactive, so the one person that queue
  // links here is one the list leaves out. Asking for them by id puts them back.
  const [includedId, setIncludedId] = useState(selectedId);
  const selected = members.find((member) => member.user_id === selectedId);
  const needsIncluding = !loading && !error && selectedId !== '' && !selected && includedId !== selectedId;
  useEffect(() => {
    if (needsIncluding) setIncludedId(selectedId);
  }, [needsIncluding, selectedId]);

  const latestLoad = useRef(0);
  const loadMembers = useCallback(async () => {
    const run = ++latestLoad.current;
    setLoading(true);
    try {
      const answer = await inventoryService.getMembersSummary(undefined, includedId || undefined);
      if (run !== latestLoad.current) return;
      setMembers(answer.members);
      setError(null);
    } catch (err: unknown) {
      if (run !== latestLoad.current) return;
      setError(getErrorMessage(err, 'Could not load the member list.'));
    }
    setLoading(false);
  }, [includedId]);

  useEffect(() => {
    void loadMembers();
  }, [loadMembers]);

  const refresh = useCallback(() => {
    void loadMembers();
    setRefreshKey((key) => key + 1);
  }, [loadMembers]);
  useInventoryWebSocket({ onEvent: refresh });
  useCounterCompletion(refresh);
  const refreshHeader = useRefreshHeader();

  const shown = useMemo(() => searchMembers(members, search).sort(COMPARE[sortBy]), [members, search, sortBy]);

  // Where only one of the two is on screen, choosing a member or going back
  // hides the control that was used, and focus would fall to the page body.
  const listRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const openedId = useRef(selectedId);
  const foundId = selected?.user_id ?? '';
  useEffect(() => {
    if (openedId.current === selectedId) return;
    if (selectedId && foundId !== selectedId) return;
    const previousId = openedId.current;
    openedId.current = selectedId;
    if (!selectedId) {
      document.getElementById(`member-gear-${previousId}`)?.focus();
      return;
    }
    const heading = headingRef.current;
    if (!heading) return;
    if (listRef.current?.offsetParent === null) heading.focus({ preventScroll: true });
    // Chosen from far down the list, the member starts above the screen, or
    // under the bar fixed to its top on a phone.
    const pane = paneRef.current;
    if (pane && window.scrollY > 0 && pane.getBoundingClientRect().top < TOP_BAR_PX) {
      pane.scrollIntoView({ block: 'start' });
    }
  }, [selectedId, foundId]);

  if (!shell) return null;

  const { requests, returns } = shell.data.queues;
  // An empty queue hides its rows, so one that failed has to be said.
  const missing = shell.data.failedSources.filter((source) => source === 'gear requests' || source === 'returns');
  const requestsOf = byRequester(requests.items);
  const returnsOf = byRequester(returns.items);
  const listHidden = selectedId !== '' ? 'max-lg:hidden' : '';
  const chosen = selected && { userId: selected.user_id, memberName: memberDisplayName(selected) };

  return (
    <div className="py-6">
      {showsFormerMembers && (
        <div className={listHidden}>
          <OverduePropertyReturnsPanel tz={tz} hideWhenEmpty />
        </div>
      )}

      {missing.length > 0 && (
        <div className="alert-warning mb-5 flex items-center gap-2 text-sm" role="alert">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="flex-1">
            Some of what members are waiting for did not load ({missing.join(', ')}), so more may be waiting than this
            page shows.
          </span>
          <button
            type="button"
            className="touch:min-h-11 touch:min-w-11 font-semibold underline"
            onClick={() => void shell.data.reload()}
          >
            Retry
          </button>
        </div>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-[20rem_minmax(0,1fr)]">
        <div
          ref={listRef}
          className={`card flex flex-col overflow-hidden lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] ${listHidden}`}
        >
          <div className="border-theme-surface-border space-y-3 border-b p-3">
            <div className="flex items-center gap-2">
              <h2 className="text-theme-text-primary flex-1 font-semibold">Members</h2>
              <button
                type="button"
                className="btn-secondary touch:min-h-11 flex min-h-[36px] items-center gap-2 text-sm font-semibold"
                onClick={() => setScannerOpen(true)}
              >
                <ScanLine className="h-4 w-4" aria-hidden="true" />
                Scan ID card
              </button>
              <button
                type="button"
                className="btn-icon"
                aria-label="Refresh members"
                // What members are waiting for comes from the header's queues.
                onClick={() => {
                  refresh();
                  refreshHeader();
                }}
              >
                <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              </button>
            </div>
            <div className="relative">
              <Search
                className="text-theme-text-muted absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Name or number"
                aria-label="Find a member by name or number"
                autoComplete="off"
                className="form-input pl-9"
              />
            </div>
            <select
              value={sortBy}
              onChange={(event) => setSortBy(event.target.value as SortOption)}
              aria-label="Sort members"
              className="form-input"
            >
              {SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          {error && (
            <div className="alert-danger m-3 flex items-center gap-2 text-sm" role="alert">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="flex-1">{error}</span>
              <button
                type="button"
                className="touch:min-h-11 touch:min-w-11 font-semibold underline"
                onClick={() => void loadMembers()}
              >
                Retry
              </button>
            </div>
          )}

          {/* Only when there is nothing to show yet: a live update refreshes
              the list behind the rows. */}
          {members.length === 0 ? (
            loading ? (
              <div className="p-3" role="status" aria-label="Loading members">
                <SkeletonRow />
                <SkeletonRow />
                <SkeletonRow />
              </div>
            ) : (
              !error && <p className="text-theme-text-muted p-4 text-sm">There are no members to show.</p>
            )
          ) : shown.length === 0 ? (
            <p className="text-theme-text-muted p-4 text-sm" role="status">
              No member matches that.
            </p>
          ) : (
            <ul aria-label="Members" className="divide-theme-surface-border divide-y overflow-y-auto">
              {shown.map((member) => {
                const current = member.user_id === selectedId;
                const notes = waitingNotes(
                  requestsOf.get(member.user_id) ?? NO_REQUESTS,
                  returnsOf.get(member.user_id) ?? NO_RETURNS
                );
                const holds =
                  member.total_items === 0
                    ? 'Holds nothing'
                    : `${member.total_items} ${member.total_items === 1 ? 'item' : 'items'}`;
                return (
                  <li key={member.user_id}>
                    <Link
                      id={`member-gear-${member.user_id}`}
                      to={memberHref(member.user_id)}
                      aria-current={current ? 'true' : undefined}
                      className={`hover:bg-theme-surface-hover flex items-center gap-3 border-l-4 px-3 py-2.5 ${
                        current
                          ? 'bg-theme-surface-hover border-l-red-800 dark:border-l-red-400'
                          : 'border-l-transparent'
                      }`}
                    >
                      <span aria-hidden="true">
                        <Avatar
                          size="sm"
                          firstName={member.first_name}
                          preferredName={member.preferred_name}
                          lastName={member.last_name}
                        />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="text-theme-text-primary block text-sm font-semibold wrap-break-word">
                          {memberDisplayName(member)}
                        </span>
                        <span className="text-theme-text-muted block text-xs wrap-break-word">
                          {holds}
                          {member.overdue_count > 0 && (
                            <>
                              {' · '}
                              <span className="font-semibold text-red-800 dark:text-red-200">
                                {member.overdue_count} overdue
                              </span>
                            </>
                          )}
                          {notes.map((note) => ` · ${note}`).join('')}
                        </span>
                      </span>
                      <ChevronRight className="text-theme-text-muted h-4 w-4 shrink-0" aria-hidden="true" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div ref={paneRef} className={`scroll-mt-20 ${selectedId === '' ? 'max-lg:hidden' : 'min-w-0'}`}>
          {selectedId !== '' && (
            <Link
              to="/inventory/admin/members"
              className="text-theme-text-primary touch:min-h-11 mb-3 inline-flex items-center gap-1.5 text-sm font-semibold underline lg:hidden"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              All members
            </Link>
          )}
          {selected && chosen ? (
            <MemberGearPanel
              key={selected.user_id}
              member={selected}
              requests={requestsOf.get(selected.user_id) ?? NO_REQUESTS}
              returns={returnsOf.get(selected.user_id) ?? NO_RETURNS}
              refreshKey={refreshKey}
              headingRef={headingRef}
              onHandOut={() => shell.handOut(chosen)}
              onTakeBack={(recordId) => shell.takeBack(chosen, recordId)}
            />
          ) : (
            <div className="card p-8 text-center">
              <Users className="text-theme-text-muted mx-auto mb-3 h-8 w-8" aria-hidden="true" />
              <p className="text-theme-text-secondary text-sm" role="status">
                {selectedId === ''
                  ? 'Choose a member to see what they hold, and to hand out gear or take it back.'
                  : loading || needsIncluding
                    ? 'Loading this member...'
                    : error
                      ? 'This member did not load.'
                      : 'That member is not in your department’s records.'}
              </p>
            </div>
          )}
        </div>
      </div>

      <MemberIdScannerModal
        isOpen={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onMemberIdentified={(member) => {
          setScannerOpen(false);
          setSearchParams({ user: member.userId });
        }}
      />
    </div>
  );
};

export default InventoryMembersPage;
