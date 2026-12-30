/**
 * One member's or prospect's screening compliance, requirement by requirement.
 *
 * Renders the `ComplianceSummary` the server computed for the subject
 * (`GET /medical-screening/compliance/{user_id}` or `/compliance/prospect/{id}`)
 * rather than grading records here — the dashboard readiness line and this
 * panel must agree, so there is one definition of "compliant" and it lives in
 * `MedicalScreeningService.get_compliance_status`. Each opening is a PHI read
 * the server audit-logs.
 */

import React, { useEffect, useRef } from 'react';
import { CheckCircle, XCircle, AlertTriangle, Loader2 } from 'lucide-react';
import { useMedicalScreeningStore } from '../store/medicalScreeningStore';
import { SCREENING_STATUS_LABELS, SCREENING_TYPE_LABELS, ScreeningStatus, type ComplianceItem } from '../types';
import { isByFrequency } from '../utils/dueRule';
import { MissingBirthdayForm } from './MissingBirthdayForm';
import { SelfRecordedBadge } from './SelfRecordedBadge';
import { formatCalendarDate } from '../../../utils/dateFormatting';

/** Matches the window `get_compliance_status` counts as expiring soon. */
const EXPIRING_SOON_DAYS = 30;

export interface ComplianceSubject {
  type: 'user' | 'prospect';
  id: string;
  name: string;
}

interface SubjectCompliancePanelProps {
  subject: ComplianceSubject | null;
  onClose: () => void;
  /** Called after a missing birthday was added here. */
  onBirthdayAdded?: (() => void) | undefined;
}

const itemState = (item: ComplianceItem): { label: string; tone: 'met' | 'soon' | 'unmet' } => {
  if (!item.is_compliant) {
    // The visit came after the last one lapsed, or they were never cleared.
    if (item.awaiting_result_since) return { label: 'Waiting on the doctor, not cleared yet', tone: 'unmet' };
    // The latest result decides (W71b-1), so an unmet item may be a failure
    // rather than a lapse — different work for the officer reading it.
    if (item.status === ScreeningStatus.FAILED) return { label: 'Failed — not cleared', tone: 'unmet' };
    // A lapsed waiver carries no completed date, so the date alone read it as
    // "No qualifying record"; `status` is set exactly when a record decides.
    if (item.status === ScreeningStatus.WAIVED) return { label: 'Waiver expired', tone: 'unmet' };
    return { label: item.last_screening_date ? 'Expired' : 'No qualifying record', tone: 'unmet' };
  }
  // MS-16: past due but inside the requirement's grace period still counts.
  if (item.in_grace_period) {
    return {
      label: item.grace_period_ends
        ? `Past due — grace period until ${formatCalendarDate(item.grace_period_ends)}`
        : 'Past due — in grace period',
      tone: 'soon',
    };
  }
  if (item.awaiting_result_since) return { label: 'Compliant, waiting on the doctor', tone: 'soon' };
  if (item.missing_birthday) return { label: 'Met, birthday needed', tone: 'soon' };
  const days = item.days_until_expiration;
  if (days != null && days <= EXPIRING_SOON_DAYS) {
    return { label: days === 0 ? 'Expires today' : `Expires in ${days} day${days === 1 ? '' : 's'}`, tone: 'soon' };
  }
  return { label: 'Met', tone: 'met' };
};

