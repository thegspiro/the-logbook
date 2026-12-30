/**
 * Skills Testing - Test Records Tab
 *
 * Renders inside the Training Admin Hub for viewing and managing
 * all skill test records across the organization.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Ban, CheckCircle2, CircleSlash, Download, Plus, Search, Send, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { useSkillsTestingStore } from '../stores/skillsTestingStore';
import { useAuthStore } from '../stores/authStore';
import { addCalendarDays, calendarDaysBetween, formatDate, getTodayLocalDate } from '../utils/dateFormatting';
import { useTimezone } from '../hooks/useTimezone';
import type { SkillTestListItem, SkillTestListParams } from '../types/skillsTesting';
import { ConfirmDialog, DateRangePicker, EmptyState, Pagination } from '../components/ux';
import { DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS } from '../constants/config';
import { Modal } from '../components/Modal';
import { getErrorMessage } from '../utils/errorHandling';
import { MIN_VOID_REASON_LENGTH } from '../components/training/SkillTestOfficerActions';
import { formatScore } from '../utils/skillScoreFormat';
import { skillTestStatusLabel } from '../utils/skillTestStatus';
import { ClipboardList } from 'lucide-react';
import { attributionName } from '../utils/memberName';
import { LoadFailedNotice } from '../components/training/LoadFailedNotice';
import { isStationDevice } from '../utils/stationDevice';

/** Sentinel for the status dropdown. Not a SkillTestStatus — pending validation
 *  is a property of a *completed* test, so it maps to its own query param. */
const PENDING_FILTER = 'pending_validation';

/** The widest window the CSV export accepts — `EXPORT_MAX_SPAN_DAYS` in
 *  `backend/app/api/v1/endpoints/skills_testing.py`, which refuses anything
 *  longer. Checked here so the button says why rather than downloading an
 *  error. */
const EXPORT_MAX_SPAN_DAYS = 366;

/** The window the tab opens on. A year, inside the export's ceiling, so the
 *  Export button works without the officer touching the range first. */
const DEFAULT_RANGE_DAYS = 365;

/** Whether a test can still be scored — the only kind of row that offers a way
 *  back into the evaluation.
 *
 *  Named positively rather than testing `!completed_at`: cancelled and voided
 *  tests have no completion date either, and treating "no completion date" as
 *  "still in progress" is what offered a cancelled test "Start" and
 *  routed it to the scoring screen. */
const isOpenForScoring = (test: SkillTestListItem): boolean => test.status === 'draft' || test.status === 'in_progress';

// ── Sub-components ─────────────────────────────────────────────

