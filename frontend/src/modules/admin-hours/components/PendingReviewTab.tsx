/**
 * PendingReviewTab Component
 *
 * Pending entry review with inline edit and bulk approve. Includes
 * approve/reject/edit functionality per entry and bulk selection.
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Check, X, Pencil, ChevronLeft, ChevronRight } from 'lucide-react';
import { useAdminHoursStore } from '../store/adminHoursStore';
import { adminHoursEntryService } from '../services/api';
import { useAuthStore } from '../../../stores/authStore';
import { formatDuration } from '../utils/formatDuration';
import { DEFAULT_PAGE_SIZE } from '../../../constants/config';
import type { AdminHoursEntry, AdminHoursEntryEdit } from '../types';
import { formatDate, formatForDateTimeInput, localToUTC } from '../../../utils/dateFormatting';
import { useTimezone } from '../../../hooks/useTimezone';
import DateTimeQuarterHour from '../../../components/ux/DateTimeQuarterHour';
import toast from 'react-hot-toast';
import { addHoursExact, syncEndToStartExact, resolveEndUtc, type DerivedEndTime } from '../utils/entryTimes';
import { NOTE_MAX_LENGTH } from './categoryFields';
import QuickDurationButtons from './QuickDurationButtons';
import { entryMethodLabel } from '../utils/entryMethod';
import { EntrySystemMarks } from './EntrySystemMarks';
import { LoadFailedNotice } from '../../../components/training/LoadFailedNotice';

const PendingReviewTab: React.FC = () => {
  const tz = useTimezone();
  // Every row's buttons read "Approve" / "Deny" alone; this says whose (W70).
  const entryLabel = (entry: AdminHoursEntry): string =>
    `${entry.userName ?? 'Unknown'}'s ${entry.categoryName ?? 'entry'} on ${formatDate(entry.clockInAt, tz)}`;
  const allEntries = useAdminHoursStore((s) => s.allEntries);
  const allEntriesTotal = useAdminHoursStore((s) => s.allEntriesTotal);
  const entriesLoading = useAdminHoursStore((s) => s.entriesLoading);
  const loadFailed = useAdminHoursStore((s) => s.allEntriesLoadFailed);
  const categories = useAdminHoursStore((s) => s.categories);
  const fetchAllEntries = useAdminHoursStore((s) => s.fetchAllEntries);
  const editEntry = useAdminHoursStore((s) => s.editEntry);
  const reviewEntry = useAdminHoursStore((s) => s.reviewEntry);
  const bulkApprove = useAdminHoursStore((s) => s.bulkApprove);

  const userId = useAuthStore((s) => s.user?.id);
  // null until the rule is read, and if it cannot be: the server still
  // decides, and says why when it refuses.
  const [selfApprovalAllowed, setSelfApprovalAllowed] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    const loadRule = async () => {
      try {
        const rules = await adminHoursEntryService.getReviewSettings();
        if (!cancelled) setSelfApprovalAllowed(rules.allowSelfApproval);
      } catch {
        if (!cancelled) setSelfApprovalAllowed(null);
      }
    };
    void loadRule();
    return () => {
      cancelled = true;
    };
  }, []);
  const needsAnotherApprover = (entry: AdminHoursEntry): boolean =>
    selfApprovalAllowed === false && Boolean(userId) && entry.userId === userId;

  const [pendingPage, setPendingPage] = useState(0);
  const [selectedEntryIds, setSelectedEntryIds] = useState<Set<string>>(new Set());
  const [rejectingEntryId, setRejectingEntryId] = useState<string | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [editData, setEditData] = useState<AdminHoursEntryEdit>({});
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  // One review at a time. A second tap on Approve while the first was in flight
  // sent it again: a success toast, then an error for the same entry. The ref
  // is the guard; the state only disables the buttons.
  const reviewInFlight = useRef(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  // The exact UTC instant behind `editData.clock_out_at`, when it was derived
  // by a duration preset or a start-date shift rather than typed directly —
  // see the identical field in AdminHoursPage.tsx and `resolveEndUtc`.
  const [editEndPin, setEditEndPin] = useState<DerivedEndTime | null>(null);
  // The category the entry had when Edit opened: re-sending it unchanged is
  // refused once the department has retired it, which made such an entry
  // impossible to correct (members' own edit form already sends it only when
  // changed).
  const [editOriginalCategory, setEditOriginalCategory] = useState<string | null>(null);
  // The times as the form first showed them. The form holds minutes, the
  // entry seconds: re-sending an untouched time rewrote a clocked entry's
  // start or end to the minute and could move its duration by one.
  const [editOriginalTimes, setEditOriginalTimes] = useState<{ start: string; end: string }>({ start: '', end: '' });

  const loadPage = useCallback(() => {
    void fetchAllEntries({ status: 'pending', skip: pendingPage * DEFAULT_PAGE_SIZE, limit: DEFAULT_PAGE_SIZE });
  }, [fetchAllEntries, pendingPage]);

  useEffect(() => {
    loadPage();
  }, [loadPage]);

  // Clear selections when page changes
  useEffect(() => {
    setSelectedEntryIds(new Set());
  }, [pendingPage]);

  // Approving the last entry on a later page reloads that page empty; show
  // the one before it rather than "No entries pending review".
  useEffect(() => {
    if (!entriesLoading && !loadFailed && allEntries.length === 0 && pendingPage > 0) {
      setPendingPage((p) => Math.max(0, p - 1));
    }
  }, [entriesLoading, loadFailed, allEntries.length, pendingPage]);

  // The selection as it stands on screen. An entry approved or rejected on its
  // own leaves the list but not the set, and counting it made the bulk button
  // overstate what it would approve.
  const selectableIds = allEntries.filter((e) => !needsAnotherApprover(e)).map((e) => e.id);
  const selectedIds = selectableIds.filter((id) => selectedEntryIds.has(id));

  const runReview = async (action: () => Promise<void>) => {
    if (reviewInFlight.current) return;
    reviewInFlight.current = true;
    setReviewBusy(true);
    try {
      await action();
    } catch {
      // error handled by store
    } finally {
      reviewInFlight.current = false;
      setReviewBusy(false);
    }
  };

  const handleApprove = (entryId: string) =>
    runReview(async () => {
      await reviewEntry(entryId, 'approve');
      toast.success('Entry approved');
    });

  const handleReject = async (entryId: string) => {
    if (!rejectionReason.trim()) {
      toast.error('Enter a reason for rejecting this entry');
      return;
    }
    await runReview(async () => {
      await reviewEntry(entryId, 'reject', rejectionReason);
      toast.success('Entry rejected');
      setRejectingEntryId(null);
      setRejectionReason('');
    });
  };

  const handleBulkApprove = async () => {
    if (selectedIds.length === 0) return;
    await runReview(async () => {
      const { approvedCount, skippedSelf } = await bulkApprove(selectedIds);
      const approvedText = `Approved ${approvedCount} ${approvedCount === 1 ? 'entry' : 'entries'}`;
      // AH2-4: a self-owned entry is skipped, not approved, unless the
      // department has turned self-approval on — say so, or "Approved 3"
      // reads as the whole selection when 2 more were quietly left pending.
      // AH2-48: the rest of a shortfall is entries another officer reviewed,
      // or a member withdrew, since the page loaded. The ids sent are
      // distinct and the server counts each once, so the remainder is exact.
      const noLongerPending = Math.max(0, selectedIds.length - approvedCount - skippedSelf);
      const notes = [
        ...(skippedSelf > 0 ? [`${skippedSelf} of your own left for another approver`] : []),
        ...(noLongerPending > 0 ? [`${noLongerPending} no longer pending`] : []),
      ];
      toast.success(notes.length > 0 ? `${approvedText} (${notes.join('; ')})` : approvedText);
      setSelectedEntryIds(new Set());
    });
  };

  const startEditEntry = (entry: {
    id: string;
    clockInAt: string;
    clockOutAt: string | null;
    description: string | null;
    categoryId: string;
  }) => {
    setEditingEntryId(entry.id);
    setRejectingEntryId(null);
    // Convert ISO dates to datetime-local format in org timezone
    const toLocalInput = (iso: string) => formatForDateTimeInput(iso, tz);
    const start = toLocalInput(entry.clockInAt);
    const end = entry.clockOutAt ? toLocalInput(entry.clockOutAt) : '';
    setEditData({
      clock_in_at: start,
      clock_out_at: end || undefined,
      description: entry.description ?? '',
      category_id: entry.categoryId,
    });
    setEditOriginalTimes({ start, end });
    setEditOriginalCategory(entry.categoryId);
    setEditEndPin(null);
  };

  const handleEditStartChange = (value: string) => {
    const { local, pin } = syncEndToStartExact(
      editData.clock_in_at ?? '',
      value,
      editData.clock_out_at ?? '',
      editEndPin,
      tz
    );
    setEditData({ ...editData, clock_in_at: value, clock_out_at: local });
    setEditEndPin(pin);
  };

  const handleEditDuration = (hours: number) => {
    const derived = addHoursExact(editData.clock_in_at ?? '', hours, tz);
    setEditData({ ...editData, clock_out_at: derived?.local ?? '' });
    setEditEndPin(derived);
  };

  const handleSaveEdit = async () => {
    if (!editingEntryId || isSavingEdit) return;
    setIsSavingEdit(true);
    try {
      // The edit fields hold local wall-clock strings (from
      // formatForDateTimeInput); the API stores UTC instants, so convert on
      // save or the edited times land shifted by the org's UTC offset.
      // `resolveEndUtc` prefers `editEndPin`'s exact instant over re-parsing
      // the string, so a duration selected across a DST fall-back fold
      // submits at its real length instead of being silently shortened.
      // Category and times are sent only when changed; an omitted key is
      // "leave it alone" on the server.
      const { category_id: categoryId, clock_in_at: start, clock_out_at: end, ...rest } = editData;
      const startChanged = Boolean(start) && start !== editOriginalTimes.start;
      const endChanged = Boolean(end) && (editEndPin !== null || end !== editOriginalTimes.end);
      await editEntry(editingEntryId, {
        ...rest,
        ...(categoryId && categoryId !== editOriginalCategory ? { category_id: categoryId } : {}),
        ...(startChanged && editData.clock_in_at ? { clock_in_at: localToUTC(editData.clock_in_at, tz) } : {}),
        ...(endChanged && editData.clock_out_at
          ? { clock_out_at: resolveEndUtc(editData.clock_out_at, editEndPin, tz) }
          : {}),
      });
      toast.success('Entry updated');
      setEditingEntryId(null);
      setEditData({});
      setEditEndPin(null);
    } catch {
      // error handled by store
    } finally {
      setIsSavingEdit(false);
    }
  };

  const editDurationMinutes = (() => {
    if (!editData.clock_in_at || !editData.clock_out_at) return null;
    const start = new Date(localToUTC(editData.clock_in_at, tz)).getTime();
    const end = new Date(resolveEndUtc(editData.clock_out_at, editEndPin, tz)).getTime();
    if (isNaN(start) || isNaN(end) || end <= start) return null;
    return Math.floor((end - start) / 60000);
  })();

  const toggleEntrySelection = (entryId: string) => {
    setSelectedEntryIds((prev) => {
      const next = new Set(prev);
      if (next.has(entryId)) {
        next.delete(entryId);
      } else {
        next.add(entryId);
      }
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedIds.length === selectableIds.length) {
      setSelectedEntryIds(new Set());
    } else {
      setSelectedEntryIds(new Set(selectableIds));
    }
  };

  const pendingTotalPages = Math.ceil(allEntriesTotal / DEFAULT_PAGE_SIZE);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-theme-text-primary text-xl font-semibold">Pending Review</h2>
        {allEntries.length > 0 && (
          <div className="flex items-center gap-2">
            <label className="text-theme-text-secondary touch:min-h-11 flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={selectedIds.length === selectableIds.length && selectableIds.length > 0}
                disabled={selectableIds.length === 0}
                onChange={toggleSelectAll}
                className="border-theme-input-border h-4 w-4 rounded-sm"
              />
              Select All
            </label>
            {selectedIds.length > 0 && (
              <button
                onClick={() => {
                  void handleBulkApprove();
                }}
                disabled={reviewBusy}
                className="btn-success flex items-center gap-1 px-3 py-1.5 text-sm transition disabled:opacity-50"
              >
                <Check className="h-4 w-4" /> Approve {selectedIds.length} Selected
              </button>
            )}
          </div>
        )}
      </div>
      {entriesLoading ? (
        <div className="text-theme-text-secondary py-8 text-center">Loading...</div>
      ) : loadFailed ? (
        // Not "nothing pending": that reads as a fact about the department.
        <LoadFailedNotice message="The entries awaiting review could not be loaded." onRetry={loadPage} />
      ) : allEntries.length === 0 ? (
        <div className="bg-theme-surface rounded-lg py-12 text-center">
          <Check className="mx-auto mb-3 h-12 w-12 text-green-500" />
          <p className="text-theme-text-secondary">No entries pending review</p>
        </div>
      ) : (
        <>
          <div className="space-y-3">
            {allEntries.map((entry) => (
              <div key={entry.id} className="bg-theme-surface rounded-lg p-4 shadow-md">
                {editingEntryId === entry.id ? (
                  /* Inline Edit Form */
                  <div className="space-y-3">
                    <div className="mb-2 flex items-center gap-2">
                      <div
                        className="h-3 w-3 rounded-full"
                        style={{ backgroundColor: entry.categoryColor ?? '#6B7280' }}
                      />
                      <span className="text-theme-text-primary font-semibold">{entry.userName ?? 'Unknown'}</span>
                      <span className="rounded-full bg-yellow-500/20 px-2 py-0.5 text-xs text-yellow-800 dark:text-yellow-400">
                        Editing
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                      <div className="md:col-span-2">
                        <label
                          htmlFor={`edit-category-${entry.id}`}
                          className="text-theme-text-muted mb-1 block text-xs font-medium"
                        >
                          Category
                        </label>
                        <select
                          id={`edit-category-${entry.id}`}
                          value={editData.category_id ?? entry.categoryId}
                          onChange={(e) => setEditData({ ...editData, category_id: e.target.value })}
                          className="form-input-sm md:max-w-sm"
                        >
                          {/* A retired category is refused as a destination, so
                              only the one the entry already sits in is listed,
                              and marked. */}
                          {!categories.some((cat) => cat.id === entry.categoryId) && (
                            <option
                              value={entry.categoryId}
                            >{`${entry.categoryName ?? 'Current category'} (retired)`}</option>
                          )}
                          {categories
                            .filter((cat) => cat.isActive || cat.id === entry.categoryId)
                            .map((cat) => (
                              <option key={cat.id} value={cat.id}>
                                {cat.isActive ? cat.name : `${cat.name} (retired)`}
                              </option>
                            ))}
                        </select>
                      </div>
                      <div>
                        <label
                          htmlFor={`edit-clock-in-${entry.id}`}
                          className="text-theme-text-muted mb-1 block text-xs font-medium"
                        >
                          Start Time
                        </label>
                        <DateTimeQuarterHour
                          id={`edit-clock-in-${entry.id}`}
                          value={editData.clock_in_at ?? ''}
                          onChange={handleEditStartChange}
                          className="form-input-sm"
                          timezone={tz}
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={`edit-clock-out-${entry.id}`}
                          className="text-theme-text-muted mb-1 block text-xs font-medium"
                        >
                          End Time
                        </label>
                        <DateTimeQuarterHour
                          id={`edit-clock-out-${entry.id}`}
                          value={editData.clock_out_at ?? ''}
                          onChange={(val) => {
                            setEditData({ ...editData, clock_out_at: val });
                            setEditEndPin(null);
                          }}
                          className="form-input-sm"
                          timezone={tz}
                        />
                      </div>
                    </div>
                    <QuickDurationButtons onSelect={handleEditDuration} disabled={!editData.clock_in_at} size="sm" />
                    {editDurationMinutes !== null && (
                      <p className="text-theme-text-secondary text-xs">
                        Duration:{' '}
                        <span className="text-theme-text-primary font-medium">
                          {formatDuration(editDurationMinutes)}
                        </span>
                      </p>
                    )}
                    <div>
                      <label
                        htmlFor={`edit-description-${entry.id}`}
                        className="text-theme-text-muted mb-1 block text-xs font-medium"
                      >
                        Description
                      </label>
                      <input
                        id={`edit-description-${entry.id}`}
                        type="text"
                        value={editData.description ?? ''}
                        maxLength={NOTE_MAX_LENGTH}
                        onChange={(e) => setEditData({ ...editData, description: e.target.value })}
                        className="form-input-sm"
                        placeholder="Optional description"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => {
                          void handleSaveEdit();
                        }}
                        disabled={isSavingEdit}
                        className="btn-info flex items-center gap-1 px-3 py-1.5 text-sm transition disabled:opacity-50"
                      >
                        <Check className="h-4 w-4" /> {isSavingEdit ? 'Saving...' : 'Save Changes'}
                      </button>
                      <button
                        onClick={() => {
                          setEditingEntryId(null);
                          setEditData({});
                          setEditEndPin(null);
                        }}
                        className="text-theme-text-muted hover:text-theme-text-primary px-3 py-1.5 text-sm transition"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  /* Normal Review View — wraps, so the actions drop under the
                     entry on a phone instead of widening the page (W79-3). */
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <label className="touch-target-phone touch:-m-3 mt-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(entry.id)}
                          disabled={needsAnotherApprover(entry)}
                          onChange={() => toggleEntrySelection(entry.id)}
                          aria-label={`Select ${entryLabel(entry)}`}
                          className="border-theme-input-border h-4 w-4 rounded-sm"
                        />
                      </label>
                      <div>
                        <div className="mb-1 flex items-center gap-2">
                          <div
                            className="h-3 w-3 rounded-full"
                            style={{ backgroundColor: entry.categoryColor ?? '#6B7280' }}
                          />
                          <span className="text-theme-text-primary font-semibold">{entry.userName ?? 'Unknown'}</span>
                          <span className="text-theme-text-muted text-sm">-</span>
                          <span className="text-theme-text-secondary text-sm">{entry.categoryName}</span>
                        </div>
                        <div className="text-theme-text-secondary text-sm">
                          <span>{formatDate(entry.clockInAt, tz)}</span>
                          <span className="mx-2">|</span>
                          <span>{formatDuration(entry.durationMinutes)}</span>
                          <span className="mx-2">|</span>
                          <span>{entryMethodLabel(entry.entryMethod)}</span>
                        </div>
                        <EntrySystemMarks entry={entry} />
                        {entry.description && <p className="text-theme-text-muted mt-1 text-sm">{entry.description}</p>}
                        {needsAnotherApprover(entry) && (
                          <p id={`own-entry-${entry.id}`} className="text-theme-text-secondary mt-1 text-sm">
                            This is your own entry. Another approver must approve it.
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {rejectingEntryId === entry.id ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={rejectionReason}
                            maxLength={NOTE_MAX_LENGTH}
                            onChange={(e) => setRejectionReason(e.target.value)}
                            placeholder="Reason for rejecting"
                            aria-label="Reason for rejecting"
                            className="form-input w-auto min-w-0 flex-1"
                          />
                          <button
                            onClick={() => {
                              void handleReject(entry.id);
                            }}
                            disabled={reviewBusy}
                            className="btn-primary rounded-sm px-3 py-1 text-sm disabled:opacity-50"
                          >
                            Deny
                          </button>
                          <button
                            onClick={() => {
                              setRejectingEntryId(null);
                              setRejectionReason('');
                            }}
                            type="button"
                            className="text-theme-text-muted touch:min-h-11 px-2 text-sm"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => startEditEntry(entry)}
                            aria-label={`Edit ${entryLabel(entry)}`}
                            className="touch:min-h-11 card-secondary text-theme-text-secondary hover:bg-theme-surface-hover flex items-center gap-1 px-3 py-1.5 text-sm transition"
                          >
                            <Pencil className="h-3.5 w-3.5" /> Edit
                          </button>
                          <button
                            onClick={() => {
                              void handleApprove(entry.id);
                            }}
                            type="button"
                            disabled={reviewBusy || needsAnotherApprover(entry)}
                            aria-label={`Approve ${entryLabel(entry)}`}
                            aria-describedby={needsAnotherApprover(entry) ? `own-entry-${entry.id}` : undefined}
                            className="btn-success touch:min-h-11 flex items-center gap-1 px-3 py-1.5 text-sm transition disabled:opacity-50"
                          >
                            <Check className="h-4 w-4" /> Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              // Another entry's typed reason must not carry over to this one.
                              setRejectionReason('');
                              setRejectingEntryId(entry.id);
                            }}
                            aria-label={`Deny ${entryLabel(entry)}`}
                            className="btn-primary touch:min-h-11 flex items-center gap-1 px-3 py-1.5 text-sm transition"
                          >
                            <X className="h-4 w-4" /> Deny
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Pending Pagination */}
          {pendingTotalPages > 1 && (
            <div className="mt-4 flex items-center justify-center gap-4">
              <button
                onClick={() => setPendingPage((p) => Math.max(0, p - 1))}
                disabled={pendingPage === 0}
                className="text-theme-text-secondary hover:text-theme-text-primary flex items-center gap-1 px-3 py-1 text-sm disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" /> Previous
              </button>
              <span className="text-theme-text-muted text-sm">
                Page {pendingPage + 1} of {pendingTotalPages}
              </span>
              <button
                onClick={() => setPendingPage((p) => Math.min(pendingTotalPages - 1, p + 1))}
                disabled={pendingPage >= pendingTotalPages - 1}
                className="text-theme-text-secondary hover:text-theme-text-primary flex items-center gap-1 px-3 py-1 text-sm disabled:cursor-not-allowed disabled:opacity-40"
              >
                Next <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default PendingReviewTab;
