/**
 * One training requirement as a member's standing against it: the total (led
 * by the monthly average for an hours requirement), the progress bar, the month-by-month hours and why a target was reduced.
 *
 * Shared by the member's own My Training page and the training officer's view
 * of that member, so the two read the same server figures the same way
 * (CLAUDE.md pitfall 29). `audience` only changes who the sentences address.
 */

import React from 'react';
import { AlertTriangle, CheckCircle2, Clock } from 'lucide-react';
import { RequirementMonthlyHours } from './RequirementMonthlyHours';
import { RequirementCourseList } from './RequirementCourseList';
import { countingWindowLabel } from '../../utils/requirementMonths';
import { TRAINING_TYPE_LABELS } from '../../constants/enums';
import { requirementFrequencyLabel } from '../../utils/requirementFrequency';
import { countOf } from '../../utils/countOf';
import { formatCalendarDate, formatDate } from '../../utils/dateFormatting';
import { getProgressBarColor } from '../../utils/trainingColors';
import { excusedMonthsPhrase } from '../../utils/requirementMonths';
import { requirementUnitSuffix } from '../../utils/requirementUnits';
import { monthlyPaceOf, paceLabel, paceSpoken } from '../../utils/requirementPace';
import { certificationStatusOf } from '../../utils/certificationState';
import { formatHoursTowardTarget } from '../../utils/hoursFormatting';
import type { RequirementDetail } from '../../types/training';

interface RequirementDetailCardProps {
  requirement: RequirementDetail;
  timezone: string;
  /** `self` addresses the member ("you"); `officer` describes them. */
  audience?: 'self' | 'officer';
  /**
   * One of the member's profile's optional requirements: listed, never
   * graded, so it is never shown as overdue or due soon.
   */
  optional?: boolean;
}