const StatusBadge: React.FC<{ status: string }> = ({ status }) => {
  const styles: Record<string, string> = {
    in_progress: 'bg-blue-100 text-blue-900 dark:bg-blue-900/30 dark:text-blue-300',
    completed: 'bg-green-100 text-green-900 dark:bg-green-900/30 dark:text-green-300',
    cancelled: 'bg-red-100 text-red-900 dark:bg-red-900/30 dark:text-red-300',
    voided: 'bg-amber-100 text-amber-900 dark:bg-amber-900/30 dark:text-amber-300',
    pass: 'bg-green-100 text-green-900 dark:bg-green-900/30 dark:text-green-300',
    fail: 'bg-red-100 text-red-900 dark:bg-red-900/30 dark:text-red-300',
    incomplete: 'bg-theme-surface-secondary text-theme-text-primary',
  };
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${styles[status] ?? 'bg-theme-surface-secondary text-theme-text-primary'}`}
    >
      {skillTestStatusLabel(status)}
    </span>
  );
};

const TestCard: React.FC<{
  test: SkillTestListItem;
  onClick: () => void;
  onDelete: () => void;
  onVoid: () => void;
  onCancel: () => void;
  onRelease: () => void;
  /** A release for this row is on its way to the server. */
  releasing?: boolean;
  onValidate: () => void;
  /** Selection is offered only in the review queue. Everywhere else the list
   *  mixes drafts, practice runs and closed records, and there is no one action
   *  a selection across those could mean. */
  selectable?: boolean;
  selected?: boolean;
  onToggleSelected?: () => void;
  /** The officer is this test's candidate. The backend refuses them
   *  validating, returning or voiding it (separation of duties, CS-8), so the
   *  row offers none of those. */
  ownResult?: boolean;
  /** Cancelling an unfinished test is the only action offered. */
  atStation: boolean;
}> = ({
  test,
  onClick,
  onDelete,
  onVoid,
  onCancel,
  onRelease,
  releasing,
  onValidate,
  selectable,
  selected,
  onToggleSelected,
  ownResult,
  atStation,
}) => {
  const tz = useTimezone();
  return (
    // The card holds its own actions (select, validate, release, void…), so it
    // cannot itself be a button: axe's nested-interactive, and a screen reader
    // announced one button containing several. The title is the button, and
    // its ::after spans the card so a tap anywhere still opens the test; the
    // checkbox and the actions sit above that layer (`relative z-10`).
    <div
      role="group"
      aria-label={`${test.template_name}, ${test.candidate_name}`}
      className="card relative w-full p-4 text-left hover:border-red-500/50"
    >
      {/* On a phone the score and actions take their own row under the title:
          beside it they left the template name a few characters before it
          truncated, and stacked every badge one per line. */}
      <div className="split-row gap-3 sm:items-center">
        <div className="split-row-main flex items-start">
          {selectable && (
            // Stops the row's own click handler: ticking a box must not also open
            // the scorecard underneath it.
            <input
              type="checkbox"
              checked={!!selected}
              onClick={(e) => e.stopPropagation()}
              onChange={() => onToggleSelected?.()}
              aria-label={`Select ${test.candidate_name}'s ${test.template_name} result`}
              className="form-checkbox relative z-10 mr-3 shrink-0"
            />
          )}
          <div className="min-w-0 flex-1">
            <div className="mb-1 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onClick}
                className="text-theme-text-primary focus-visible:after:ring-theme-focus-ring touch:min-h-11 touch:py-2.5 min-w-0 text-left font-medium break-words after:absolute after:inset-0 after:rounded-lg focus-visible:outline-hidden focus-visible:after:ring-2 sm:truncate"
              >
                {test.template_name}
              </button>
              <StatusBadge status={test.status} />
              {test.result !== 'incomplete' && <StatusBadge status={test.result} />}
              {test.is_practice && (
                <span className="inline-flex items-center rounded-full bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-800 dark:bg-blue-900/30 dark:text-blue-300">
                  Practice
                </span>
              )}
              {test.pending_validation && (
                <span className="inline-flex items-center rounded-full bg-purple-100 px-2 py-0.5 text-xs font-medium text-purple-800 dark:bg-purple-900/30 dark:text-purple-300">
                  Needs validation
                </span>
              )}
            </div>
            <p className="text-theme-text-muted text-sm">
              Candidate: {test.candidate_name} &middot; Examiner:{' '}
              {attributionName(test.examiner_name, test.examiner_id)}
            </p>
          </div>
        </div>
        <div className="split-row-aside relative z-10 flex flex-wrap items-center gap-3 sm:ml-auto sm:pl-4">
          <div className="mr-auto sm:mr-0 sm:text-right">
            {test.overall_score != null && (
              <p className="text-theme-text-primary text-lg font-bold">{formatScore(test.overall_score)}</p>
            )}
            {/* An unfinished test is the one row on this screen with work
                waiting on it, and it read as muted grey status text — nothing
                said the row was the way back into the evaluation. */}
            {test.completed_at ? (
              <p className="text-theme-text-muted text-xs">{formatDate(test.completed_at, tz)}</p>
            ) : (
              /* Gated on status, not on the absence of completed_at. A
                 cancelled test has no completion date either, and offering it
                 "Start" invited the officer back into an evaluation that
                 is closed — the one row on this screen that is explicitly
                 read-only. */
              isOpenForScoring(test) && (
                <p className="text-xs font-medium text-blue-900 dark:text-blue-300">
                  {test.started_at ? 'Resume' : 'Start'}
                </p>
              )
            )}
          </div>
          {/* Three different ways a test leaves the active list, and they are
            not interchangeable:
              practice  → delete. It was never recorded, so nothing is lost.
              scored    → void. An evaluation record the member's certification
                          may rest on; withdrawing it keeps the row, its reason,
                          and its author.
              unscored  → cancel. Abandoned mid-session, so there is no result
                          to withdraw and nothing to release from the pipeline.
            Already-closed rows (voided/cancelled) offer no action. */}
          {atStation && (test.is_practice || test.status === 'completed') ? null : test.is_practice ? (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onDelete();
              }}
              className="text-theme-text-muted touch-target-phone rounded-lg p-2 transition-colors hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-900/20"
              aria-label={`Delete practice attempt for ${test.candidate_name}`}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          ) : test.status === 'completed' ? (
            <>
              {/* A member ran this evaluation; nothing counts until an officer
                  accepts it. Offered before release because releasing a result
                  the department has not yet accepted puts the cart first. */}
              {ownResult && (
                <span className="text-theme-text-muted relative z-10 text-xs">Another officer decides this one</span>
              )}
              {test.pending_validation && !ownResult && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onValidate();
                  }}
                  className="text-theme-text-muted touch-target-phone rounded-lg p-2 transition-colors hover:bg-purple-50 hover:text-purple-600 dark:hover:bg-purple-900/20"
                  aria-label={`Validate result for ${test.candidate_name}`}
                >
                  <CheckCircle2 className="h-4 w-4" />
                </button>
              )}
              {/* Only meaningful under the on_release mode; the endpoint is
                  idempotent and refuses tests whose results are never shown,
                  so offering it on any unreleased result is safe and saves the
                  officer working out which mode a template uses. Not on a
                  result still waiting to be accepted: the scorecard refuses
                  that ("Accept the result first."), as there is no decided
                  outcome to release yet. */}
              {!test.released_at && test.pending_validation !== true && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onRelease();
                  }}
                  disabled={releasing}
                  className="text-theme-text-muted touch-target-phone rounded-lg p-2 transition-colors hover:bg-green-50 hover:text-green-600 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-green-900/20"
                  aria-label={`Release results to ${test.candidate_name}`}
                >
                  <Send className="h-4 w-4" />
                </button>
              )}
              {!ownResult && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onVoid();
                  }}
                  className="text-theme-text-muted touch-target-phone rounded-lg p-2 transition-colors hover:bg-amber-50 hover:text-amber-600 dark:hover:bg-amber-900/20"
                  aria-label={`Void test for ${test.candidate_name}`}
                >
                  <Ban className="h-4 w-4" />
                </button>
              )}
            </>
          ) : test.status === 'draft' || test.status === 'in_progress' ? (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onCancel();
              }}
              className="text-theme-text-muted touch-target-phone rounded-lg p-2 transition-colors hover:bg-amber-50 hover:text-amber-600 dark:hover:bg-amber-900/20"
              aria-label={`Cancel unfinished test for ${test.candidate_name}`}
            >
              <CircleSlash className="h-4 w-4" />
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
};

