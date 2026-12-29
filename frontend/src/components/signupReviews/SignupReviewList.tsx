/**
 * Imported sign-ups with no recorded time, for officers to settle.
 *
 * The Historical Data Import compares who signed up with who recorded time.
 * What it cannot match is listed here: shifts in Scheduling Administration,
 * events in Events Administration. Nothing counts as attended until an
 * officer says so (owner decisions, 2026-12-28).
 */

import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { CalendarCheck } from 'lucide-react';
import toast from 'react-hot-toast';
import { Link } from 'react-router';
import { useConfirm } from '../../contexts/ConfirmContext';
import { useTimezone } from '../../hooks/useTimezone';
import { signupReviewService } from '../../services/signupReviewService';
import { useAuthStore } from '../../stores/authStore';
import {
  SignupReviewStatus,
  SignupReviewView,
  type SignupReviewItem,
  type SignupReviewKind,
  type SignupReviewPage,
} from '../../types/signupReview';
import { countOf } from '../../utils/countOf';
import { formatDate, formatNumber } from '../../utils/dateFormatting';
import { getErrorMessage } from '../../utils/errorHandling';
import { EmptyState, Pagination } from '../ux';
import SettleSignupDialog from './SettleSignupDialog';
import { signupWhen } from './signupWhen';

const PAGE_SIZE = 50;

const VIEWS: { value: SignupReviewView; label: string }[] = [
  { value: SignupReviewView.OPEN, label: 'Needs an answer' },
  { value: SignupReviewView.MATCHED, label: 'Matched to other time' },
  { value: SignupReviewView.SETTLED, label: 'Settled' },
];

const EMPTY: Record<SignupReviewView, [title: string, description: string]> = {
  open: [
    'No sign-ups need an answer',
    'Past sign-ups appear here when a historical import finds no recorded time for them.',
  ],
  matched: [
    'Nothing matched to other time',
    'Sign-ups backed by a class, office work or an outside shift appear here.',
  ],
  settled: ['Nothing settled yet', 'Answers officers give appear here, and can be taken back.'],
};

const MATCHED_KINDS: Record<string, string> = {
  shift_attendance: 'shift hours',
  external_shift_hours: 'an outside agency shift',
  admin_hours_entry: 'administrative hours',
  training_record: 'a training record',
};

const outcome = (item: SignupReviewItem): string => {
  switch (item.status) {
    case SignupReviewStatus.MATCHED:
      return `Backed by ${MATCHED_KINDS[item.matched_kind ?? ''] ?? 'recorded time'}`;
    case SignupReviewStatus.RECORDED:
      return 'Time recorded';
    case SignupReviewStatus.ABSENT:
      return 'Did not attend';
    case SignupReviewStatus.COVERED:
      return item.covered_by ? `Covered by ${item.covered_by}` : 'Covered by another member';
    case SignupReviewStatus.DISMISSED:
      return 'Dismissed';
    case SignupReviewStatus.OPEN:
      return 'No recorded time';
  }
};

interface Props {
  kind: SignupReviewKind;
}

