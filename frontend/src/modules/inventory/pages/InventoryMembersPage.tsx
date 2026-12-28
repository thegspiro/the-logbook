/**
 * Inventory Members Page — Quartermaster view of all members and their equipment.
 * Expandable cards with bidirectional links to member profiles and item details.
 */
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  Users,
  RefreshCw,
  Search,
  ChevronDown,
  ChevronUp,
  Package,
  AlertTriangle,
  User,
  Loader2,
  ArrowUpDown,
  ArrowDownToLine,
  ArrowUpFromLine,
  ScanLine,
  Ruler,
} from 'lucide-react';
import { inventoryService } from '../../../services/api';
import type {
  MembersInventoryListResponse,
  MemberInventorySummary,
  UserInventoryResponse,
} from '../../../services/eventServices';
import { useAuthStore } from '../../../stores/authStore';
import { getErrorMessage } from '../../../utils/errorHandling';
import { useTimezone } from '../../../hooks/useTimezone';
import { useDeepLinkedRecord } from '../../../hooks/useDeepLinkedRecord';
import { formatDate } from '../../../utils/dateFormatting';
import { displayNameOf } from '../../../utils/memberName';
import { useInventoryWebSocket } from '../../../hooks/useInventoryWebSocket';
import { InventoryScanModal } from '../../../components/InventoryScanModal';
import { VariantCapsules } from '../components/VariantCapsules';
import type { InventoryItem } from '../types';
import { ReturnItemsModal } from '../../../components/ReturnItemsModal';
import { OverduePropertyReturnsPanel } from '../../../components/members/OverduePropertyReturnsPanel';
import { MemberIdScannerModal } from '../../../components/MemberIdScannerModal';
import { useCounterCompletion, useRefreshHeader } from '../components/quartermasterShell';
import { SizePreferencesModal } from '../components/SizePreferencesModal';

type SortOption = 'name' | 'total_items' | 'overdue' | 'assigned';

const SORT_OPTIONS: { value: SortOption; label: string }[] = [
  { value: 'name', label: 'Name (A\u2013Z)' },
  { value: 'total_items', label: 'Total Items' },
  { value: 'overdue', label: 'Overdue First' },
  { value: 'assigned', label: 'Most Assigned' },
];