export const RequirementDetailCard: React.FC<RequirementDetailCardProps> = ({
  requirement: req,
  timezone,
  audience = 'self',
  optional = false,
}) => {
  // No session held yet: nothing to have attended, so neither met nor owed,
  // and not "0/0 - Complete" (workflow review W80-9).
  const notYetHeld = req.not_applicable === true;
  // Excused from every session or month of the period: counted as met, but
  // never shown as met (owner decision 2026-12-01).
  const excused = req.excused === true;
  const shownAsMet = req.is_met && !excused;
  const isOverdue = !optional && !notYetHeld && req.days_until_due != null && req.days_until_due < 0 && !req.is_met;
  const isDueSoon =
    !optional &&
    !notYetHeld &&
    req.days_until_due != null &&
    req.days_until_due <= 30 &&
    req.days_until_due >= 0 &&
    !req.is_met;
  const self = audience === 'self';
  const unitFor = (count: number) => requirementUnitSuffix(req.requirement_type, count);
  // An hours total is graded on its quarter-hour rounding (owner decision
  // 2026-12-12), so it is printed on it: the raw figure read "7.9/8" both
  // for a member graded met and for one graded short at 7.85. An off-quarter
  // prorated target is handled by `formatHoursTowardTarget`. A requirement
  // sent without a type is an hours one, as `requirementUnitSuffix` reads it.
  const completedShown =
    !req.requirement_type || req.requirement_type === 'hours'
      ? formatHoursTowardTarget(req.completed_hours, req.required_hours)
      : req.completed_hours;
  const breakdown = req.monthly_hours?.length ? req.monthly_hours : (req.monthly_counts ?? []);
  // A shift or call target is rounded down to whole units, so enough months
  // of leave can bring it to zero. That is met, and reads as such, not 0/0.
  const nothingOwed =
    !notYetHeld && req.required_hours === 0 && (req.original_required_hours ?? 0) > 0 && (req.waived_months ?? 0) > 0;
  // A training waiver can bring a target to zero as well as leave can, so the
  // reason follows the same split as the note's excusedMonthsPhrase. A server
  // that does not split the count only ever meant leave.
  const leaveMonths = req.leave_months ?? 0;
  const waiverMonths = req.waiver_months ?? 0;
  const nothingOwedReason =
    waiverMonths > 0 && leaveMonths > 0 ? 'on leave and waived' : waiverMonths > 0 ? 'waived' : 'on leave';
  // An hours requirement leads with the member's monthly average, and the
  // total moves to a line underneath. The total is still what decides
  // whether the requirement is met, so it stays on the card.
  const pace = monthlyPaceOf(req.monthly_average, req.monthly_needed);
  // A certification is held or not, so it reads as a state with its date,
  // not as 1/1 or 0/1. Null keeps the count, as for any other requirement.
  const certState = certificationStatusOf(req)?.state ?? null;

  return (
    <div
      className={`card p-4 ${isOverdue ? 'border-red-500/40' : isDueSoon ? 'border-yellow-500/30' : shownAsMet ? 'border-green-500/20' : 'border-theme-surface-border'}`}
    >
      <div className="mb-2 flex items-start justify-between">
        <div className="flex items-center space-x-2">
          {shownAsMet ? (
            <CheckCircle2 className="h-5 w-5 shrink-0 text-green-700 dark:text-green-400" />
          ) : isOverdue ? (
            <AlertTriangle className="h-5 w-5 shrink-0 text-red-700 dark:text-red-400" />
          ) : notYetHeld || optional || excused ? (
            <Clock className="text-theme-text-muted h-5 w-5 shrink-0" />
          ) : (
            <Clock className="h-5 w-5 shrink-0 text-yellow-700 dark:text-yellow-400" />
          )}
          <div>
            <p className="text-theme-text-primary text-sm font-medium">
              {req.name}
              {optional && (
                <span className="bg-theme-surface-hover text-theme-text-secondary ml-2 rounded px-1.5 py-0.5 text-xs font-normal">
                  Optional
                </span>
              )}
            </p>
            {req.credited_seat_label && (
              <p className="text-theme-text-secondary mt-0.5 text-xs">Only time as {req.credited_seat_label} counts</p>
            )}
            {req.description && <p className="text-theme-text-muted mt-0.5 text-xs">{req.description}</p>}
          </div>
        </div>
        <div className="ml-4 shrink-0 text-right">
          <span
            className={`text-sm font-bold ${
              shownAsMet
                ? 'text-green-700 dark:text-green-400'
                : isOverdue || (certState && !optional)
                  ? 'text-red-700 dark:text-red-400'
                  : 'text-theme-text-primary'
            }`}
          >
            {notYetHeld ? (
              <span className="text-theme-text-muted font-normal">No sessions held yet</span>
            ) : excused ? (
              <span className="text-theme-text-primary font-normal">Excused for the whole period</span>
            ) : nothingOwed ? (
              <>Nothing owed ({nothingOwedReason})</>
            ) : certState === 'on_file' ? (
              <>On file</>
            ) : certState === 'expired' ? (
              <>Expired</>
            ) : certState === 'missing' ? (
              <>Not recorded</>
            ) : pace ? (
              <>
                <span className="sr-only">{paceSpoken(pace)}</span>
                <span aria-hidden="true">{paceLabel(pace)}</span>
              </>
            ) : (
              <>
                {completedShown}/{req.required_hours}
                {unitFor(req.required_hours)}
              </>
            )}
          </span>
          {certState === 'on_file' && req.expiry_date && (
            <p className="text-theme-text-muted mt-0.5 text-xs">(Expires {formatCalendarDate(req.expiry_date)})</p>
          )}
          {certState === 'expired' && (
            <p className="text-theme-text-muted mt-0.5 text-xs">({formatCalendarDate(req.expiry_date)})</p>
          )}
          {pace && !notYetHeld && !nothingOwed && (
            <p className="text-theme-text-muted mt-0.5 text-xs">
              {completedShown}/{req.required_hours}
              {unitFor(req.required_hours)} total
            </p>
          )}
        </div>
      </div>

      {/* Progress bar */}
      {!notYetHeld && !excused && (
        <div className="bg-theme-surface-hover mb-2 h-2 w-full rounded-full">
          <div
            className={`h-2 rounded-full transition-all ${getProgressBarColor(req.progress_percentage, req.is_met, isOverdue)}`}
            style={{ width: `${Math.min(req.progress_percentage, 100)}%` }}
          />
        </div>
      )}

      <RequirementMonthlyHours requirement={req} />
      <RequirementCourseList requirement={req} timezone={timezone} />

      {/* Expired certification / blocks activity warning */}
      {req.blocks_activity && (
        <div className="mb-2 rounded-sm border border-red-500/30 bg-red-500/10 px-2 py-1.5">
          <p className="text-xs font-medium text-red-700 dark:text-red-400">
            {certState === 'missing'
              ? self
                ? 'No certification on file — record one ASAP. This may prevent you from signing up for shifts.'
                : 'No certification on file. This may prevent the member from signing up for shifts.'
              : self
                ? 'Certification expired — renew ASAP. This may prevent you from signing up for shifts.'
                : 'Certification expired. This may prevent the member from signing up for shifts.'}
          </p>
        </div>
      )}

      {/* Existing member inside the requirement's catch-up period */}
      {req.catch_up_deadline && !req.is_met && (
        <div className="mb-2 rounded-sm border border-blue-500/20 bg-blue-500/10 px-2 py-1">
          <p className="text-xs text-blue-700 dark:text-blue-300">
            {self ? 'You joined' : 'This member joined'} before this requirement took effect.{' '}
            {self ? 'You have' : 'They have'} until {formatCalendarDate(req.catch_up_deadline)} to complete it, and it
            won&rsquo;t count against {self ? 'your' : 'their'} compliance before then.
          </p>
        </div>
      )}

      {/* Waiver adjustment notice */}
      {req.waived_months != null && req.waived_months > 0 && (
        <div className="mb-2 rounded-sm border border-blue-500/20 bg-blue-500/10 px-2 py-1">
          <p className="text-xs text-blue-700 dark:text-blue-300">
            Adjusted for {excusedMonthsPhrase(req)}
            {req.original_required_hours != null && req.original_required_hours !== req.required_hours && (
              <>
                {' '}
                (originally {req.original_required_hours}
                {unitFor(req.original_required_hours)},{' '}
                {nothingOwed ? (
                  <>so nothing is owed for this period</>
                ) : (
                  <>
                    adjusted to {req.required_hours}
                    {unitFor(req.required_hours)} for {req.active_months} active month
                    {req.active_months !== 1 ? 's' : ''}
                  </>
                )}
                )
              </>
            )}
          </p>
        </div>
      )}

      <div className="text-theme-text-muted flex items-center justify-between text-xs">
        <span>
          {requirementFrequencyLabel(req.frequency)}
          {req.training_type
            ? ` (${TRAINING_TYPE_LABELS[req.training_type] ?? req.training_type.replace(/_/g, ' ')})`
            : ''}
        </span>
        <div className="flex items-center space-x-2">
          {notYetHeld ? (
            <span>Not graded until a session is held</span>
          ) : excused ? (
            <span>Excused</span>
          ) : req.is_met ? (
            <span className="text-green-700 dark:text-green-400">Complete</span>
          ) : optional ? (
            <span>Not required for compliance</span>
          ) : req.catch_up_deadline ? (
            <span>Due by {formatCalendarDate(req.catch_up_deadline)}</span>
          ) : certState === 'missing' ? (
            <span className="font-medium text-red-700 dark:text-red-400">Not recorded</span>
          ) : req.cert_expired ? (
            <span className="font-medium text-red-700 dark:text-red-400">Expired — Renew ASAP</span>
          ) : isOverdue ? (
            <span className="font-medium text-red-700 dark:text-red-400">
              Overdue by {countOf(Math.abs(req.days_until_due ?? 0), 'day')}
            </span>
          ) : req.days_until_due != null ? (
            <span className={isDueSoon ? 'text-yellow-700 dark:text-yellow-400' : ''}>
              Due: {formatDate(req.due_date, timezone)} (
              {req.days_until_due === 0 ? 'today' : countOf(req.days_until_due, 'day')})
            </span>
          ) : breakdown.length > 0 ? (
            <span>Counting {countingWindowLabel(breakdown)}</span>
          ) : null}
        </div>
      </div>
    </div>
  );
};