// ── Main component ─────────────────────────────────────────────

const SkillsTestingTestRecordsTab: React.FC = () => {
  const navigate = useNavigate();
  const tz = useTimezone();
  // The server refuses accepting, releasing, voiding and deleting a test at a
  // shared station (station_areas.py).
  const atStation = useAuthStore((s) => Boolean(s.user?.station));
  const {
    tests,
    testsTotal,
    testsLoading,
    testsError,
    loadTests,
    deleteTest,
    voidTest,
    cancelTest,
    releaseTest,
    validateTest,
    bulkValidateTests,
    templates,
    loadTemplates,
  } = useSkillsTestingStore();
  // The Needs Validation tile links straight here with ?status=pending_validation,
  // so the queue opens on the rows it counted rather than on everything.
  const [searchParams] = useSearchParams();
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>(searchParams.get('status') ?? '');
  // The list is paged by the server, so search runs there too: filtering in
  // the browser would only ever search the page on screen.
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [pageAt, setPageAt] = useState<{ key: string; page: number }>({ key: '', page: 1 });
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  // The tile's deep link to the review queue opens undated. The queue is
  // everything awaiting sign-off, whatever its age — the count on the tile —
  // and a default window would hide the oldest results, which are the ones
  // most overdue for review.
  const [rangeStart, setRangeStart] = useState(() =>
    searchParams.get('status') === PENDING_FILTER ? '' : addCalendarDays(getTodayLocalDate(tz), -DEFAULT_RANGE_DAYS)
  );
  const [rangeEnd, setRangeEnd] = useState(() =>
    searchParams.get('status') === PENDING_FILTER ? '' : getTodayLocalDate(tz)
  );
  const [voidTarget, setVoidTarget] = useState<SkillTestListItem | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voiding, setVoiding] = useState(false);
  // In-app dialogs rather than window.confirm / window.prompt. Beyond looking
  // like the rest of the app, prompts are suppressible: a browser that blocks
  // them returns null, which is indistinguishable from "cancelled" — so
  // cancelling a test silently did nothing at all.
  const [deleteTarget, setDeleteTarget] = useState<SkillTestListItem | null>(null);
  const [validateTarget, setValidateTarget] = useState<SkillTestListItem | null>(null);
  const [cancelTarget, setCancelTarget] = useState<SkillTestListItem | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  // Selection lives only while the queue is on screen. Keyed by id rather than
  // index so a refetch that reorders rows cannot silently move a tick from one
  // candidate's result to another's.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkValidating, setBulkValidating] = useState(false);
  // Releasing emails the candidate, so a second tap while the first request is
  // out would send a second email. The ref is the guard — two taps can land
  // before React re-renders with the button disabled — and the state drives
  // the disabled button.
  const releasingRef = useRef<Set<string>>(new Set());
  const [releasingIds, setReleasingIds] = useState<ReadonlySet<string>>(new Set());

  // "Needs validation" is a filter over completed tests rather than another
  // status value, so it lives in the same dropdown but maps to its own param.
  const pendingOnly = statusFilter === PENDING_FILTER;

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 300);
    return () => clearTimeout(t);
  }, [searchQuery]);

  // The filters both the list and the export read, so the file is the rows the
  // officer is looking at. A half-entered or backwards range filters nothing
  // (the server would refuse a backwards one), and the line under the picker
  // says so.
  const rangeComplete = !!(rangeStart && rangeEnd);
  const hasRange = rangeComplete && rangeStart <= rangeEnd;
  const filters = useMemo<SkillTestListParams>(
    () => ({
      ...(pendingOnly ? { pending_validation: true } : statusFilter ? { status: statusFilter } : {}),
      ...(debouncedSearch ? { search: debouncedSearch } : {}),
      ...(hasRange ? { date_from: rangeStart, date_to: rangeEnd } : {}),
    }),
    [pendingOnly, statusFilter, debouncedSearch, hasRange, rangeStart, rangeEnd]
  );

  // Any filter change returns to the first page, so results are not hidden on
  // a page that no longer exists. Derived in the same render rather than reset
  // by an effect, which would first fetch the old page number under the new
  // filters and then fetch again.
  const filtersKey = `${JSON.stringify(filters)}|${pageSize}`;
  const page = pageAt.key === filtersKey ? pageAt.page : 1;
  const setPage = (next: number) => setPageAt({ key: filtersKey, page: next });

  const reloadTests = useCallback(
    () => loadTests({ ...filters, limit: pageSize, offset: (page - 1) * pageSize }),
    [loadTests, filters, page, pageSize]
  );

  useEffect(() => {
    void reloadTests();
  }, [reloadTests]);

  useEffect(() => {
    void loadTemplates({ status: 'published' });
  }, [loadTemplates]);

  useEffect(() => {
    // Dropped on every filter or page change: a tick made against one view
    // means nothing in another, and carrying it would let an officer validate
    // rows they can no longer see.
    setSelectedIds(new Set());
  }, [filters, page, pageSize]);

  // Whether an empty list may just be the filters talking, rather than a
  // department with nothing recorded.
  const narrowed = !!debouncedSearch || hasRange;

  const rangeDays = hasRange ? calendarDaysBetween(rangeEnd, rangeStart) : null;
  // The link opens the file's own address, which a station refuses with a bare
  // error page that a full-screen browser has no way back from.
  const exportBlockedReason = isStationDevice()
    ? 'Exports are not available at a shared station'
    : !rangeComplete
      ? 'Choose a date range to export'
      : !hasRange || rangeDays === null
        ? 'The start date must be on or before the end date'
        : rangeDays > EXPORT_MAX_SPAN_DAYS
          ? 'An export can cover at most a year — narrow the date range'
          : null;
  const exportHref = `/api/v1/training/skills-testing/tests/export/csv?${new URLSearchParams({
    detail: 'criteria',
    ...Object.fromEntries(Object.entries(filters).map(([key, value]) => [key, String(value)])),
  }).toString()}`;

  // Only rows that could actually be validated. Search narrows the queue, so
  // "select all" must mean what is on screen — selecting rows the officer has
  // filtered away is how a bulk action surprises someone.
  const userId = useAuthStore((state) => state.user?.id);
  const isOwn = (t: SkillTestListItem) => !!userId && t.candidate_id === userId;
  // The officer's own result is left out: bulk-validating it would only come
  // back refused (separation of duties).
  const selectableTests = pendingOnly ? tests.filter((t) => t.pending_validation && !isOwn(t)) : [];
  const allSelected = selectableTests.length > 0 && selectableTests.every((t) => selectedIds.has(t.id));

  const toggleSelected = (id: string) =>
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleSelectAll = () => setSelectedIds(allSelected ? new Set() : new Set(selectableTests.map((t) => t.id)));

  const handleBulkValidate = async () => {
    const ids = selectableTests.filter((t) => selectedIds.has(t.id)).map((t) => t.id);
    if (ids.length === 0) return;
    setBulkValidating(true);
    try {
      const result = await bulkValidateTests(ids);
      // Partial success is the normal outcome — a colleague may have acted on
      // one of these since the queue loaded. Reported rather than swallowed, or
      // the officer walks away believing the queue is clear.
      if (result.skipped.length > 0) {
        toast.success(`Accepted ${result.validated.length}`);
        toast.error(`${result.skipped.length} could not be accepted: ${result.skipped[0]?.reason ?? 'unknown reason'}`);
      } else {
        toast.success(`Accepted ${result.validated.length} result${result.validated.length === 1 ? '' : 's'}`);
      }
      setSelectedIds(new Set());
      await reloadTests();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to accept results'));
    } finally {
      setBulkValidating(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    const test = deleteTarget;
    setDeleteTarget(null);
    try {
      await deleteTest(test.id);
      toast.success('Practice attempt deleted');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to delete practice attempt'));
    }
  };

  const handleCancel = async () => {
    if (!cancelTarget) return;
    const test = cancelTarget;
    const reason = cancelReason.trim();
    closeCancelModal();
    try {
      await cancelTest(test.id, reason || undefined);
      toast.success('Test cancelled');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to cancel test'));
    }
  };

  const handleValidate = async () => {
    if (!validateTarget) return;
    const test = validateTarget;
    setValidateTarget(null);
    try {
      await validateTest(test.id);
      toast.success('Result validated');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to validate result'));
    }
  };

  const handleRelease = async (test: SkillTestListItem) => {
    if (releasingRef.current.has(test.id)) return;
    releasingRef.current.add(test.id);
    setReleasingIds(new Set(releasingRef.current));
    try {
      await releaseTest(test.id);
      toast.success(`Results released to ${test.candidate_name}`);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to release results'));
    } finally {
      releasingRef.current.delete(test.id);
      setReleasingIds(new Set(releasingRef.current));
    }
  };

  const closeVoidModal = () => {
    setVoidTarget(null);
    setVoidReason('');
  };

  const closeCancelModal = () => {
    setCancelTarget(null);
    setCancelReason('');
  };

  const handleVoid = async () => {
    if (!voidTarget || voidReason.trim().length < MIN_VOID_REASON_LENGTH) return;

    setVoiding(true);
    try {
      await voidTest(voidTarget.id, voidReason.trim());
      toast.success('Test result voided');
      closeVoidModal();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to void test result'));
    } finally {
      setVoiding(false);
    }
  };

  return (
    <div className="py-6">
      {/* Toolbar */}
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        <div className="field-min relative flex-1">
          <Search className="text-theme-text-muted absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
          <input
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            type="text"
            aria-label="Search tests..."
            placeholder="Search tests..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="form-input placeholder:text-theme-text-muted pr-4 pl-10"
          />
        </div>
        <div className="flex gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="form-input px-3"
            aria-label="Filter by status"
          >
            <option value="">All Statuses</option>
            <option value={PENDING_FILTER}>Needs Validation</option>
            <option value="draft">Draft</option>
            <option value="in_progress">In Progress</option>
            <option value="completed">Completed</option>
            <option value="cancelled">Cancelled</option>
            <option value="voided">Voided</option>
          </select>
          {/* A direct link rather than a fetch: the response is a file
              download, and routing it through axios would buffer the whole
              CSV in memory only to hand it back to the browser to save. The
              server refuses an export without a bounded date range, so
              without one this is a disabled button that says why. */}
          {exportBlockedReason ? (
            <button
              type="button"
              disabled
              className="btn-icon border-theme-surface-border text-theme-text-primary flex shrink-0 cursor-not-allowed items-center gap-2 rounded-lg border px-3 text-sm font-medium whitespace-nowrap opacity-50"
              title={exportBlockedReason}
              aria-label={`Export unavailable: ${exportBlockedReason}`}
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Export</span>
            </button>
          ) : (
            <a
              href={exportHref}
              className="btn-icon border-theme-surface-border text-theme-text-primary hover:bg-theme-surface-hover flex shrink-0 items-center gap-2 rounded-lg border px-3 text-sm font-medium whitespace-nowrap"
              title="Export these test records as CSV — one row per evaluated step"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Export</span>
            </a>
          )}
          <Link
            to="/training/skills-testing/test/new"
            className="btn-primary flex shrink-0 items-center gap-2 font-medium whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            <span className="hidden sm:inline">Start Test</span>
            <span className="sm:hidden">Start</span>
          </Link>
        </div>
      </div>

      {/* Dated by completion, or by when the test was opened if it is still
          unfinished — the same date the export filters on. */}
      <div className="mb-6 flex flex-col gap-1">
        <DateRangePicker
          startDate={rangeStart}
          endDate={rangeEnd}
          onChange={(s, e) => {
            setRangeStart(s);
            setRangeEnd(e);
          }}
        />
        {exportBlockedReason && <p className="text-theme-text-muted text-xs">{exportBlockedReason}.</p>}
      </div>

      {/* Review-queue controls. Only in the pending view: elsewhere the list
          mixes drafts, practice runs and closed records, and there is no single
          action a selection across those could mean. */}
      {pendingOnly && !atStation && selectableTests.length > 0 && (
        <div className="card mb-3 flex flex-wrap items-center justify-between gap-3 p-3">
          <label className="mobile-touch-target flex cursor-pointer items-center justify-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={allSelected}
              onChange={toggleSelectAll}
              className="form-checkbox"
              aria-label="Select every result on this page"
            />
            <span className="text-theme-text-secondary">
              {selectedIds.size > 0
                ? `${selectedIds.size} of ${selectableTests.length} selected`
                : `Select all ${selectableTests.length} on this page`}
            </span>
          </label>
          <button
            onClick={() => void handleBulkValidate()}
            disabled={selectedIds.size === 0 || bulkValidating}
            className="mobile-touch-target flex items-center gap-2 rounded-lg bg-purple-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-purple-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <CheckCircle2 className="h-4 w-4" />
            {bulkValidating ? 'Accepting…' : `Accept ${selectedIds.size || ''}`.trim()}
          </button>
        </div>
      )}

      {/* Tests List */}
      {testsLoading ? (
        <div className="flex justify-center py-12" role="status" aria-live="polite">
          <div className="h-8 w-8 animate-spin rounded-full border-t-2 border-b-2 border-red-500" />
        </div>
      ) : testsError ? (
        // Ahead of the empty state: with the load failed, "Nothing waiting on
        // you" would be a claim about a queue nobody has read.
        <LoadFailedNotice message={testsError} onRetry={() => void reloadTests()} />
      ) : tests.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={ClipboardList}
            title={pendingOnly && !narrowed ? 'Nothing waiting on you' : 'No test records found'}
            description={
              narrowed
                ? 'Nothing in this date range matches. Widen the range or clear the search to see more.'
                : pendingOnly
                  ? 'Every official result has been validated. Member-run evaluations show up here when they need your sign-off.'
                  : templates.length > 0
                    ? 'No skills tests have been recorded yet. Start one to track member progress.'
                    : 'Add a test template before recording skills tests.'
            }
            actions={
              templates.length > 0 && !pendingOnly
                ? [{ label: 'Start a new test', onClick: () => void navigate('/training/skills-testing/test/new') }]
                : undefined
            }
          />
        </div>
      ) : (
        <div className="space-y-3">
          {tests.map((test) => (
            <TestCard
              key={test.id}
              test={test}
              // An unfinished test opens on the scoring screen, a finished one
              // on its scorecard. Both routes render the same page, which picks
              // by status — this just keeps the address bar honest about which
              // one the officer is looking at.
              onClick={() =>
                void navigate(
                  isOpenForScoring(test)
                    ? `/training/skills-testing/test/${test.id}/active`
                    : `/training/skills-testing/test/${test.id}`
                )
              }
              onDelete={() => setDeleteTarget(test)}
              onVoid={() => setVoidTarget(test)}
              onCancel={() => setCancelTarget(test)}
              onRelease={() => void handleRelease(test)}
              releasing={releasingIds.has(test.id)}
              onValidate={() => setValidateTarget(test)}
              selectable={!!(pendingOnly && test.pending_validation) && !isOwn(test) && !atStation}
              ownResult={isOwn(test)}
              atStation={atStation}
              selected={selectedIds.has(test.id)}
              onToggleSelected={() => toggleSelected(test.id)}
            />
          ))}
        </div>
      )}

      {!testsLoading && (testsTotal > pageSize || page > 1) && (
        <Pagination
          currentPage={page}
          totalItems={testsTotal}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          pageSizeOptions={[...PAGE_SIZE_OPTIONS]}
          className="mt-4"
        />
      )}

      <Modal
        isOpen={voidTarget !== null}
        onClose={closeVoidModal}
        title="Void test result"
        size="md"
        footer={
          <div className="flex justify-end gap-2">
            <button
              onClick={closeVoidModal}
              className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover rounded-lg border px-4 py-2 transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={() => void handleVoid()}
              disabled={voiding || voidReason.trim().length < MIN_VOID_REASON_LENGTH}
              className="rounded-lg bg-amber-700 px-4 py-2 font-medium text-white transition-colors hover:bg-amber-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {voiding ? 'Voiding...' : 'Void result'}
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          <p className="text-theme-text-secondary text-sm">
            Voiding withdraws this result for{' '}
            <span className="text-theme-text-primary font-medium">{voidTarget?.candidate_name}</span> (
            {voidTarget?.template_name}) without deleting it.{' '}
            {/* A pending submission was never a result: the candidate is told it
                was voided, and never sees the reason (SKT4-6, SKT17-1). */}
            {voidTarget?.pending_validation
              ? 'It was never accepted, so it stops here and counts toward nothing.'
              : "The record stays in the member's history marked as voided, stops counting toward testing statistics, and releases any training requirement this test completed."}
          </p>
          <div>
            <label htmlFor="void-reason" className="form-label">
              Reason for voiding
            </label>
            <textarea
              id="void-reason"
              rows={3}
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              placeholder="e.g. Scored against the wrong candidate"
              className="form-input"
            />
            <p className="text-theme-text-muted mt-1 text-xs">
              Required, at least {MIN_VOID_REASON_LENGTH} characters.{' '}
              {voidTarget?.pending_validation
                ? `${voidTarget.candidate_name || 'The candidate'} is told the test was voided, but is not shown this reason.`
                : 'The member can see this reason.'}
            </p>
          </div>
        </div>
      </Modal>

      {/* Cancelling withdraws no result and makes no claim about the candidate,
          so unlike voiding the reason stays optional. */}
      <Modal
        isOpen={cancelTarget !== null}
        onClose={closeCancelModal}
        title="Cancel unfinished test"
        size="md"
        footer={
          <div className="flex justify-end gap-2">
            <button
              onClick={closeCancelModal}
              className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover rounded-lg border px-4 py-2 transition-colors"
            >
              Keep it open
            </button>
            <button
              onClick={() => void handleCancel()}
              className="rounded-lg bg-amber-700 px-4 py-2 font-medium text-white transition-colors hover:bg-amber-800"
            >
              Cancel test
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          <p className="text-theme-text-secondary text-sm">
            Closes out the unfinished test for{' '}
            <span className="text-theme-text-primary font-medium">{cancelTarget?.candidate_name}</span> (
            {cancelTarget?.template_name}). Anything already scored is kept, but no result is recorded.
          </p>
          <div>
            <label htmlFor="cancel-reason" className="form-label">
              Reason (optional)
            </label>
            <textarea
              id="cancel-reason"
              rows={2}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="e.g. Drill called off for a run"
              className="form-input"
            />
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        isOpen={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleDelete()}
        title="Delete practice attempt?"
        message={`The practice attempt for ${deleteTarget?.candidate_name ?? 'this member'} (${deleteTarget?.template_name ?? ''}) will be deleted for good. Practice attempts are never part of a member's record, so nothing else changes.`}
        cancelLabel="Keep it"
        confirmLabel="Delete"
      />

      <ConfirmDialog
        isOpen={validateTarget !== null}
        onClose={() => setValidateTarget(null)}
        onConfirm={() => void handleValidate()}
        title="Validate this result?"
        message={`Accepting ${validateTarget?.examiner_name ?? 'the examiner'}'s evaluation of ${validateTarget?.candidate_name ?? 'this member'} makes it count: it credits any linked program requirement, and uses one of their attempts. They see it too, unless this test keeps its results back or waits for a release. To reject it instead, void it with a reason.`}
        cancelLabel="Not yet"
        confirmLabel="Validate"
        variant="info"
      />
    </div>
  );
};

export default SkillsTestingTestRecordsTab;
