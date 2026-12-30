/**
 * Ballot Builder Component
 *
 * Secretary interface for creating and configuring ballot items.
 * Supports pre-built templates for common items (membership approvals,
 * officer elections, general resolutions) and custom ballot items.
 * Each item can have per-item voter eligibility, attendance requirements,
 * and victory condition overrides.
 *
 * Uses @dnd-kit for drag-and-drop reordering with keyboard accessibility.
 */

import React, { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import toast from 'react-hot-toast';
import { useConfirm } from '../contexts/ConfirmContext';
import { DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import type { DragEndEvent, DragStartEvent } from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
  arrayMove,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  GripVertical,
  ChevronDown,
  Plus,
  Trash2,
  Users,
  UserPlus,
  Vote,
  FileText,
  LayoutTemplate,
  Save,
  PenLine,
  Loader2,
  X,
} from 'lucide-react';
import { electionService } from '../services/api';
import { DEFAULT_ELIGIBILITY, VOTER_TYPE_OPTIONS, itemRulesLabel } from '../modules/elections/eligibilityRules';
import { BallotItemVoterRules } from '../modules/elections/components/BallotItemVoterRules';
import type {
  Election,
  BallotItem,
  BallotTemplate,
  ElectionEligibilityRules,
  VoterRow,
  EligibilityDefaults,
  SavedBallotTemplate,
  VictoryCondition,
} from '../types/election';
import { getErrorMessage } from '../utils/errorHandling';
import {
  bottomNavInset,
  fixedHeaderInset,
  placePopover,
  rootFontSizePx,
  type PopoverPlacement,
} from '../utils/popoverPlacement';
import { ElectionStatus, VoteType, BallotItemType, VictoryCondition as VC, VotingMethod } from '../constants/enums';

// ─── Type color/icon/label maps ─────────────────────────────────

const BALLOT_TYPE_COLORS: Record<string, string> = {
  membership_approval: 'text-emerald-800 dark:text-emerald-400 bg-emerald-500/10 border border-emerald-500/30',
  officer_election: 'text-purple-700 dark:text-purple-400 bg-purple-500/10 border border-purple-500/30',
  general_vote: 'text-blue-700 dark:text-blue-400 bg-blue-500/10 border border-blue-500/30',
};

const BALLOT_TYPE_ICONS: Record<string, React.ElementType> = {
  membership_approval: Users,
  officer_election: Vote,
  general_vote: FileText,
};

const BALLOT_TYPE_LABELS: Record<string, string> = {
  membership_approval: 'Membership Approval',
  officer_election: 'Officer Election',
  general_vote: 'General Vote',
};

// ─── Shared constants ───────────────────────────────────────────

const VICTORY_CONDITION_OPTIONS: { value: VictoryCondition; label: string }[] = [
  { value: VC.MOST_VOTES, label: 'Most Votes (Plurality)' },
  { value: VC.MAJORITY, label: 'Majority (>50%)' },
  { value: VC.SUPERMAJORITY, label: 'Supermajority' },
  { value: VC.TWO_THIRDS, label: 'Two-thirds (exactly 2/3)' },
  { value: VC.THRESHOLD, label: 'Threshold' },
];

const inputClass = 'form-input';
const selectClass = inputClass;
const labelClass = 'form-label';

/** Generates a unique ID for new ballot items using timestamp + random suffix. */
const generateId = () => `item_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

// ─── Helpers ────────────────────────────────────────────────────

/**
 * Converts an array of voter type codes (e.g. ['regular', 'life']) into
 * a human-readable label by looking up each code in VOTER_TYPE_OPTIONS.
 */
const getVoterTypeLabel = (types: string[]) => {
  if (types.includes('all')) return 'All Members';
  return types
    .map((t) => {
      const opt = VOTER_TYPE_OPTIONS.find((o) => o.value === t);
      return opt ? opt.label : t;
    })
    .join(', ');
};

/**
 * Returns a human-readable label for a ballot item's per-item victory condition
 * override, or null if the item uses the election default.
 */
const getVictoryLabel = (item: BallotItem) => {
  if (!item.victory_condition) return null;
  switch (item.victory_condition) {
    case VC.SUPERMAJORITY:
      return `Supermajority (${item.victory_percentage ?? 67}%)`;
    case VC.MAJORITY:
      return 'Majority (>50%)';
    case VC.TWO_THIRDS:
      return 'Two-thirds';
    case VC.THRESHOLD:
      return `Threshold (${item.victory_percentage ?? ''}%)`;
    default:
      return 'Most Votes';
  }
};

// ─── SortableBallotCard ─────────────────────────────────────────

interface QueuedBallotEdit {
  edit: (items: BallotItem[]) => BallotItem[];
  optimistic: boolean;
  settings?: Pick<Election, 'voting_method' | 'allow_write_ins'>;
  resolve: (saved: boolean) => void;
}

interface SortableBallotCardProps {
  item: BallotItem;
  index: number;
  isExpanded: boolean;
  isDeleteConfirm: boolean;
  isLocked: boolean;
  saving: boolean;
  election: Election;
  /** The department's regular voter rules, where custom item rules start. */
  fallbackRules: ElectionEligibilityRules;
  voterRows?: VoterRow[] | undefined;
  onToggleExpand: (id: string) => void;
  onRequestDelete: (id: string) => void;
  onConfirmDelete: (id: string) => void;
  onCancelDelete: () => void;
  onUpdateItem: (id: string, updates: Partial<BallotItem>) => void;
  /** Election positions no other ballot item is linked to yet. */
  availablePositions: string[];
}

const SortableBallotCard: React.FC<SortableBallotCardProps> = ({
  item,
  index,
  isExpanded,
  isDeleteConfirm,
  isLocked,
  saving,
  election,
  fallbackRules,
  voterRows,
  onToggleExpand,
  onRequestDelete,
  onConfirmDelete,
  onCancelDelete,
  onUpdateItem,
  availablePositions,
}) => {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id });
  const { confirm } = useConfirm();

  const contentRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | undefined>(0);

  useEffect(() => {
    if (!contentRef.current) return undefined;

    if (isExpanded) {
      const contentHeight = contentRef.current.scrollHeight;
      setHeight(contentHeight);
      const timer = setTimeout(() => setHeight(undefined), 200);
      return () => clearTimeout(timer);
    } else {
      const contentHeight = contentRef.current.scrollHeight;
      setHeight(contentHeight);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => setHeight(0));
      });
      return undefined;
    }
  }, [isExpanded]);

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
    zIndex: isDragging ? 10 : undefined,
  };

  const TypeIcon = BALLOT_TYPE_ICONS[item.type] ?? FileText;
  const typeColor = BALLOT_TYPE_COLORS[item.type] ?? BALLOT_TYPE_COLORS.general_vote;
  const typeLabel = BALLOT_TYPE_LABELS[item.type] ?? item.type;
  const victoryLabel = getVictoryLabel(item);

  const hasOverride = !!item.victory_condition;
  // Instant runoff reads no victory condition, and the server refuses one on
  // a ranked candidate race. A leftover override stays visible so it can be
  // switched off.
  const isRankedRace =
    item.vote_type === VoteType.CANDIDATE_SELECTION &&
    (item.voting_method || election.voting_method) === VotingMethod.RANKED_CHOICE;

  // A race with no position of its own may still be linked to one by its
  // title or id, which is how its nominees are matched.
  const needsPosition =
    !item.position && !(election.positions ?? []).some((pos) => pos === item.title || pos === item.id);

  // Turning a question into a ranked candidate race would carry its victory
  // condition into a race that instant runoff decides, which the server
  // refuses. The switch says so and clears the override in the same save.
  const handleVoteTypeChange = async (voteType: string) => {
    const becomesRankedRace =
      voteType === VoteType.CANDIDATE_SELECTION &&
      (item.voting_method || election.voting_method) === VotingMethod.RANKED_CHOICE;
    if (!becomesRankedRace || !hasOverride) {
      onUpdateItem(item.id, { vote_type: voteType });
      return;
    }
    const ok = await confirm({
      title: 'Remove this item’s victory condition?',
      message: `A ranked candidate race is decided by instant runoff, so the item’s own rule (${victoryLabel ?? 'override'}) will be removed.`,
      confirmLabel: 'Switch and remove it',
      cancelLabel: 'Keep Approve / Deny',
    });
    if (!ok) return;
    onUpdateItem(item.id, { vote_type: voteType, victory_condition: undefined, victory_percentage: undefined });
  };

  return (
    <div ref={setNodeRef} style={style} className="group">
      <div className="card-secondary @container overflow-hidden transition">
        {/* ── Collapsed header row ── */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
          {/* Drag handle */}
          {!isLocked && (
            <button
              type="button"
              className="text-theme-text-muted shrink-0 cursor-grab touch-none active:cursor-grabbing"
              aria-label="Drag to reorder"
              {...attributes}
              {...listeners}
            >
              <GripVertical className="h-5 w-5" />
            </button>
          )}

          {/* Number circle */}
          <span className="bg-theme-surface-hover text-theme-text-secondary flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-bold">
            {index + 1}
          </span>

          {/* Badges wrap among themselves, so they never push the action
              buttons off the first line. */}
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5 @2xl:flex-none">
            {/* Type badge */}
            <span className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium ${typeColor}`}>
              <TypeIcon className="h-3.5 w-3.5" />
              {typeLabel}
            </span>

            {/* From application badge */}
            {item.prospect_package_id && (
              <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:text-amber-400">
                <UserPlus className="h-3 w-3" />
                Application
              </span>
            )}
            {item.withdrawn_at && (
              <span className="inline-flex items-center rounded-md border border-red-500/30 bg-red-500/10 px-1.5 py-0.5 text-[10px] font-medium text-red-800 dark:text-red-300">
                Vote called off
              </span>
            )}
          </div>

          {/* Title. Shares the row only in a card of 42rem or more: in a
              phone's card, or a tablet's beside the side navigation, the
              badges and action buttons left a one-row title zero pixels
              wide, so there it takes a line of its own under them, aligned
              with the summary pills. */}
          <span
            className="text-theme-text-primary order-last min-w-0 basis-full pl-[3.25rem] font-medium break-words @max-2xl:line-clamp-2 @2xl:order-none @2xl:flex-1 @2xl:truncate @2xl:pl-0"
            title={item.title}
          >
            {item.title}
          </span>

          {/* Action buttons */}
          <div className="flex shrink-0 items-center gap-1">
            {/* Expand / collapse */}
            <button
              type="button"
              onClick={() => onToggleExpand(item.id)}
              className="text-theme-text-muted hover:bg-theme-surface-hover hover:text-theme-text-secondary flex min-h-[36px] min-w-[36px] items-center justify-center rounded-md transition-colors"
              aria-expanded={isExpanded}
              aria-label={isExpanded ? 'Collapse' : 'Expand'}
            >
              <ChevronDown className={`h-4 w-4 transition-transform duration-200 ${isExpanded ? 'rotate-180' : ''}`} />
            </button>

            {/* Delete */}
            {!isLocked && (
              <>
                {isDeleteConfirm ? (
                  <span className="flex items-center gap-1" aria-live="polite">
                    <button
                      type="button"
                      onClick={() => onConfirmDelete(item.id)}
                      disabled={saving}
                      className="rounded-md border border-red-500/30 bg-red-500/10 px-2 py-1 text-xs font-medium text-red-700 transition-colors hover:bg-red-500/20 dark:text-red-400"
                    >
                      Confirm?
                    </button>
                    <button
                      type="button"
                      onClick={onCancelDelete}
                      className="text-theme-text-muted hover:bg-theme-surface-hover flex min-h-[36px] min-w-[36px] items-center justify-center rounded-md transition-colors"
                      aria-label="Cancel delete"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => onRequestDelete(item.id)}
                    disabled={saving}
                    className="text-theme-text-muted flex min-h-[36px] min-w-[36px] items-center justify-center rounded-md transition hover:text-red-600 dark:hover:text-red-400 pointer-fine:opacity-0 pointer-fine:group-focus-within:opacity-100 pointer-fine:group-hover:opacity-100"
                    aria-label="Delete item"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* ── Summary pills (collapsed only) ── */}
        {!isExpanded && (
          <div className="flex flex-wrap gap-1.5 px-4 pb-3 pl-[4.25rem]">
            <span className="bg-theme-surface-secondary text-theme-text-muted rounded-md px-2 py-0.5 text-[11px]">
              {item.vote_type === VoteType.APPROVAL ? 'Approve/Deny Vote' : 'Candidate Selection'}
            </span>
            <span className="bg-theme-surface-secondary text-theme-text-muted rounded-md px-2 py-0.5 text-[11px]">
              {getVoterTypeLabel(item.eligible_voter_types)}
            </span>
            {item.require_attendance && (
              <span className="rounded-md bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-800 dark:text-amber-400">
                Attendance Req.
              </span>
            )}
            {itemRulesLabel(item) && (
              <span className="bg-theme-surface-secondary text-theme-text-muted rounded-md px-2 py-0.5 text-[11px]">
                {itemRulesLabel(item)}
              </span>
            )}
            {victoryLabel ? (
              <span className="rounded-md bg-green-500/10 px-2 py-0.5 text-[11px] text-green-800 dark:text-green-400">
                {victoryLabel}
              </span>
            ) : (
              <span className="bg-theme-surface-secondary text-theme-text-muted rounded-md px-2 py-0.5 text-[11px]">
                Election default
              </span>
            )}
          </div>
        )}

        {/* ── Expanded config panel ── */}
        <div
          ref={contentRef}
          style={{ height: height !== undefined ? `${height}px` : 'auto' }}
          className="overflow-hidden transition-[height] duration-200 ease-in-out"
        >
          <div className="border-theme-surface-border bg-theme-surface-secondary/50 ml-12 border-t px-4 py-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {/* Title */}
              <div className="sm:col-span-2">
                <label htmlFor={`ballot-item-title-${item.id}`} className={labelClass}>
                  Title
                </label>
                <input
                  id={`ballot-item-title-${item.id}`}
                  type="text"
                  className={inputClass}
                  value={item.title}
                  onChange={(e) => onUpdateItem(item.id, { title: e.target.value })}
                  disabled={isLocked}
                />
              </div>

              {/* Description */}
              <div className="sm:col-span-2">
                <label htmlFor={`ballot-item-description-${item.id}`} className={labelClass}>
                  Description
                </label>
                <textarea
                  id={`ballot-item-description-${item.id}`}
                  className={inputClass}
                  rows={2}
                  value={item.description ?? ''}
                  onChange={(e) =>
                    onUpdateItem(item.id, {
                      description: e.target.value || undefined,
                    })
                  }
                  disabled={isLocked}
                  placeholder="Optional description..."
                />
              </div>

              {/* Item Type */}
              <div>
                <label htmlFor={`ballot-item-item-type-${item.id}`} className={labelClass}>
                  Item Type
                </label>
                <select
                  id={`ballot-item-item-type-${item.id}`}
                  className={selectClass}
                  value={item.type}
                  onChange={(e) => onUpdateItem(item.id, { type: e.target.value })}
                  disabled={isLocked}
                >
                  <option value={BallotItemType.GENERAL_VOTE}>General Vote</option>
                  <option value={BallotItemType.MEMBERSHIP_APPROVAL}>Membership Approval</option>
                  <option value={BallotItemType.OFFICER_ELECTION}>Officer Election</option>
                </select>
              </div>

              {/* Vote Type */}
              <div>
                <label htmlFor={`ballot-item-vote-type-${item.id}`} className={labelClass}>
                  Vote Type
                </label>
                <select
                  id={`ballot-item-vote-type-${item.id}`}
                  className={selectClass}
                  value={item.vote_type}
                  onChange={(e) => void handleVoteTypeChange(e.target.value)}
                  disabled={isLocked}
                >
                  <option value={VoteType.APPROVAL}>Approve / Deny</option>
                  <option value={VoteType.CANDIDATE_SELECTION}>Candidate Selection</option>
                </select>
              </div>

              {/* A race takes its nominees from a configured position, so a
                  question turned into a race needs one picked here. */}
              {item.vote_type === VoteType.CANDIDATE_SELECTION && (election.positions?.length ?? 0) > 0 && (
                <div>
                  <label htmlFor={`ballot-item-position-${item.id}`} className={labelClass}>
                    Position
                  </label>
                  <select
                    id={`ballot-item-position-${item.id}`}
                    className={selectClass}
                    value={item.position ?? ''}
                    onChange={(e) => onUpdateItem(item.id, { position: e.target.value || undefined })}
                    disabled={isLocked}
                    aria-describedby={needsPosition ? `ballot-item-position-hint-${item.id}` : undefined}
                  >
                    <option value="">Select position...</option>
                    {item.position && <option value={item.position}>{item.position}</option>}
                    {availablePositions.map((pos) => (
                      <option key={pos} value={pos}>
                        {pos}
                      </option>
                    ))}
                  </select>
                  {needsPosition && (
                    <p id={`ballot-item-position-hint-${item.id}`} className="text-theme-text-muted mt-1 text-xs">
                      Candidates are nominated for a position. Pick the one this race fills.
                    </p>
                  )}
                </div>
              )}

              {/* Who Can Vote */}
              <div>
                <label htmlFor={`ballot-item-who-can-vote-${item.id}`} className={labelClass}>
                  Who Can Vote
                </label>
                <select
                  id={`ballot-item-who-can-vote-${item.id}`}
                  className={selectClass}
                  value={item.eligible_voter_types.join(',')}
                  onChange={(e) =>
                    onUpdateItem(item.id, {
                      eligible_voter_types: e.target.value.split(','),
                    })
                  }
                  disabled={isLocked}
                >
                  {VOTER_TYPE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Attendance */}
              <div className="flex items-center gap-3 self-end pb-2">
                <input
                  type="checkbox"
                  id={`attendance_${item.id}`}
                  checked={item.require_attendance ?? true}
                  onChange={(e) => onUpdateItem(item.id, { require_attendance: e.target.checked })}
                  disabled={isLocked}
                  className="border-theme-input-border h-4 w-4 rounded text-red-600"
                />
                <label htmlFor={`attendance_${item.id}`} className="text-theme-text-secondary text-sm">
                  Require meeting attendance
                </label>
              </div>
            </div>

            {/* ── Voter Rules (the carve-out) ── */}
            <div className="border-theme-surface-border mt-4 border-t pt-4">
              <h4 className="text-theme-text-muted mb-3 text-xs font-semibold tracking-wider uppercase">Voter Rules</h4>
              <BallotItemVoterRules
                item={item}
                electionRules={election.eligibility_rules}
                fallbackRules={fallbackRules}
                voterRows={voterRows}
                disabled={isLocked || saving}
                onApply={(updates) => onUpdateItem(item.id, updates)}
              />
            </div>

            {/* ── Approval Rules ── */}
            <div className="border-theme-surface-border mt-4 border-t pt-4">
              <h4 className="text-theme-text-muted mb-3 text-xs font-semibold tracking-wider uppercase">
                Approval Rules
              </h4>
              {isRankedRace && (
                <p className="text-theme-text-muted mb-3 text-sm">
                  Decided by instant runoff: the candidate holding a majority of the ballots still counted wins, so this
                  race cannot set its own victory condition.
                </p>
              )}
              {(!isRankedRace || hasOverride) && (
                <div className="mb-3 flex items-center gap-3">
                  <input
                    type="checkbox"
                    id={`override_${item.id}`}
                    checked={hasOverride}
                    onChange={(e) => {
                      if (e.target.checked) {
                        const condition = election.victory_condition ?? VC.MOST_VOTES;
                        const needsPercentage = condition === VC.SUPERMAJORITY || condition === VC.THRESHOLD;
                        onUpdateItem(item.id, {
                          victory_condition: condition,
                          // The percentage input renders "?? 67" as its default,
                          // and the backend rejects a supermajority item with no
                          // percentage (422) — persist the displayed default so
                          // what the user sees is what is submitted.
                          victory_percentage: needsPercentage
                            ? (election.victory_percentage ?? 67)
                            : election.victory_percentage,
                        });
                      } else {
                        onUpdateItem(item.id, {
                          victory_condition: undefined,
                          victory_percentage: undefined,
                        });
                      }
                    }}
                    disabled={isLocked}
                    className="border-theme-input-border h-4 w-4 rounded text-red-600"
                  />
                  <label htmlFor={`override_${item.id}`} className="text-theme-text-secondary text-sm">
                    Override election default
                  </label>
                </div>
              )}

              {isRankedRace && !hasOverride ? null : hasOverride ? (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor={`ballot-item-victory-condition-${item.id}`} className={labelClass}>
                      Victory Condition
                    </label>
                    <select
                      id={`ballot-item-victory-condition-${item.id}`}
                      className={selectClass}
                      value={item.victory_condition ?? VC.MOST_VOTES}
                      onChange={(e) => {
                        const condition = e.target.value as VictoryCondition;
                        const updates: Partial<BallotItem> = { victory_condition: condition };
                        // Switching to a percentage-based condition must also
                        // persist the input's displayed default (67) — the
                        // backend 422s a supermajority item with no percentage.
                        if (
                          (condition === VC.SUPERMAJORITY || condition === VC.THRESHOLD) &&
                          item.victory_percentage == null
                        ) {
                          updates.victory_percentage = 67;
                        }
                        // Two-thirds is an exact fraction with no percentage;
                        // a leftover one would print beside it on the
                        // pre-meeting package as though it were the bar.
                        if (condition === VC.TWO_THIRDS) {
                          updates.victory_percentage = undefined;
                        }
                        onUpdateItem(item.id, updates);
                      }}
                      disabled={isLocked}
                    >
                      {VICTORY_CONDITION_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  {(item.victory_condition === VC.SUPERMAJORITY || item.victory_condition === VC.THRESHOLD) && (
                    <div>
                      <label htmlFor={`ballot-item-percentage-${item.id}`} className={labelClass}>
                        Percentage
                      </label>
                      <input
                        inputMode="decimal"
                        id={`ballot-item-percentage-${item.id}`}
                        type="number"
                        className={inputClass}
                        min={1}
                        max={100}
                        value={item.victory_percentage ?? 67}
                        onChange={(e) =>
                          onUpdateItem(item.id, {
                            // Clearing the field displays 67 (the "?? 67"
                            // above), so persist 67 rather than undefined —
                            // an unset percentage on a supermajority item is
                            // a guaranteed 422.
                            victory_percentage: parseInt(e.target.value, 10) || 67,
                          })
                        }
                        disabled={isLocked}
                      />
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-theme-text-muted text-sm">
                  Using election default:{' '}
                  <span className="text-theme-text-secondary font-medium">
                    {VICTORY_CONDITION_OPTIONS.find((o) => o.value === election.victory_condition)?.label ??
                      election.victory_condition}
                  </span>
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

// ─── Main BallotBuilder ─────────────────────────────────────────

interface BallotBuilderProps {
  electionId: string;
  election: Election;
  onUpdate: (updatedElection: Election) => void;
  /**
   * The department's eligibility defaults from Election Settings. New and
   * custom items start from them; omitted (a member without
   * `elections.manage`, or settings still loading), the built-in defaults
   * apply — every member, check-in required.
   */
  eligibilityDefaults?: EligibilityDefaults | undefined;
  /** The department's member types and tiers, so an item's rules name them. */
  voterRows?: VoterRow[] | undefined;
  /**
   * Told whenever ballot changes start or finish saving, so the page can
   * keep the election from opening on a ballot that is still being written.
   */
  onPendingSavesChange?: ((pending: boolean) => void) | undefined;
}

/** The template picker's width where the screen allows it. */
const TEMPLATE_POPOVER_WIDTH_REM = 28;

export const BallotBuilder: React.FC<BallotBuilderProps> = ({
  electionId,
  election,
  onUpdate,
  eligibilityDefaults = DEFAULT_ELIGIBILITY,
  voterRows,
  onPendingSavesChange,
}) => {
  const blankCustomForm = useCallback(
    (): Partial<BallotItem> => ({
      type: 'general_vote',
      vote_type: 'approval',
      eligible_voter_types: [...eligibilityDefaults.default_voter_types],
      require_attendance: eligibilityDefaults.default_require_attendance,
    }),
    [eligibilityDefaults]
  );
  /**
   * Set the custom item's position, and when the department has said who
   * votes for that position, its voter types with it. Matched without regard
   * to case or spacing, as the backend matches it on create.
   */
  const withPosition = (prev: Partial<BallotItem>, position: string | undefined): Partial<BallotItem> => {
    const key = position?.trim().toLowerCase();
    const mapped = key
      ? Object.entries(eligibilityDefaults.position_voter_types).find(
          ([name]) => name.trim().toLowerCase() === key
        )?.[1]
      : undefined;
    return {
      ...prev,
      position,
      ...(mapped ? { eligible_voter_types: [...mapped] } : {}),
    };
  };
  const [templates, setTemplates] = useState<BallotTemplate[]>([]);
  const [savedTemplates, setSavedTemplates] = useState<SavedBallotTemplate[]>([]);
  const [ballotItems, setBallotItems] = useState<BallotItem[]>(election.ballot_items || []);
  const [saving, setSaving] = useState(false);
  // Ballot writes replace the whole list, and typing writes on every
  // keystroke, so writes are serialized: each change is queued as an edit
  // and applied to the ballot as the server last accepted it at the moment
  // it is sent. The screen shows that ballot with the queued edits on top.
  // A refused write drops only its own edits, so an item another write added
  // meanwhile, or text typed after it, is never lost or overwritten.
  const acceptedItemsRef = useRef<BallotItem[]>(election.ballot_items || []);
  // Every item id this builder has held, deleted ones included.
  const knownItemIdsRef = useRef<Set<string>>(new Set((election.ballot_items || []).map((item) => item.id)));
  const saveQueueRef = useRef<QueuedBallotEdit[]>([]);
  const drainingRef = useRef(false);
  // A whole-ballot replacement (a saved template) gives every item a new id,
  // so an edit to an outgoing card would match nothing once it lands. The
  // cards are locked until it settles.
  const [replacingBallot, setReplacingBallot] = useState(false);
  // Items shown while their add is still saving. Their cards are read-only
  // until it lands: if the add is refused, an edit queued against the item
  // would match nothing and be lost behind a success toast.
  const [pendingAddIds, setPendingAddIds] = useState<ReadonlySet<string>>(new Set());
  const onPendingSavesChangeRef = useRef(onPendingSavesChange);
  onPendingSavesChangeRef.current = onPendingSavesChange;

  // Template popover
  const [showTemplatePopover, setShowTemplatePopover] = useState(false);
  const [selectedTemplate, setSelectedTemplate] = useState<BallotTemplate | null>(null);
  const [templateNameInput, setTemplateNameInput] = useState('');
  const [showSaveTemplate, setShowSaveTemplate] = useState(false);
  const [savedTemplateName, setSavedTemplateName] = useState('');
  const [pendingSavedTemplateId, setPendingSavedTemplateId] = useState<string | null>(null);
  const [pendingDeleteTemplateId, setPendingDeleteTemplateId] = useState<string | null>(null);
  const templateRef = useRef<HTMLDivElement>(null);
  const templateButtonRef = useRef<HTMLButtonElement>(null);
  const [templatePlacement, setTemplatePlacement] = useState<PopoverPlacement | null>(null);

  // Custom item form
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customForm, setCustomForm] = useState<Partial<BallotItem>>(blankCustomForm);
  // Settings arrive after the first render; a form nobody has touched yet
  // takes them up.
  const customFormOpenRef = useRef(false);
  useEffect(() => {
    if (!customFormOpenRef.current) setCustomForm(blankCustomForm());
  }, [blankCustomForm]);
  useEffect(() => {
    customFormOpenRef.current = showCustomForm;
  });

  // Card interaction state
  const [expandedItemId, setExpandedItemId] = useState<string | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  // While voting is OPEN the backend rejects every ballot_items update (only
  // end_date may change), so structural edits — including "Replace" from a
  // saved template — must be locked too, not just for CLOSED/CANCELLED.
  // Offering them produced a guaranteed error toast after user confirmation.
  const isLocked =
    election.status === ElectionStatus.OPEN ||
    election.status === ElectionStatus.CLOSED ||
    election.status === ElectionStatus.CANCELLED;

  // Positions already used by existing ballot items (one ballot item per
  // position). A race saved without a position takes its nominees by its
  // title or id (ballot_item_candidate_positions on the server,
  // candidatesForItem on the ballot), so those claim a position too.
  const usedPositions = useMemo(() => {
    const used = new Set<string>();
    for (const item of ballotItems) {
      if (item.position) used.add(item.position);
      else if (item.vote_type === VoteType.CANDIDATE_SELECTION) {
        used.add(item.title);
        used.add(item.id);
      }
    }
    return used;
  }, [ballotItems]);

  // Available positions that haven't been added to the ballot yet
  const availablePositions = useMemo(
    () => (election.positions || []).filter((pos) => !usedPositions.has(pos)),
    [election.positions, usedPositions]
  );

  // ── Sensors ──
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  // ── Load templates ──
  useEffect(() => {
    void loadTemplates();
  }, []);

  // Close template popover on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (templateRef.current && !templateRef.current.contains(e.target as Node)) {
        setShowTemplatePopover(false);
        setSelectedTemplate(null);
      }
    };
    if (showTemplatePopover) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
    return undefined;
  }, [showTemplatePopover]);

  // Where the template picker opens, measured from its button each time it
  // opens and again on resize. A panel fixed above and right-aligned to the
  // button ran past the top of the screen on the election's ballot page, and
  // off its left edge on a phone, where nothing can scroll to it; see
  // utils/popoverPlacement.
  const measureTemplatePlacement = useCallback(() => {
    const button = templateButtonRef.current;
    if (!button) return;
    setTemplatePlacement(
      placePopover(
        button.getBoundingClientRect(),
        { width: window.innerWidth, height: window.innerHeight },
        {
          preferredWidth: TEMPLATE_POPOVER_WIDTH_REM * rootFontSizePx(),
          topInset: fixedHeaderInset(),
          bottomInset: bottomNavInset(),
        }
      )
    );
  }, []);
  useEffect(() => {
    if (!showTemplatePopover) return undefined;
    window.addEventListener('resize', measureTemplatePlacement);
    return () => window.removeEventListener('resize', measureTemplatePlacement);
  }, [showTemplatePopover, measureTemplatePlacement]);

  const loadTemplates = async () => {
    // Fetched independently: the saved-template endpoint is optional extra
    // data, and a rejection there must not empty the built-in template list
    // (or vice versa), so no Promise.all coupling. A failed fetch leaves
    // that list as-is.
    const [builtIn, saved] = await Promise.allSettled([
      electionService.getBallotTemplates(),
      electionService.getSavedBallotTemplates(),
    ]);
    if (builtIn.status === 'fulfilled') setTemplates(builtIn.value);
    if (saved.status === 'fulfilled') setSavedTemplates(saved.value);
  };

  const handleSaveTemplate = async () => {
    if (!savedTemplateName.trim() || ballotItems.length === 0) return;
    try {
      setSaving(true);
      await electionService.saveBallotTemplate({
        name: savedTemplateName.trim(),
        ballot_items: ballotItems,
        voting_method: election.voting_method,
        allow_write_ins: election.allow_write_ins,
      });
      await loadTemplates();
      setSavedTemplateName('');
      setShowSaveTemplate(false);
      toast.success('Ballot template saved');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to save ballot template'));
    } finally {
      setSaving(false);
    }
  };

  const handleApplySavedTemplate = async (template: SavedBallotTemplate) => {
    // Generate fresh IDs so applying a snapshot never carries identifiers
    // that may already be referenced by this draft's local UI state.
    if (replacingBallot) return;
    const items = template.ballot_items.map((item) => ({ ...item, id: generateId() }));
    setReplacingBallot(true);
    const replaced = await saveEdit(() => items, {
      optimistic: false,
      settings: {
        voting_method: template.voting_method,
        allow_write_ins: template.allow_write_ins,
      },
    });
    setReplacingBallot(false);
    if (replaced) {
      setShowTemplatePopover(false);
      setPendingSavedTemplateId(null);
      toast.success(`Applied "${template.name}"`);
    }
  };

  const handleDeleteSavedTemplate = async (template: SavedBallotTemplate) => {
    try {
      await electionService.deleteSavedBallotTemplate(template.id);
      setSavedTemplates((current) => current.filter((item) => item.id !== template.id));
      setPendingDeleteTemplateId(null);
      toast.success('Saved template deleted');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to delete ballot template'));
    }
  };

  const showQueuedBallot = useCallback(() => {
    setBallotItems(
      saveQueueRef.current
        .filter((entry) => entry.optimistic)
        .reduce((items, entry) => entry.edit(items), acceptedItemsRef.current)
    );
  }, []);

  // An applicant added from the election page arrives in the election, not
  // through an edit. Take it in, or the next save, which replaces the whole
  // ballot, would remove it. Only ids never held here: a refetch that started
  // before a save can still carry an item the officer has since deleted.
  useEffect(() => {
    const added = (election.ballot_items || []).filter((item) => !knownItemIdsRef.current.has(item.id));
    if (added.length === 0) return;
    added.forEach((item) => knownItemIdsRef.current.add(item.id));
    acceptedItemsRef.current = [...acceptedItemsRef.current, ...added];
    showQueuedBallot();
  }, [election.ballot_items, showQueuedBallot]);

  const drainSaveQueue = useCallback(async () => {
    if (drainingRef.current) return;
    drainingRef.current = true;
    setSaving(true);
    onPendingSavesChangeRef.current?.(true);
    try {
      while (saveQueueRef.current.length > 0) {
        // One edit per write. Batching typed edits saved requests but tied
        // them together: one invalid value (a cleared title) took every
        // valid change sent with it down too.
        const first = saveQueueRef.current[0];
        if (!first) break;
        const batch = [first];
        const items = batch.reduce((list, entry) => entry.edit(list), acceptedItemsRef.current);
        let ok = false;
        try {
          const updated = await electionService.updateElection(electionId, {
            ballot_items: items,
            ...first.settings,
          });
          acceptedItemsRef.current = items;
          items.forEach((item) => knownItemIdsRef.current.add(item.id));
          onUpdate(updated);
          toast.success('Ballot items saved');
          ok = true;
        } catch (err: unknown) {
          toast.error(getErrorMessage(err, 'Failed to save ballot items'));
        }
        saveQueueRef.current = saveQueueRef.current.slice(batch.length);
        showQueuedBallot();
        batch.forEach((entry) => entry.resolve(ok));
      }
    } finally {
      drainingRef.current = false;
      setSaving(false);
      onPendingSavesChangeRef.current?.(false);
    }
  }, [electionId, onUpdate, showQueuedBallot]);

  /**
   * Queue a change to the ballot. ``optimistic`` shows it before the server
   * accepts it; otherwise it appears once saved. Resolves true when saved.
   */
  const saveEdit = useCallback(
    (
      edit: (items: BallotItem[]) => BallotItem[],
      options: { optimistic: boolean; settings?: Pick<Election, 'voting_method' | 'allow_write_ins'> }
    ) =>
      new Promise<boolean>((resolve) => {
        saveQueueRef.current = [
          ...saveQueueRef.current,
          {
            edit,
            optimistic: options.optimistic,
            resolve,
            ...(options.settings ? { settings: options.settings } : {}),
          },
        ];
        showQueuedBallot();
        void drainSaveQueue();
      }),
    [drainSaveQueue, showQueuedBallot]
  );

  // ── Drag handlers ──
  const handleDragStart = (_event: DragStartEvent) => {
    // DndContext requires onDragStart; no additional state needed
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    void saveEdit(
      (items) => {
        const oldIndex = items.findIndex((i) => i.id === active.id);
        const newIndex = items.findIndex((i) => i.id === over.id);
        return oldIndex === -1 || newIndex === -1 ? items : arrayMove(items, oldIndex, newIndex);
      },
      { optimistic: true }
    );
  };

  // ── Item CRUD ──
  const handleToggleExpand = (id: string) => {
    setExpandedItemId((prev) => (prev === id ? null : id));
  };

  const handleRequestDelete = (id: string) => {
    setDeleteConfirmId(id);
  };

  const handleConfirmDelete = (id: string) => {
    setDeleteConfirmId(null);
    if (expandedItemId === id) setExpandedItemId(null);
    void saveEdit((items) => items.filter((item) => item.id !== id), { optimistic: true });
  };

  const handleCancelDelete = () => {
    setDeleteConfirmId(null);
  };

  const handleUpdateItem = (id: string, updates: Partial<BallotItem>) => {
    void saveEdit((items) => items.map((item) => (item.id === id ? { ...item, ...updates } : item)), {
      optimistic: true,
    });
  };

  // ── Template handlers ──
  const handleSelectTemplate = (template: BallotTemplate) => {
    setSelectedTemplate(template);
    setTemplateNameInput('');
  };

  const handleApplyTemplate = async () => {
    if (!selectedTemplate || !templateNameInput.trim()) return;

    const name = templateNameInput.trim();

    // Prevent duplicate ballot items for the same position
    if (selectedTemplate.vote_type === VoteType.CANDIDATE_SELECTION && usedPositions.has(name)) {
      toast.error(`A ballot item for "${name}" already exists.`);
      return;
    }

    const newItem: BallotItem = {
      id: generateId(),
      type: selectedTemplate.type,
      title: selectedTemplate.title_template.replace('{name}', name),
      description: selectedTemplate.description_template?.replace('{name}', name),
      ...(selectedTemplate.vote_type === VoteType.CANDIDATE_SELECTION ? { position: name } : {}),
      eligible_voter_types: [...selectedTemplate.eligible_voter_types],
      vote_type: selectedTemplate.vote_type,
      require_attendance: selectedTemplate.require_attendance,
    };

    // Shown at once, so the position it takes is reserved for any picker
    // while it saves; a refused add disappears again with the error.
    setPendingAddIds((ids) => new Set(ids).add(newItem.id));
    const saved = await saveEdit((items) => [...items, newItem], { optimistic: true });
    setPendingAddIds((ids) => {
      const next = new Set(ids);
      next.delete(newItem.id);
      return next;
    });
    // Refused: what was typed stays in the form to be corrected and sent again.
    if (!saved) return;
    setSelectedTemplate(null);
    setTemplateNameInput('');
    setShowTemplatePopover(false);
  };

  // ── Custom item handlers ──
  const handleAddCustom = async () => {
    if (!customForm.title?.trim()) {
      toast.error('Title is required');
      return;
    }

    // Prevent duplicate ballot items for the same position
    if (customForm.position && usedPositions.has(customForm.position)) {
      toast.error(`A ballot item for "${customForm.position}" already exists.`);
      return;
    }

    const newItem: BallotItem = {
      id: generateId(),
      type: customForm.type || 'general_vote',
      title: customForm.title.trim(),
      ...(customForm.description ? { description: customForm.description } : {}),
      ...(customForm.position ? { position: customForm.position } : {}),
      eligible_voter_types: customForm.eligible_voter_types || ['all'],
      vote_type: customForm.vote_type || 'approval',
      require_attendance: customForm.require_attendance ?? eligibilityDefaults.default_require_attendance,
    };

    // Shown at once, so the position it takes is reserved for any picker
    // while it saves; a refused add disappears again with the error.
    setPendingAddIds((ids) => new Set(ids).add(newItem.id));
    const saved = await saveEdit((items) => [...items, newItem], { optimistic: true });
    setPendingAddIds((ids) => {
      const next = new Set(ids);
      next.delete(newItem.id);
      return next;
    });
    // Refused: what was typed stays in the form to be corrected and sent again.
    if (!saved) return;
    setShowCustomForm(false);
    setCustomForm(blankCustomForm());
  };

  // ── Render ────────────────────────────────────────────────────

  return (
    // The backdrop blur makes this card a stacking context, which confines the
    // template picker's z-index to it; while the picker is open the card is
    // raised so a panel opening downward is not painted over by the cards
    // after it on the page.
    <div className={`bg-theme-surface rounded-lg p-6 backdrop-blur-xs ${showTemplatePopover ? 'relative z-30' : ''}`}>
      {/* ── Header ── */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-theme-text-primary text-lg font-medium">Ballot Items ({ballotItems.length})</h3>
        {!isLocked && (
          <div className="relative flex flex-wrap gap-2" ref={templateRef}>
            {ballotItems.length > 0 && (
              <button
                type="button"
                onClick={() => setShowSaveTemplate((value) => !value)}
                className="btn-info inline-flex items-center gap-1.5 rounded-md text-sm"
              >
                <Save className="h-4 w-4" />
                Save as Template
              </button>
            )}
            {/* Template button + popover */}
            <div className="relative">
              <button
                ref={templateButtonRef}
                type="button"
                onClick={() => {
                  if (!showTemplatePopover) measureTemplatePlacement();
                  setShowTemplatePopover(!showTemplatePopover);
                  setSelectedTemplate(null);
                  setShowCustomForm(false);
                }}
                className="btn-primary inline-flex items-center gap-1.5 rounded-md text-sm"
              >
                <LayoutTemplate className="h-4 w-4" />
                Use Template
              </button>

              {/* Template popover — opens on whichever side of the button has room */}
              {showTemplatePopover && (
                <div
                  data-testid="template-popover"
                  className={`popover-panel absolute z-30 overflow-y-auto p-4 ${
                    templatePlacement?.side === 'above' ? 'bottom-full mb-2' : 'top-full mt-2'
                  } ${templatePlacement ? '' : 'right-0 max-h-[70dvh] w-[28rem] max-w-[calc(100vw-2rem)]'}`}
                  style={
                    templatePlacement
                      ? {
                          maxHeight: `${templatePlacement.maxHeight}px`,
                          width: `${templatePlacement.width}px`,
                          left: `${templatePlacement.offsetLeft}px`,
                        }
                      : undefined
                  }
                >
                  {!selectedTemplate ? (
                    <>
                      <h4 className="text-theme-text-primary mb-3 text-sm font-semibold">Select a Template</h4>
                      {savedTemplates.length > 0 && (
                        <div className="mb-4">
                          <p className="text-theme-text-muted mb-2 text-xs font-semibold tracking-wide uppercase">
                            Your saved ballots
                          </p>
                          <div className="space-y-2">
                            {savedTemplates.map((template) => (
                              <div key={template.id} className="card-secondary flex items-center gap-2 p-3">
                                <button
                                  type="button"
                                  onClick={() => setPendingSavedTemplateId(template.id)}
                                  className="min-w-0 flex-1 text-left"
                                >
                                  <span className="text-theme-text-primary block truncate text-sm font-medium">
                                    {template.name}
                                  </span>
                                  <span className="text-theme-text-muted text-xs">
                                    {template.ballot_items.length} item{template.ballot_items.length === 1 ? '' : 's'} ·
                                    replaces current ballot
                                  </span>
                                </button>
                                {pendingSavedTemplateId === template.id && (
                                  <span className="flex shrink-0 items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => void handleApplySavedTemplate(template)}
                                      disabled={replacingBallot}
                                      className="btn-primary rounded px-2 py-1 text-xs"
                                    >
                                      Replace
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setPendingSavedTemplateId(null)}
                                      className="text-theme-text-muted px-1 text-xs"
                                    >
                                      Cancel
                                    </button>
                                  </span>
                                )}
                                {pendingDeleteTemplateId === template.id ? (
                                  <span className="flex shrink-0 items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => void handleDeleteSavedTemplate(template)}
                                      className="rounded bg-red-800 px-2 py-1 text-xs text-white"
                                    >
                                      Delete
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setPendingDeleteTemplateId(null)}
                                      className="text-theme-text-muted px-1 text-xs"
                                    >
                                      Cancel
                                    </button>
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setPendingDeleteTemplateId(template.id)}
                                    className="text-theme-text-muted hover:text-red-600 dark:hover:text-red-400"
                                    aria-label={`Delete saved template ${template.name}`}
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>
                          <div className="border-theme-surface-border mt-4 border-t" />
                        </div>
                      )}
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {templates.map((template) => {
                          const TIcon = BALLOT_TYPE_ICONS[template.type] ?? FileText;
                          const tColor = BALLOT_TYPE_COLORS[template.type] ?? BALLOT_TYPE_COLORS.general_vote;
                          return (
                            <button
                              key={template.id}
                              type="button"
                              onClick={() => handleSelectTemplate(template)}
                              className="card-secondary hover:border-theme-text-muted hover:bg-theme-surface-hover p-3 text-left transition"
                            >
                              <div className="mb-1 flex items-center gap-2">
                                <span
                                  className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium ${tColor}`}
                                >
                                  <TIcon className="h-3 w-3" />
                                </span>
                                <span className="text-theme-text-primary text-sm font-medium">{template.name}</span>
                              </div>
                              <p className="text-theme-text-muted mt-1 text-xs">{template.description}</p>
                              <div className="mt-2 flex flex-wrap gap-2">
                                <span className="bg-theme-surface text-theme-text-muted rounded-sm px-2 py-0.5 text-[11px]">
                                  {template.vote_type === VoteType.APPROVAL ? 'Approve/Deny' : 'Candidates'}
                                </span>
                                <span className="bg-theme-surface text-theme-text-muted rounded-sm px-2 py-0.5 text-[11px]">
                                  {getVoterTypeLabel(template.eligible_voter_types)}
                                </span>
                                {template.require_attendance && (
                                  <span className="rounded-sm bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-800 dark:text-amber-400">
                                    Attendance
                                  </span>
                                )}
                              </div>
                            </button>
                          );
                        })}
                        {templates.length === 0 && (
                          <p className="text-theme-text-muted py-4 text-center text-sm sm:col-span-2">
                            No templates available.
                          </p>
                        )}
                      </div>
                    </>
                  ) : (
                    <>
                      <h4 className="text-theme-text-primary mb-1 text-sm font-semibold">{selectedTemplate.name}</h4>
                      <p className="text-theme-text-muted mb-3 text-xs">{selectedTemplate.description}</p>
                      <div className="space-y-3">
                        <div>
                          <label htmlFor="ballot-template-name" className={labelClass}>
                            {selectedTemplate.type === BallotItemType.MEMBERSHIP_APPROVAL
                              ? 'Member Name'
                              : selectedTemplate.type === BallotItemType.OFFICER_ELECTION
                                ? 'Position Name'
                                : 'Title / Topic'}
                          </label>
                          {selectedTemplate.type === BallotItemType.OFFICER_ELECTION &&
                          election.positions &&
                          election.positions.length > 0 ? (
                            <>
                              <select
                                id="ballot-template-name"
                                value={templateNameInput}
                                onChange={(e) => setTemplateNameInput(e.target.value)}
                                className={selectClass}
                                autoFocus
                              >
                                <option value="">Select position...</option>
                                {availablePositions.map((pos) => (
                                  <option key={pos} value={pos}>
                                    {pos}
                                  </option>
                                ))}
                              </select>
                              {availablePositions.length === 0 && (
                                <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                                  All positions already have ballot items.
                                </p>
                              )}
                            </>
                          ) : (
                            <input
                              id="ballot-template-name"
                              type="text"
                              value={templateNameInput}
                              onChange={(e) => setTemplateNameInput(e.target.value)}
                              className={inputClass}
                              placeholder={
                                selectedTemplate.type === BallotItemType.MEMBERSHIP_APPROVAL
                                  ? 'e.g., John Smith'
                                  : selectedTemplate.type === BallotItemType.OFFICER_ELECTION
                                    ? 'e.g., Chief'
                                    : 'e.g., Approve new equipment purchase'
                              }
                              autoFocus
                            />
                          )}
                        </div>
                        <div className="text-theme-text-muted text-xs">
                          Preview:{' '}
                          <span className="font-medium">
                            {selectedTemplate.title_template.replace('{name}', templateNameInput || '...')}
                          </span>
                        </div>
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedTemplate(null)}
                            className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-secondary rounded-md border px-3 py-2 text-sm"
                          >
                            Back
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              void handleApplyTemplate();
                            }}
                            disabled={saving || !templateNameInput.trim()}
                            className="btn-primary rounded-md text-sm"
                          >
                            {saving ? 'Adding...' : 'Add to Ballot'}
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setShowCustomForm(!showCustomForm);
                setShowTemplatePopover(false);
                setSelectedTemplate(null);
              }}
              className="btn-info inline-flex items-center gap-1.5 rounded-md text-sm"
            >
              <PenLine className="h-4 w-4" />
              {showCustomForm ? 'Cancel' : 'Custom Item'}
            </button>
          </div>
        )}
      </div>

      {showSaveTemplate && !isLocked && (
        <div className="card-secondary mb-4 flex flex-col gap-3 p-4 sm:flex-row sm:items-end">
          <div className="flex-1">
            <label className={labelClass} htmlFor="saved-ballot-template-name">
              Template name
            </label>
            <input
              id="saved-ballot-template-name"
              className={inputClass}
              value={savedTemplateName}
              onChange={(event) => setSavedTemplateName(event.target.value)}
              maxLength={200}
              placeholder="e.g., Annual officer election"
              autoFocus
            />
            <p className="text-theme-text-muted mt-1 text-xs">
              Saves ballot configuration only—never candidates, voters, votes, or attendance.
            </p>
          </div>
          <div className="flex gap-2">
            <button type="button" className="btn-info rounded-md text-sm" onClick={() => setShowSaveTemplate(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn-primary rounded-md text-sm"
              disabled={saving || !savedTemplateName.trim()}
              onClick={() => void handleSaveTemplate()}
            >
              {saving ? 'Saving...' : 'Save Template'}
            </button>
          </div>
        </div>
      )}

      {/* ── Empty state ── */}
      {ballotItems.length === 0 && !showCustomForm ? (
        <div className="flex flex-col items-center justify-center py-12 text-center">
          <Vote className="text-theme-text-muted/50 mb-3 h-12 w-12" />
          <h4 className="text-theme-text-secondary text-lg font-medium">No ballot items yet</h4>
          <p className="text-theme-text-muted mt-1 max-w-md text-sm">
            {isLocked
              ? "The ballot cannot be changed once voting has opened. The election's positions are its ballot, in the app and in ballot emails alike."
              : "Add items from a template or create custom ones to build your ballot. Without items, the election's positions are the ballot, in the app and in ballot emails alike."}
          </p>
          {!isLocked && (
            <div className="mt-4 flex gap-3">
              <button
                type="button"
                onClick={() => {
                  // Opens the toolbar's picker, so its button is what is measured.
                  measureTemplatePlacement();
                  setShowTemplatePopover(true);
                  setShowCustomForm(false);
                }}
                className="btn-primary inline-flex items-center gap-1.5 rounded-md text-sm"
              >
                <LayoutTemplate className="h-4 w-4" />
                Use Template
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowCustomForm(true);
                  setShowTemplatePopover(false);
                }}
                className="btn-info inline-flex items-center gap-1.5 rounded-md text-sm"
              >
                <PenLine className="h-4 w-4" />
                Custom Item
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* ── Sortable card list ── */}
          {ballotItems.length > 0 && (
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragStart={handleDragStart}
              onDragEnd={handleDragEnd}
            >
              <SortableContext items={ballotItems.map((i) => i.id)} strategy={verticalListSortingStrategy}>
                <div className="space-y-3">
                  {ballotItems.map((item, index) => (
                    <SortableBallotCard
                      key={item.id}
                      item={item}
                      index={index}
                      isExpanded={expandedItemId === item.id}
                      isDeleteConfirm={deleteConfirmId === item.id}
                      isLocked={isLocked || replacingBallot || pendingAddIds.has(item.id)}
                      saving={saving}
                      election={election}
                      fallbackRules={eligibilityDefaults.rules}
                      voterRows={voterRows}
                      onToggleExpand={handleToggleExpand}
                      onRequestDelete={handleRequestDelete}
                      onConfirmDelete={handleConfirmDelete}
                      onCancelDelete={handleCancelDelete}
                      onUpdateItem={handleUpdateItem}
                      availablePositions={availablePositions}
                    />
                  ))}
                </div>
              </SortableContext>
            </DndContext>
          )}

          {/* ── Custom item form (dashed add card) ── */}
          {!isLocked && !showCustomForm && ballotItems.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setShowCustomForm(true);
                setShowTemplatePopover(false);
              }}
              className="border-theme-surface-border text-theme-text-muted hover:text-theme-text-secondary mt-3 flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg border-2 border-dashed p-4 text-sm transition-colors hover:border-red-500/50"
            >
              <Plus className="h-4 w-4" />
              Add Item
            </button>
          )}

          {showCustomForm && (
            <div className="card-secondary mt-3 p-4">
              <h4 className="text-theme-text-primary mb-3 flex items-center gap-2 text-sm font-semibold">
                <PenLine className="h-4 w-4" />
                Add Custom Ballot Item
              </h4>
              <div className="space-y-3">
                <div>
                  <label htmlFor="ballot-custom-title" className={labelClass}>
                    Title *
                  </label>
                  <input
                    id="ballot-custom-title"
                    type="text"
                    value={customForm.title || ''}
                    onChange={(e) => setCustomForm((prev) => ({ ...prev, title: e.target.value }))}
                    className={inputClass}
                    placeholder="Ballot item title"
                    autoFocus
                  />
                </div>

                <div>
                  <label htmlFor="ballot-custom-description" className={labelClass}>
                    Description
                  </label>
                  <textarea
                    id="ballot-custom-description"
                    value={customForm.description || ''}
                    onChange={(e) =>
                      setCustomForm((prev) => ({
                        ...prev,
                        description: e.target.value,
                      }))
                    }
                    rows={2}
                    className={inputClass}
                    placeholder="Optional description..."
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="ballot-custom-item-type" className={labelClass}>
                      Item Type
                    </label>
                    <select
                      id="ballot-custom-item-type"
                      value={customForm.type}
                      onChange={(e) =>
                        setCustomForm((prev) => ({
                          ...prev,
                          type: e.target.value,
                        }))
                      }
                      className={selectClass}
                    >
                      <option value="general_vote">General Vote</option>
                      <option value="membership_approval">Membership Approval</option>
                      <option value="officer_election">Officer Election</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="ballot-custom-vote-type" className={labelClass}>
                      Vote Type
                    </label>
                    <select
                      id="ballot-custom-vote-type"
                      value={customForm.vote_type}
                      onChange={(e) =>
                        setCustomForm((prev) => ({
                          ...prev,
                          vote_type: e.target.value,
                        }))
                      }
                      className={selectClass}
                    >
                      <option value="approval">Approve / Deny</option>
                      <option value="candidate_selection">Candidate Selection</option>
                    </select>
                  </div>
                </div>

                {customForm.vote_type === VoteType.CANDIDATE_SELECTION && (
                  <div>
                    <label htmlFor="ballot-custom-position" className={labelClass}>
                      Position
                    </label>
                    {election.positions && election.positions.length > 0 ? (
                      <>
                        <select
                          id="ballot-custom-position"
                          value={customForm.position || ''}
                          onChange={(e) => setCustomForm((prev) => withPosition(prev, e.target.value || undefined))}
                          className={selectClass}
                        >
                          <option value="">Select position...</option>
                          {availablePositions.map((pos) => (
                            <option key={pos} value={pos}>
                              {pos}
                            </option>
                          ))}
                        </select>
                        {availablePositions.length === 0 && (
                          <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                            All positions already have ballot items.
                          </p>
                        )}
                      </>
                    ) : (
                      <input
                        id="ballot-custom-position"
                        type="text"
                        value={customForm.position || ''}
                        onChange={(e) => setCustomForm((prev) => withPosition(prev, e.target.value || undefined))}
                        className={inputClass}
                        placeholder="e.g., Chief"
                      />
                    )}
                    <p className="text-theme-text-muted mt-1 text-xs">
                      Links this ballot item to candidates running for this position.
                    </p>
                  </div>
                )}

                <div>
                  <label htmlFor="ballot-custom-who-can-vote" className={labelClass}>
                    Who Can Vote
                  </label>
                  <select
                    id="ballot-custom-who-can-vote"
                    value={customForm.eligible_voter_types?.join(',') || 'all'}
                    onChange={(e) =>
                      setCustomForm((prev) => ({
                        ...prev,
                        eligible_voter_types: e.target.value.split(','),
                      }))
                    }
                    className={selectClass}
                  >
                    {VOTER_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    id="custom_require_attendance"
                    checked={customForm.require_attendance ?? eligibilityDefaults.default_require_attendance}
                    onChange={(e) =>
                      setCustomForm((prev) => ({
                        ...prev,
                        require_attendance: e.target.checked,
                      }))
                    }
                    className="border-theme-input-border h-4 w-4 rounded text-red-600"
                  />
                  <label htmlFor="custom_require_attendance" className="text-theme-text-secondary text-sm">
                    Require meeting attendance to vote
                  </label>
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowCustomForm(false)}
                    className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-secondary rounded-md border px-3 py-2 text-sm"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void handleAddCustom();
                    }}
                    disabled={saving || !customForm.title?.trim()}
                    className="btn-primary inline-flex items-center gap-2 rounded-md text-sm"
                  >
                    {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                    Add to Ballot
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* Saving indicator */}
      {saving && (
        <div className="text-theme-text-muted mt-3 flex items-center gap-2 text-xs" role="status" aria-live="polite">
          <Loader2 className="h-3 w-3 animate-spin" />
          Saving...
        </div>
      )}
    </div>
  );
};

export default BallotBuilder;