export const SubjectCompliancePanel: React.FC<SubjectCompliancePanelProps> = ({
  subject,
  onClose,
  onBirthdayAdded,
}) => {
  const {
    compliance,
    complianceLoading,
    complianceError,
    fetchUserCompliance,
    fetchProspectCompliance,
    clearCompliance,
  } = useMedicalScreeningStore();

  useEffect(() => {
    if (!subject) {
      clearCompliance();
      return;
    }
    if (subject.type === 'user') void fetchUserCompliance(subject.id);
    else void fetchProspectCompliance(subject.id);
  }, [subject, fetchUserCompliance, fetchProspectCompliance, clearCompliance]);

  const sectionRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const subjectKey = subject ? `${subject.type}:${subject.id}` : null;

  // The panel renders below the whole roster, so without this a View tap
  // opened it a screen or more under the row and appeared to do nothing.
  // Focus follows so a screen reader lands on the name it asked for.
  useEffect(() => {
    if (!subjectKey) return;
    sectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    headingRef.current?.focus({ preventScroll: true });
  }, [subjectKey]);

  // Only the summary for the subject on screen; a stale one from an earlier
  // pick is never shown under a new name.
  const shown =
    subject && compliance && compliance.subject_id === subject.id && compliance.subject_type === subject.type
      ? compliance
      : null;

  if (!subject) return null;

  return (
    <section ref={sectionRef} aria-labelledby="subject-compliance-heading" className="scroll-mt-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3
          ref={headingRef}
          id="subject-compliance-heading"
          tabIndex={-1}
          className="text-theme-text-primary text-sm font-medium focus:outline-hidden"
        >
          {subject.name}
        </h3>
        <button type="button" className="btn-secondary btn-sm" onClick={onClose}>
          Close
        </button>
      </div>
      {subject && complianceLoading && !shown && (
        <p className="text-theme-text-muted flex items-center gap-2 text-sm" role="status">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading compliance…
        </p>
      )}
      {subject && !complianceLoading && !shown && complianceError && (
        <p className="text-sm text-red-700 dark:text-red-300" role="alert">
          {complianceError}
        </p>
      )}

      {shown && (
        <div className="card space-y-3 p-4" aria-live="polite">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-theme-text-muted text-xs">{shown.subject_type === 'prospect' ? 'Prospect' : 'Member'}</p>
            {shown.total_requirements === 0 ? (
              // The count is of the requirements that apply to this person; the
              // department may have active ones that apply to none of their positions.
              <p className="text-theme-text-muted text-sm">No active requirement applies to this person.</p>
            ) : (
              <p className="text-theme-text-secondary text-sm">
                {shown.compliant_count} of {shown.total_requirements} requirements met
                {shown.non_compliant_count > 0 ? ` · ${shown.non_compliant_count} not met` : ''}
                {shown.expiring_soon_count > 0 ? ` · ${shown.expiring_soon_count} expiring soon` : ''}
              </p>
            )}
          </div>
          {shown.items.some((item) => item.missing_birthday) && (
            <MissingBirthdayForm
              key={subjectKey}
              subject={subject}
              onAdded={() => {
                if (subject.type === 'user') void fetchUserCompliance(subject.id);
                else void fetchProspectCompliance(subject.id);
                onBirthdayAdded?.();
              }}
            />
          )}
          {shown.items.length > 0 && (
            <ul className="divide-theme-surface-border divide-y">
              {shown.items.map((item) => {
                const state = itemState(item);
                return (
                  <li key={item.requirement_id} className="flex flex-wrap items-start justify-between gap-2 py-2">
                    <div className="flex items-start gap-2">
                      {state.tone === 'met' ? (
                        <CheckCircle
                          className="mt-0.5 h-4 w-4 shrink-0 text-green-700 dark:text-green-600"
                          aria-hidden="true"
                        />
                      ) : state.tone === 'soon' ? (
                        <AlertTriangle
                          className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-600"
                          aria-hidden="true"
                        />
                      ) : (
                        <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
                      )}
                      <div>
                        <p className="text-theme-text-primary flex flex-wrap items-center gap-2 text-sm font-medium">
                          {item.requirement_name}
                          {item.self_recorded && <SelfRecordedBadge />}
                        </p>
                        <p className="text-theme-text-muted text-xs">
                          {SCREENING_TYPE_LABELS[item.screening_type] ?? item.screening_type}
                          {item.status && !item.awaiting_result_since
                            ? ` · ${SCREENING_STATUS_LABELS[item.status] ?? item.status}`
                            : ''}
                          {item.last_screening_date && item.last_screening_date !== item.awaiting_result_since
                            ? ` · last ${formatCalendarDate(item.last_screening_date)}`
                            : ''}
                          {item.expiration_date
                            ? ` · ${item.expiration_from_frequency ? 'due' : 'expires'} ${formatCalendarDate(item.expiration_date)}`
                            : ''}
                          {/* The record carries no expiration date; this one is the
                              requirement's frequency counted from its completed date. */}
                          {isByFrequency(item) ? ' (by frequency)' : ''}
                          {item.awaiting_result_since
                            ? ` · visit on ${formatCalendarDate(item.awaiting_result_since)}`
                            : ''}
                        </p>
                        {item.follow_up_record_id && (
                          <p className="text-theme-text-secondary text-xs">
                            Follow-up needed
                            {item.follow_up_due ? ` by ${formatCalendarDate(item.follow_up_due)}` : ''}. What is needed
                            is on their record.
                          </p>
                        )}
                        {item.awaiting_result_since && item.hard_limit_on && (
                          <p className="text-theme-text-secondary text-xs">
                            Counts until {formatCalendarDate(item.hard_limit_on)} at the latest, your hard limit.
                          </p>
                        )}
                        {item.due_without_chief_approval && (
                          <p className="text-theme-text-muted text-xs">
                            Due 13 months after the entry screening. The Chief can allow{' '}
                            {formatCalendarDate(item.due_without_chief_approval)} instead.
                          </p>
                        )}
                      </div>
                    </div>
                    <span
                      className={`text-sm font-medium ${
                        state.tone === 'met'
                          ? 'text-green-700 dark:text-green-300'
                          : state.tone === 'soon'
                            ? 'text-amber-700 dark:text-amber-300'
                            : 'text-red-700 dark:text-red-300'
                      }`}
                    >
                      {state.label}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
};
