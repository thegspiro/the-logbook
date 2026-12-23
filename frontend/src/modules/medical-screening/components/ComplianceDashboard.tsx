/**
 * Compliance Dashboard
 *
 * The department's compliance roster (filterable — "Not compliant" is the
 * overdue view), one member's or prospect's detail opened from it, and the
 * org-wide list of screenings expiring soon.
 */

import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle, XCircle, Clock } from 'lucide-react';
import { useMedicalScreeningStore } from '../store/medicalScreeningStore';
import { SCREENING_STATUS_COLORS, SCREENING_STATUS_LABELS, SCREENING_TYPE_LABELS, ScreeningStatus } from '../types';
import { formatCalendarDate } from '../../../utils/dateFormatting';
import { isByFrequency } from '../utils/dueRule';
import { SelfRecordedBadge } from './SelfRecordedBadge';
import { SubjectCompliancePanel, type ComplianceSubject } from './SubjectCompliancePanel';
import { ComplianceRoster } from './ComplianceRoster';

export const ComplianceDashboard: React.FC = () => {
  const { expiringScreenings, expiringLoading, expiringError, fetchExpiringScreenings } = useMedicalScreeningStore();
  // Adding a birthday changes the due dates the lists around the panel show.
  const [birthdaysAdded, setBirthdaysAdded] = useState(0);
  const [subject, setSubject] = useState<ComplianceSubject | null>(null);

  useEffect(() => {
    void fetchExpiringScreenings(60);
  }, [fetchExpiringScreenings]);

  return (
    <div className="space-y-6">
      <ComplianceRoster onOpen={setSubject} reloadKey={birthdaysAdded} />
      <SubjectCompliancePanel
        subject={subject}
        onClose={() => setSubject(null)}
        onBirthdayAdded={() => {
          setBirthdaysAdded((n) => n + 1);
          void fetchExpiringScreenings(60);
        }}
      />

      {/* Expiring Soon */}
      <div>
        <h3 className="text-theme-text-primary mb-3 text-sm font-medium">Screenings Expiring Within 60 Days</h3>
        {/* While the 60-day list loads, the store still holds the page's 30-day
            answer (or nothing), which read as "No screenings expire" under this
            heading. */}
        {expiringLoading ? (
          <p className="text-theme-text-muted py-8 text-center text-sm" role="status">
            Loading screenings that expire soon…
          </p>
        ) : expiringError ? (
          <p className="py-8 text-center text-sm text-red-700 dark:text-red-300" role="alert">
            {expiringError}
          </p>
        ) : expiringScreenings.length === 0 ? (
          <div className="border-theme-surface-border rounded-lg border border-dashed py-8 text-center">
            <CheckCircle className="mx-auto mb-2 h-6 w-6 text-green-500" />
            <p className="text-theme-text-muted text-sm">No screenings expire in the next 60 days.</p>
          </div>
        ) : (
          <div className="space-y-2">
            {expiringScreenings.map((screening) => (
              <div key={screening.record_id} className="card flex items-center justify-between p-3">
                <div className="flex items-center gap-3">
                  {screening.days_until_expiration <= 7 ? (
                    <XCircle className="h-4 w-4 shrink-0 text-red-500" />
                  ) : screening.days_until_expiration <= 30 ? (
                    <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500" />
                  ) : (
                    <Clock className="h-4 w-4 shrink-0 text-blue-500" />
                  )}
                  <div>
                    <p className="text-theme-text-primary flex flex-wrap items-center gap-2 text-sm font-medium">
                      {screening.user_name ?? screening.prospect_name ?? 'Unknown'}
                      {screening.self_recorded && <SelfRecordedBadge />}
                      {/* A lapsing waiver is listed beside screenings (MS2-7); renewing
                          it is different work from booking a screening, so say which. */}
                      {screening.status === ScreeningStatus.WAIVED && (
                        <span className={`rounded-full px-2 py-0.5 text-xs ${SCREENING_STATUS_COLORS.waived}`}>
                          {SCREENING_STATUS_LABELS.waived}
                        </span>
                      )}
                    </p>
                    <p className="text-theme-text-muted text-xs">
                      {SCREENING_TYPE_LABELS[screening.screening_type] ?? screening.screening_type}
                      {screening.requirement_name ? ` — ${screening.requirement_name}` : ''}
                    </p>
                  </div>
                </div>
                <div className="text-right">
                  <p
                    className={`text-sm font-medium ${
                      screening.days_until_expiration <= 7
                        ? 'text-red-700 dark:text-red-400'
                        : screening.days_until_expiration <= 30
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-theme-text-secondary'
                    }`}
                  >
                    {/* MS-16: a screening past due but inside its grace period
                        still counts; say so rather than "-5 days". */}
                    {screening.in_grace_period
                      ? `Past due ${-screening.days_until_expiration} day${screening.days_until_expiration === -1 ? '' : 's'}`
                      : `${screening.days_until_expiration} day${screening.days_until_expiration === 1 ? '' : 's'}`}
                  </p>
                  <p className="text-theme-text-muted text-xs">
                    {screening.in_grace_period && screening.grace_period_ends
                      ? `Grace period until ${formatCalendarDate(screening.grace_period_ends)} · `
                      : ''}
                    {screening.expiration_from_frequency
                      ? `Due ${formatCalendarDate(screening.expiration_date)}${isByFrequency(screening) ? ' (by frequency)' : ''}`
                      : `Expires ${formatCalendarDate(screening.expiration_date)}`}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
