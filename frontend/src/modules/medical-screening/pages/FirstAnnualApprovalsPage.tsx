/**
 * First annuals more than 13 months after the entry screening, for the Chief
 * (owner decision 2026-12-22).
 *
 * A yearly due date can put a new member's first annual up to 18 months after
 * the screening they had as an applicant. It is due at 13 months unless the
 * Chief allows the later date here. Names and dates only: the Chief's grant
 * opens no screening record.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import AdminPageHeader from '../../../components/admin/AdminPageHeader';
import { SkeletonCard } from '../../../components/ux/Skeleton';
import { useTimezone } from '../../../hooks/useTimezone';
import { formatCalendarDate, formatDateCustom } from '../../../utils/dateFormatting';
import { getErrorMessage, getLoadFailureMessage } from '../../../utils/errorHandling';
import { medicalScreeningService } from '../services/api';
import type { ScreeningLongGap } from '../types';

export const FirstAnnualApprovalsPage: React.FC = () => {
  const tz = useTimezone();
  const [gaps, setGaps] = useState<ScreeningLongGap[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setGaps(await medicalScreeningService.listLongGaps());
    } catch (err: unknown) {
      setError(getLoadFailureMessage(err, 'first annuals'));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const decide = async (gap: ScreeningLongGap) => {
    setSavingId(gap.record_id);
    try {
      setGaps(await medicalScreeningService.decideLongGap(gap.record_id, !gap.approved));
      toast.success(
        `${gap.member_name} is now due ${formatCalendarDate(gap.approved ? gap.standard_due_date : gap.extended_due_date)}`
      );
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not save your decision'));
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      <AdminPageHeader
        title="First Annual Approvals"
        description="New members whose first annual would fall more than 13 months after their entry screening. They are due at 13 months unless you allow the later date."
        className="mb-6"
      />

      {error ? (
        <div className="alert-danger flex flex-wrap items-center justify-between gap-3" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => void load()} className="btn-secondary text-sm">
            Try again
          </button>
        </div>
      ) : gaps === null ? (
        <div role="status" aria-label="Loading first annuals">
          <SkeletonCard />
        </div>
      ) : gaps.length === 0 ? (
        <div className="border-theme-surface-border rounded-lg border border-dashed py-12 text-center">
          <CheckCircle className="mx-auto mb-2 h-8 w-8 text-green-700 dark:text-green-400" aria-hidden="true" />
          <p className="text-theme-text-muted text-sm">Nobody needs a longer gap right now.</p>
        </div>
      ) : (
        <ul className="space-y-3">
          {gaps.map((gap) => (
            <li key={gap.record_id} className="card flex flex-wrap items-center justify-between gap-4 p-4">
              <div className="min-w-0">
                <h2 className="text-theme-text-primary text-sm font-medium">{gap.member_name}</h2>
                <p className="text-theme-text-muted text-xs">
                  {gap.requirement_name} · entry screening {formatCalendarDate(gap.entry_date)}
                </p>
                <p className="text-theme-text-secondary mt-1 text-sm">
                  {gap.approved
                    ? `Due ${formatCalendarDate(gap.extended_due_date)}, allowed${
                        gap.approved_by_name ? ` by ${gap.approved_by_name}` : ''
                      }${gap.approved_at ? ` on ${formatDateCustom(gap.approved_at, { month: 'short', day: 'numeric', year: 'numeric' }, tz)}` : ''}`
                    : `Due ${formatCalendarDate(gap.standard_due_date)}. The department's own date is ${formatCalendarDate(gap.extended_due_date)}.`}
                </p>
              </div>
              <button
                type="button"
                disabled={savingId !== null}
                onClick={() => void decide(gap)}
                aria-label={
                  gap.approved
                    ? `Go back to 13 months for ${gap.member_name}`
                    : `Allow ${formatCalendarDate(gap.extended_due_date)} for ${gap.member_name}`
                }
                className={`${gap.approved ? 'btn-secondary' : 'btn-primary'} text-sm`}
              >
                {gap.approved ? 'Go back to 13 months' : `Allow ${formatCalendarDate(gap.extended_due_date)}`}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