const CountBadge: React.FC<{ label: string; count: number; color: string }> = ({ label, count, color }) => {
  if (count === 0) return null;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${color}`}>
      {count} {label}
    </span>
  );
};

const InventoryMembersPage: React.FC = () => {
  const tz = useTimezone();
  const canManage = useAuthStore((s) => s.checkPermission)('inventory.manage');
  // Former members' outstanding property is a members.manage list (its
  // endpoints are gated so); a quartermaster without it sees the page as before.
  const canManageMembers = useAuthStore((s) => s.checkPermission)('members.manage');

  const [members, setMembers] = useState<MemberInventorySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchDebounce, setSearchDebounce] = useState('');
  const [sortBy, setSortBy] = useState<SortOption>('name');
  const [expandedUserId, setExpandedUserId] = useState<string | null>(null);
  const [memberDetail, setMemberDetail] = useState<UserInventoryResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  // Which member's panel is open *now*, and which detail request is newest.
  // A response is applied only if it is both: expanding Jane then Bob must not
  // let Jane's slower answer fill Bob's panel, and a refresh after a scan reads
  // the member open when it finishes, not the one open when it started.
  const expandedRef = useRef<string | null>(null);
  const detailSeq = useRef(0);

  // Barcode scan modal (distribution / return)
  const [scanModal, setScanModal] = useState<{
    isOpen: boolean;
    mode: 'distribute' | 'return';
    userId: string;
    memberName: string;
  }>({ isOpen: false, mode: 'distribute', userId: '', memberName: '' });

  // Return modal
  const [returnModal, setReturnModal] = useState<{
    isOpen: boolean;
    userId: string;
    memberName: string;
  }>({ isOpen: false, userId: '', memberName: '' });

  // Size-preferences modal (admin editing a specific member)
  const [sizesTarget, setSizesTarget] = useState<{ userId: string; memberName: string } | null>(null);

  // Member ID scanner modal
  const [memberScannerOpen, setMemberScannerOpen] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setSearchDebounce(searchQuery), 300);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Captured once at mount rather than read per render. The list is
  // active-members-only, and a departure clearance is created *after* the drop
  // has already made the member inactive — so the one person the hub's
  // clearance queue links here to review is the one the default filter leaves
  // out. Asking for them by id puts them back in.
  //
  // It has to be held rather than re-read because `useDeepLinkedRecord` removes
  // the parameter as soon as it resolves; a websocket refresh after that would
  // otherwise reload without the id and drop the row out from under the panel
  // it had just expanded.
  const [linkedSearchParams] = useSearchParams();
  const [linkedUserId] = useState(() => linkedSearchParams.get('user') ?? '');

  const loadMembers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data: MembersInventoryListResponse = await inventoryService.getMembersSummary(
        searchDebounce || undefined,
        linkedUserId || undefined
      );
      setMembers(data.members);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Could not load member equipment. Refresh to try again.'));
    } finally {
      setLoading(false);
    }
  }, [searchDebounce, linkedUserId]);

  useEffect(() => {
    void loadMembers();
  }, [loadMembers]);

  useInventoryWebSocket({
    onEvent: useCallback(() => {
      void loadMembers();
    }, [loadMembers]),
  });

  // "Review" on the inventory hub's attention queue names the member whose
  // departure clearance is outstanding. Declared after handleExpand below
  // would read better, but the hook has to see the list, and handleExpand is
  // what does the work — so it is called through a ref-free arrow here.
  useDeepLinkedRecord(
    'user',
    members,
    (member) => member.user_id,
    (member) => {
      void handleExpand(member.user_id);
    }
  );

  const loadDetail = async (userId: string) => {
    const seq = ++detailSeq.current;
    const current = () => seq === detailSeq.current && expandedRef.current === userId;
    setDetailLoading(true);
    try {
      const detail = await inventoryService.getUserInventory(userId);
      if (current()) setMemberDetail(detail);
    } catch {
      if (current()) setMemberDetail(null);
    } finally {
      if (current()) setDetailLoading(false);
    }
  };

  const handleExpand = async (userId: string) => {
    if (expandedRef.current === userId) {
      expandedRef.current = null;
      detailSeq.current += 1;
      setExpandedUserId(null);
      setMemberDetail(null);
      setDetailLoading(false);
      return;
    }
    expandedRef.current = userId;
    setExpandedUserId(userId);
    setMemberDetail(null);
    await loadDetail(userId);
  };

  const openScanModal = (m: MemberInventorySummary) => {
    setScanModal({
      isOpen: true,
      mode: 'distribute',
      userId: m.user_id,
      memberName: displayNameOf(m) || m.username,
    });
  };

  const handleMemberScanned = (scanned: { userId: string; memberName: string }) => {
    setMemberScannerOpen(false);
    setScanModal({
      isOpen: true,
      mode: 'distribute',
      userId: scanned.userId,
      memberName: scanned.memberName,
    });
  };

  const openReturnModal = (m: MemberInventorySummary) => {
    setReturnModal({
      isOpen: true,
      userId: m.user_id,
      memberName: displayNameOf(m) || m.username,
    });
  };

  const handleScanComplete = async () => {
    await loadMembers();
    const openUserId = expandedRef.current;
    if (openUserId) await loadDetail(openUserId);
  };
  useCounterCompletion(() => void handleScanComplete());
  const refreshHeader = useRefreshHeader();

  const sortedMembers = useMemo(() => {
    const s = [...members];
    switch (sortBy) {
      case 'name':
        s.sort((a, b) => (displayNameOf(a) || a.username).localeCompare(displayNameOf(b) || b.username));
        break;
      case 'total_items':
        s.sort((a, b) => b.total_items - a.total_items);
        break;
      case 'overdue':
        s.sort((a, b) => b.overdue_count - a.overdue_count || b.total_items - a.total_items);
        break;
      case 'assigned':
        s.sort((a, b) => b.permanent_count - a.permanent_count);
        break;
    }
    return s;
  }, [members, sortBy]);

  const membersWithEquipment = members.filter((m) => m.total_items > 0).length;
  const totalAssigned = members.reduce((acc, m) => acc + m.total_items, 0);
  const totalOverdue = members.reduce((acc, m) => acc + m.overdue_count, 0);

  return (
    <div className="max-w-7xl py-8">
      {/* Header */}
      <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-theme-text-primary text-2xl font-bold">Member Equipment</h2>
          <p className="text-theme-text-muted text-sm">View and manage equipment assigned to members</p>
        </div>
        <div className="flex items-center gap-2">
          {canManage && (
            <button
              onClick={() => setMemberScannerOpen(true)}
              className="btn-success btn-md flex items-center gap-2"
              title="Scan a member's digital ID to start assigning items"
            >
              <ScanLine className="h-4 w-4" /> <span className="hidden sm:inline">Scan Member ID</span>
              <span className="sm:hidden">Scan</span>
            </button>
          )}
          <button
            onClick={() => {
              void loadMembers();
            }}
            className="btn-secondary btn-md flex items-center gap-1.5"
            title="Refresh"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>
      </div>

      {/* Stats */}
      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="card-secondary p-4">
          <div className="mb-1 flex items-center gap-2">
            <Users className="text-theme-text-muted h-4 w-4" />
            <p className="text-theme-text-muted text-xs font-medium uppercase">Members with Equipment</p>
          </div>
          <p className="text-theme-text-primary text-2xl font-bold">{membersWithEquipment}</p>
        </div>
        <div className="card-secondary p-4">
          <div className="mb-1 flex items-center gap-2">
            <Package className="text-theme-text-muted h-4 w-4" />
            <p className="text-theme-text-muted text-xs font-medium uppercase">Total Items Assigned</p>
          </div>
          <p className="text-theme-text-primary text-2xl font-bold">{totalAssigned}</p>
        </div>
        <div className="card-secondary p-4">
          <div className="mb-1 flex items-center gap-2">
            <AlertTriangle className="text-theme-text-muted h-4 w-4" />
            <p className="text-theme-text-muted text-xs font-medium uppercase">Overdue Returns</p>
          </div>
          <p
            className={`text-2xl font-bold ${totalOverdue > 0 ? 'text-red-700 dark:text-red-400' : 'text-theme-text-primary'}`}
          >
            {totalOverdue}
          </p>
        </div>
      </div>

      {searchDebounce && (
        <p className="text-theme-text-muted -mt-3 mb-6 text-xs">
          These figures count only the members your search found.
        </p>
      )}

      {canManageMembers && <OverduePropertyReturnsPanel tz={tz} />}

      {/* Search + Sort */}
      <div className="mb-6 flex flex-col items-stretch gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="text-theme-text-muted absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label="Search by name, username, or membership number..."
            placeholder="Search by name, username, or membership number..."
            className="form-input placeholder-theme-text-muted pr-4 pl-10 text-sm"
          />
        </div>
        <div className="flex items-center gap-1.5">
          <ArrowUpDown className="text-theme-text-muted h-4 w-4 shrink-0" />
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortOption)}
            aria-label="Sort members"
            className="form-input py-2 text-sm"
          >
            {SORT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Error */}
      {error && (
        <div className="mb-6 flex items-center gap-3 rounded-lg border border-red-500/30 bg-red-500/10 p-4">
          <AlertTriangle className="h-5 w-5 shrink-0 text-red-700 dark:text-red-400" />
          <p className="flex-1 text-sm text-red-700 dark:text-red-300">{error}</p>
          <button
            onClick={() => {
              void loadMembers();
            }}
            className="touch:min-h-11 flex items-center gap-1 text-sm text-red-700 hover:text-red-500 dark:text-red-400"
          >
            <RefreshCw className="h-4 w-4" /> Retry
          </button>
        </div>
      )}

      {/* Body */}
      {/* Only when there is nothing to show yet: a live update refreshes the
          list behind the rows, and swapping them for a spinner closed the
          member the officer was reading. */}
      {loading && members.length === 0 ? (
        <div className="card-secondary p-12 text-center" role="status" aria-live="polite">
          <Loader2 className="text-theme-text-muted mx-auto mb-3 h-8 w-8 animate-spin" />
          <p className="text-theme-text-secondary text-sm">Loading members...</p>
        </div>
      ) : error ? null : members.length === 0 ? (
        // Not after a failed load: "no members with inventory assignments"
        // beneath the error would state as fact what the page could not read.
        <div className="card-secondary p-12 text-center">
          <Users className="text-theme-text-muted mx-auto mb-3 h-12 w-12" />
          <h2 className="text-theme-text-primary mb-1 text-lg font-semibold">No Members Found</h2>
          <p className="text-theme-text-secondary text-sm">
            {searchQuery ? 'Try adjusting your search.' : 'No members with inventory assignments.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {sortedMembers.map((member) => {
            const isExpanded = expandedUserId === member.user_id;
            const name = displayNameOf(member) || member.username;
            return (
              <div key={member.user_id} className="card-secondary overflow-hidden">
                {/* Row — clicking anywhere expands it for a pointer user. The
                    keyboard and assistive-technology control is the chevron
                    button, because a role="button" row would nest the profile
                    link and the action buttons inside another control. */}
                <div
                  className="hover:bg-theme-surface-hover flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-left transition-colors"
                  onClick={() => {
                    void handleExpand(member.user_id);
                  }}
                >
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    aria-label={`${isExpanded ? 'Hide' : 'Show'} items assigned to ${name}`}
                    className="text-theme-text-muted touch:min-h-11 touch:min-w-11 inline-flex shrink-0 items-center justify-center"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleExpand(member.user_id);
                    }}
                  >
                    {isExpanded ? (
                      <ChevronUp className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                  <User className="text-theme-text-muted h-5 w-5 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        to={`/members/${member.user_id}`}
                        className="text-theme-text-primary touch:min-h-11 inline-flex items-center text-sm font-semibold hover:underline"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {name}
                      </Link>
                      {member.membership_number && (
                        <span className="text-theme-text-muted text-xs">#{member.membership_number}</span>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <CountBadge
                        label="permanent"
                        count={member.permanent_count}
                        color="bg-blue-500/10 text-blue-700 dark:text-blue-400"
                      />
                      <CountBadge
                        label="checked out"
                        count={member.checkout_count}
                        color="bg-yellow-500/10 text-yellow-800 dark:text-yellow-400"
                      />
                      <CountBadge
                        label="issued"
                        count={member.issued_count}
                        color="bg-purple-500/10 text-purple-700 dark:text-purple-400"
                      />
                      {member.overdue_count > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-xs font-semibold text-red-700 dark:text-red-400">
                          <AlertTriangle className="h-3 w-3" />
                          {member.overdue_count} overdue
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <span className="text-theme-text-primary text-lg font-bold">{member.total_items}</span>
                    <p className="text-theme-text-muted text-xs">items</p>
                  </div>
                  {canManage && (
                    <div
                      className="flex shrink-0 flex-col items-stretch gap-1.5 sm:flex-row sm:items-center"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        className="btn-success btn-sm flex items-center justify-center gap-1 active:opacity-80"
                        onClick={() => openScanModal(member)}
                        title="Assign items to this member"
                        aria-label={`Assign items to ${name}`}
                      >
                        <ArrowDownToLine className="h-3.5 w-3.5" /> Assign
                      </button>
                      {member.total_items > 0 && (
                        <button
                          type="button"
                          className="btn-secondary btn-sm flex items-center justify-center gap-1 active:opacity-80"
                          onClick={() => openReturnModal(member)}
                          title="Return items from this member"
                          aria-label={`Return items from ${name}`}
                        >
                          <ArrowUpFromLine className="h-3.5 w-3.5" /> Return
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn-secondary btn-sm flex items-center justify-center gap-1 active:opacity-80"
                        onClick={() =>
                          setSizesTarget({
                            userId: member.user_id,
                            memberName: displayNameOf(member) || member.username,
                          })
                        }
                        title="Edit this member's sizes"
                        aria-label={`Edit sizes for ${name}`}
                      >
                        <Ruler className="h-3.5 w-3.5" /> Sizes
                      </button>
                    </div>
                  )}
                </div>

                {/* Expanded detail */}
                {isExpanded && (
                  <div className="border-theme-surface-border bg-theme-surface-secondary border-t px-4 py-4">
                    {detailLoading ? (
                      <div className="flex items-center justify-center py-6" role="status" aria-live="polite">
                        <Loader2 className="text-theme-text-muted mr-2 h-5 w-5 animate-spin" />
                        <span className="text-theme-text-muted text-sm">Loading inventory details...</span>
                      </div>
                    ) : memberDetail ? (
                      <div className="space-y-5">
                        {/* Permanent */}
                        {memberDetail.permanent_assignments.length > 0 && (
                          <div>
                            <h4 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-blue-700 uppercase dark:text-blue-400">
                              <Package className="h-3.5 w-3.5" /> Permanent Assignments (
                              {memberDetail.permanent_assignments.length})
                            </h4>
                            <div className="card-grid gap-2 [--card-grid-min:18rem]">
                              {memberDetail.permanent_assignments.map((it) => (
                                <div key={it.assignment_id} className="card-secondary p-3">
                                  <Link
                                    to={`/inventory/items/${it.item_id}`}
                                    className="text-theme-text-primary touch:min-h-11 inline-flex items-center text-sm font-medium hover:underline"
                                  >
                                    {it.item_name}
                                  </Link>
                                  <div className="text-theme-text-muted mt-1 flex flex-wrap items-center gap-3 text-xs">
                                    {it.serial_number && (
                                      <span className="font-mono break-all">SN: {it.serial_number}</span>
                                    )}
                                    {it.asset_tag && <span className="font-mono break-all">AT: {it.asset_tag}</span>}
                                    <span className="capitalize">{it.condition.replace(/_/g, ' ')}</span>
                                    <span>Assigned {formatDate(it.assigned_date, tz)}</span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                        {/* Checkouts */}
                        {memberDetail.active_checkouts.length > 0 && (
                          <div>
                            <h4 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-yellow-700 uppercase dark:text-yellow-400">
                              <Package className="h-3.5 w-3.5" /> Active Checkouts (
                              {memberDetail.active_checkouts.length})
                            </h4>
                            <div className="card-grid gap-2 [--card-grid-min:18rem]">
                              {memberDetail.active_checkouts.map((it) => (
                                <div
                                  key={it.checkout_id}
                                  className={`card-secondary p-3 ${it.is_overdue ? 'border-red-500/40 bg-red-500/5' : ''}`}
                                >
                                  <Link
                                    to={`/inventory/items/${it.item_id}`}
                                    className="text-theme-text-primary touch:min-h-11 inline-flex items-center text-sm font-medium hover:underline"
                                  >
                                    {it.item_name}
                                  </Link>
                                  <div className="text-theme-text-muted mt-1 flex flex-wrap items-center gap-3 text-xs">
                                    <span>Out: {formatDate(it.checked_out_at, tz)}</span>
                                    {it.expected_return_at && <span>Due: {formatDate(it.expected_return_at, tz)}</span>}
                                    {it.is_overdue && (
                                      <span className="font-semibold text-red-700 dark:text-red-400">OVERDUE</span>
                                    )}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                        {/* Issued */}
                        {memberDetail.issued_items.length > 0 && (
                          <div>
                            <h4 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-purple-700 uppercase dark:text-purple-400">
                              <Package className="h-3.5 w-3.5" /> Issued Items ({memberDetail.issued_items.length})
                            </h4>
                            <div className="card-grid gap-2 [--card-grid-min:18rem]">
                              {memberDetail.issued_items.map((it) => (
                                <div key={it.issuance_id} className="card-secondary p-3">
                                  <Link
                                    to={`/inventory/items/${it.item_id}`}
                                    className="text-theme-text-primary touch:min-h-11 inline-flex items-center text-sm font-medium hover:underline"
                                  >
                                    {it.item_name}
                                  </Link>
                                  <div className="text-theme-text-muted mt-1 flex flex-wrap items-center gap-3 text-xs">
                                    <span>Qty: {it.quantity_issued}</span>
                                    <VariantCapsules item={{ size: it.size } as InventoryItem} />
                                    <span>{formatDate(it.issued_at, tz)}</span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                        {memberDetail.permanent_assignments.length === 0 &&
                          memberDetail.active_checkouts.length === 0 &&
                          memberDetail.issued_items.length === 0 && (
                            <p className="text-theme-text-muted py-4 text-center text-sm">
                              No items currently assigned to this member.
                            </p>
                          )}
                      </div>
                    ) : (
                      <p className="text-theme-text-muted py-4 text-center text-sm">Unable to load details.</p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Barcode Scan Modal (Assign) */}
      <InventoryScanModal
        isOpen={scanModal.isOpen}
        onClose={() => setScanModal((prev) => ({ ...prev, isOpen: false }))}
        mode={scanModal.mode}
        userId={scanModal.userId}
        memberName={scanModal.memberName}
        onComplete={() => {
          void handleScanComplete();
          refreshHeader();
        }}
      />

      {/* Return Items Modal */}
      <ReturnItemsModal
        isOpen={returnModal.isOpen}
        onClose={() => setReturnModal((prev) => ({ ...prev, isOpen: false }))}
        userId={returnModal.userId}
        memberName={returnModal.memberName}
        onComplete={() => {
          void handleScanComplete();
          refreshHeader();
        }}
      />

      {/* Member ID Scanner Modal */}
      <MemberIdScannerModal
        isOpen={memberScannerOpen}
        onClose={() => setMemberScannerOpen(false)}
        onMemberIdentified={handleMemberScanned}
      />

      <SizePreferencesModal
        isOpen={sizesTarget !== null}
        onClose={() => setSizesTarget(null)}
        userId={sizesTarget?.userId}
        memberName={sizesTarget?.memberName}
      />
    </div>
  );
};

export default InventoryMembersPage;