const SignupReviewList: React.FC<Props> = ({ kind }) => {
  const id = useId();
  const tz = useTimezone();
  const { confirm } = useConfirm();
  const viewerId = useAuthStore((s) => s.user?.id);
  const [view, setView] = useState<SignupReviewView>(SignupReviewView.OPEN);
  const [memberId, setMemberId] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [includeOlder, setIncludeOlder] = useState(false);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<SignupReviewPage | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [settling, setSettling] = useState<SignupReviewItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Filters can change faster than the server answers; only the newest read
  // may reach the list.
  const latestRead = useRef(0);
  const load = useCallback(async () => {
    const read = ++latestRead.current;
    setBusy(true);
    setError(null);
    try {
      const next = await signupReviewService.list({
        kind,
        view,
        member_id: memberId || undefined,
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
        include_older: includeOlder || undefined,
        offset: (page - 1) * PAGE_SIZE,
        limit: PAGE_SIZE,
      });
      if (read !== latestRead.current) return;
      // Settling the last sign-ups on the last page leaves it empty.
      if (next.items.length === 0 && next.total > 0 && page > 1) {
        setPage(Math.max(1, Math.ceil(next.total / PAGE_SIZE)));
        return;
      }
      setData(next);
      setPicked(new Set());
    } catch (err: unknown) {
      if (read !== latestRead.current) return;
      setData(null);
      setError(getErrorMessage(err, 'Could not read the sign-ups'));
    } finally {
      if (read === latestRead.current) setBusy(false);
    }
  }, [kind, view, memberId, dateFrom, dateTo, includeOlder, page]);

  useEffect(() => {
    void load();
  }, [load]);

  const filter = (apply: () => void) => {
    apply();
    setPage(1);
  };

  const togglePicked = (reviewId: string, on: boolean) =>
    setPicked((current) => {
      const next = new Set(current);
      if (on) next.add(reviewId);
      else next.delete(reviewId);
      return next;
    });

  const settlePicked = async (action: 'absent' | 'dismiss') => {
    const count = countOf(picked.size, 'sign-up');
    const ok = await confirm(
      action === 'absent'
        ? {
            title: `Mark ${count} as not attended?`,
            message: 'Shift and outreach seats are marked as no-shows. You can take this back under Settled.',
            confirmLabel: 'Did not attend',
            cancelLabel: 'Keep them open',
          }
        : {
            title: `Dismiss ${count}?`,
            message: 'They stop being asked about and do not count as attended. You can take this back under Settled.',
            confirmLabel: 'Dismiss',
            cancelLabel: 'Keep them open',
          }
    );
    if (!ok) return;
    setBusy(true);
    try {
      const changed = await signupReviewService.settle([...picked], action);
      toast.success(`${countOf(changed, 'sign-up')} settled`);
      await load();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not settle those sign-ups'));
      setBusy(false);
    }
  };

  const reopen = async (item: SignupReviewItem) => {
    const ok = await confirm({
      title: 'Take this answer back?',
      message:
        item.status === SignupReviewStatus.RECORDED
          ? `The time recorded for ${item.member} is removed, and the sign-up needs an answer again.`
          : 'The sign-up goes back to how it was imported and needs an answer again.',
      confirmLabel: 'Take it back',
      cancelLabel: 'Keep the answer',
    });
    if (!ok) return;
    setBusy(true);
    try {
      await signupReviewService.reopen(item.id);
      toast.success('Answer taken back');
      await load();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not take that answer back'));
      setBusy(false);
    }
  };

  const items = data?.items ?? [];
  const allPicked = items.length > 0 && items.every((item) => picked.has(item.id));
  const isOpenView = view === SignupReviewView.OPEN;

  return (
    <div className="space-y-4">
      {isOpenView && (
        <p className="text-theme-text-secondary text-sm">
          People who signed up for {kind === 'shift' ? 'a shift' : 'an event'} in your imported history, with no
          recorded time to show they were there. None of these count as attended until you say so.
        </p>
      )}

      <div role="group" aria-label="Which sign-ups" className="flex flex-wrap gap-2">
        {VIEWS.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            aria-pressed={view === value}
            className={view === value ? 'btn-primary' : 'btn-secondary'}
            onClick={() => filter(() => setView(value))}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="card grid items-end gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label htmlFor={`${id}-member`} className="form-label">
            Member
          </label>
          <select
            id={`${id}-member`}
            className="form-input"
            value={memberId}
            onChange={(e) => filter(() => setMemberId(e.target.value))}
          >
            <option value="">Everyone</option>
            {(data?.members ?? []).map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-from`} className="form-label">
            From
          </label>
          <input
            id={`${id}-from`}
            type="date"
            className="form-input"
            value={dateFrom}
            max={dateTo || undefined}
            onChange={(e) => filter(() => setDateFrom(e.target.value))}
          />
        </div>
        <div>
          <label htmlFor={`${id}-to`} className="form-label">
            To
          </label>
          <input
            id={`${id}-to`}
            type="date"
            className="form-input"
            value={dateTo}
            min={dateFrom || undefined}
            onChange={(e) => filter(() => setDateTo(e.target.value))}
          />
        </div>
        <label className="text-theme-text-primary touch:min-h-11 flex items-center gap-2 pb-2 text-sm">
          <input
            type="checkbox"
            className="form-checkbox"
            checked={includeOlder}
            onChange={(e) => filter(() => setIncludeOlder(e.target.checked))}
          />
          Include older than 18 months
        </label>
      </div>

      {error && (
        <div role="alert" className="alert-danger flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>{error}</span>
          <button type="button" className="btn-secondary" onClick={() => void load()}>
            Try again
          </button>
        </div>
      )}
      {!data && !error && <p className="text-theme-text-secondary text-sm">Reading sign-ups…</p>}

      {data && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-theme-text-secondary text-sm" aria-live="polite">
            {countOf(data.total, 'sign-up')}
            {data.older > 0 && `, and ${formatNumber(data.older)} more older than 18 months`}
          </p>
          {isOpenView && items.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-theme-text-primary touch:min-h-11 flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="form-checkbox"
                  checked={allPicked}
                  onChange={(e) => setPicked(new Set(e.target.checked ? items.map((item) => item.id) : []))}
                />
                Select this page
              </label>
              <button
                type="button"
                className="btn-secondary"
                disabled={busy || picked.size === 0}
                onClick={() => void settlePicked('absent')}
              >
                Did not attend
              </button>
              <button
                type="button"
                className="btn-secondary"
                disabled={busy || picked.size === 0}
                onClick={() => void settlePicked('dismiss')}
              >
                Dismiss
              </button>
            </div>
          )}
        </div>
      )}

      {data && items.length === 0 && (
        <div className="card p-4">
          <EmptyState
            compact
            headingLevel={3}
            icon={CalendarCheck}
            title={EMPTY[view][0]}
            description={
              data.older > 0
                ? 'Everything here is older than 18 months. Tick "Include older than 18 months" to see it.'
                : EMPTY[view][1]
            }
          />
        </div>
      )}

      {items.length > 0 && (
        <ul className="card divide-theme-surface-border divide-y px-4">
          {items.map((item) => (
            <li key={item.id} className="split-row gap-3 py-3">
              <div className="split-row-main flex items-start gap-3">
                {isOpenView && (
                  // The label is the tap target; the box alone is too small for a finger.
                  <label className="touch:min-h-11 touch:min-w-11 flex shrink-0 items-start justify-center pt-0.5">
                    <input
                      type="checkbox"
                      className="form-checkbox"
                      aria-label={`Select ${item.member}, ${item.activity}, ${formatDate(item.starts_at, tz)}`}
                      checked={picked.has(item.id)}
                      onChange={(e) => togglePicked(item.id, e.target.checked)}
                    />
                  </label>
                )}
                <div className="min-w-0">
                  <p className="text-theme-text-primary text-sm font-medium wrap-break-word">
                    {item.member}
                    {item.title ? ` · ${item.title}` : ''}
                  </p>
                  <p className="text-theme-text-secondary text-xs wrap-break-word">
                    {item.event_id ? (
                      <Link to={`/events/${item.event_id}`} className="text-theme-text-primary underline">
                        {item.activity}
                      </Link>
                    ) : (
                      item.activity
                    )}{' '}
                    · {signupWhen(item, tz)}
                  </p>
                  {!isOpenView && (
                    <p className="text-theme-text-secondary text-xs wrap-break-word">
                      {outcome(item)}
                      {item.resolved_by && item.resolved_at
                        ? `, by ${item.resolved_by} on ${formatDate(item.resolved_at, tz)}`
                        : ''}
                      {item.note ? `. ${item.note}` : ''}
                    </p>
                  )}
                </div>
              </div>
              {view !== SignupReviewView.MATCHED && (
                <div className="split-row-aside">
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={busy}
                    aria-label={`${isOpenView ? 'Settle' : 'Take back the answer for'} ${item.member}, ${item.activity}`}
                    onClick={() => (isOpenView ? setSettling(item) : void reopen(item))}
                  >
                    {isOpenView ? 'Settle' : 'Take back'}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {data && (data.total > PAGE_SIZE || page > 1) && (
        <Pagination currentPage={page} totalItems={data.total} pageSize={PAGE_SIZE} onPageChange={setPage} />
      )}

      {settling && (
        <SettleSignupDialog
          key={settling.id}
          item={settling}
          viewerId={viewerId}
          tz={tz}
          onClose={() => setSettling(null)}
          onSettled={() => {
            setSettling(null);
            toast.success('Sign-up settled');
            void load();
          }}
        />
      )}
    </div>
  );
};

export default SignupReviewList;
