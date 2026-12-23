import React from 'react';
import { Link } from 'react-router';
import { formatCalendarDate } from '../../utils/dateFormatting';
import { formatHours } from '../../utils/hoursFormatting';
import type { TrainingRecord, ComplianceSummary, RequirementDetail } from '../../types/training';
import { CertificationsList } from './CertificationsList';
import {
  isCertificationExpired,
  isCertificationExpiringSoon,
  isHeldCertificate,
} from '../../utils/certificationExpiry';
import { getTrainingStatusLabel } from '../../utils/trainingColors';

interface TrainingSectionProps {
  userId: string;
  trainings: TrainingRecord[];
  trainingsLoading: boolean;
  trainingsFailed?: boolean;
  complianceSummary: ComplianceSummary | null;
  /** The member's graded requirements, for the certifications list; empty hides it. */
  requirements?: RequirementDetail[];
  tz: string;
}

function getTrainingStatusColor(status: string): string {
  switch (status) {
    case 'completed':
      return 'bg-green-100 text-green-800 dark:bg-green-500/20 dark:text-green-400';
    case 'in_progress':
      return 'bg-blue-100 text-blue-800 dark:bg-blue-500/20 dark:text-blue-400';
    case 'scheduled':
      return 'bg-yellow-100 text-yellow-800 dark:bg-yellow-500/20 dark:text-yellow-400';
    case 'failed':
      return 'bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-400';
    case 'cancelled':
      return 'bg-theme-surface-secondary text-theme-text-muted';
    default:
      return 'bg-theme-surface-secondary text-theme-text-secondary';
  }
}

// Only for a certificate held, as the member's training history marks it.
function isExpiringSoon(record: TrainingRecord, tz: string): boolean {
  return isHeldCertificate(record) && isCertificationExpiringSoon(record.expiration_date, tz);
}

function isExpired(record: TrainingRecord, tz: string): boolean {
  return isHeldCertificate(record) && isCertificationExpired(record.expiration_date, tz);
}

const TrainingSection: React.FC<TrainingSectionProps> = ({
  userId,
  trainings,
  trainingsLoading,
  trainingsFailed = false,
  complianceSummary,
  requirements = [],
  tz,
}) => {
  // Shown muted: neither a pass nor a warning.
  const isUngraded =
    complianceSummary?.compliance_status === 'exempt' ||
    complianceSummary?.compliance_status === 'not_applicable' ||
    complianceSummary?.compliance_status === 'not_current_member';
  return (
    <div className="card p-6">
      {/* Compliance Summary Card */}
      {complianceSummary && (
        <div className="mb-6">
          <div
            className={`rounded-lg border p-4 ${
              isUngraded
                ? 'border-theme-surface-border bg-theme-surface-secondary'
                : complianceSummary.compliance_status === 'green'
                  ? 'border-green-500/30 bg-green-500/5'
                  : complianceSummary.compliance_status === 'yellow'
                    ? 'border-yellow-500/30 bg-yellow-500/5'
                    : 'border-red-500/30 bg-red-500/5'
            }`}
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-theme-text-primary text-sm font-semibold tracking-wider uppercase">
                Compliance Summary
              </h3>
              <span
                className={`rounded-full px-3 py-1 text-xs font-bold ${
                  isUngraded
                    ? 'bg-theme-surface-secondary text-theme-text-muted'
                    : complianceSummary.compliance_status === 'green'
                      ? 'bg-green-500/20 text-green-800 dark:text-green-400'
                      : complianceSummary.compliance_status === 'yellow'
                        ? 'bg-yellow-500/20 text-yellow-800 dark:text-yellow-400'
                        : 'bg-red-500/20 text-red-800 dark:text-red-400'
                }`}
              >
                {complianceSummary.compliance_label}
              </span>
            </div>
            <>
              {complianceSummary.compliance_status === 'not_current_member' && (
                <p className="text-theme-text-muted mb-3 text-sm">
                  This person is not a current member of the department. Their requirements are graded as of{' '}
                  {formatCalendarDate(complianceSummary.graded_as_of)}, their last day of service.
                </p>
              )}
              {complianceSummary.compliance_status !== 'not_current_member' && complianceSummary.is_exempt && (
                <p className="text-theme-text-muted mb-3 text-sm">
                  This member is exempt from compliance requirements, so this progress is not held against them or
                  counted in the department&apos;s figures.
                </p>
              )}
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                <div>
                  <p className="text-theme-text-muted text-xs">Requirements</p>
                  <p className="text-theme-text-primary text-lg font-semibold">
                    {complianceSummary.requirements_met}/{complianceSummary.requirements_total}
                  </p>
                </div>
                <div>
                  <p className="text-theme-text-muted text-xs">Hours (YTD)</p>
                  <p className="text-theme-text-primary text-lg font-semibold">
                    {formatHours(complianceSummary.hours_this_year)}
                  </p>
                </div>
                <div>
                  <p className="text-theme-text-muted text-xs">Active Certs</p>
                  <p className="text-theme-text-primary text-lg font-semibold">
                    {complianceSummary.active_certifications}
                  </p>
                </div>
                <div>
                  <p className="text-theme-text-muted text-xs">Expiring Soon</p>
                  <p
                    className={`text-lg font-semibold ${
                      complianceSummary.certs_expiring_soon > 0
                        ? 'text-yellow-700 dark:text-yellow-400'
                        : complianceSummary.certs_expired > 0
                          ? 'text-red-700 dark:text-red-400'
                          : 'text-theme-text-primary'
                    }`}
                  >
                    {complianceSummary.certs_expiring_soon}
                    {complianceSummary.certs_expired > 0 && (
                      <span className="ml-1 text-sm text-red-700 dark:text-red-400">
                        ({complianceSummary.certs_expired} expired)
                      </span>
                    )}
                  </p>
                </div>
              </div>
            </>
          </div>
        </div>
      )}

      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-theme-text-primary text-lg font-semibold">Training & Certifications</h2>
        <Link
          to={`/members/${userId}/training`}
          className="touch:min-h-11 inline-flex items-center text-sm font-medium text-blue-700 hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300"
        >
          View Full History
        </Link>
      </div>
      <CertificationsList requirements={requirements} />
      {trainingsLoading ? (
        <div className="flex h-24 items-center justify-center">
          <div className="text-theme-text-muted text-sm">Loading training records...</div>
        </div>
      ) : trainingsFailed ? (
        <p role="alert" className="text-theme-text-secondary py-8 text-center text-sm">
          Couldn&apos;t load the training records.
        </p>
      ) : trainings.length === 0 ? (
        <div className="py-8 text-center">
          <p className="text-theme-text-muted text-sm">No training records found.</p>
          <p className="text-theme-text-muted mt-1 text-xs">Completed training will appear here.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Show only the 5 most recent/important records */}
          {trainings.slice(0, 5).map((training) => (
            <div
              key={training.id}
              className="border-theme-surface-border hover:border-theme-surface-border rounded-lg border p-4 transition-colors"
            >
              <div className="flex items-start justify-between">
                <div className="flex-1">
                  <h3 className="text-theme-text-primary font-medium">{training.course_name}</h3>
                  {training.certification_number && (
                    <p className="text-theme-text-secondary mt-1 text-sm">Cert #: {training.certification_number}</p>
                  )}
                  <div className="text-theme-text-secondary mt-2 flex flex-wrap gap-4 text-sm">
                    {training.completion_date && <span>Completed: {formatCalendarDate(training.completion_date)}</span>}
                    {training.expiration_date && (
                      <span
                        className={
                          isExpired(training, tz)
                            ? 'text-red-700 dark:text-red-400'
                            : isExpiringSoon(training, tz)
                              ? 'text-yellow-700 dark:text-yellow-400'
                              : ''
                        }
                      >
                        Expires: {formatCalendarDate(training.expiration_date)}
                      </span>
                    )}
                    {training.hours_completed > 0 && <span>{formatHours(training.hours_completed)} hrs</span>}
                    {training.source_label && <span>Source: {training.source_label}</span>}
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <span
                    className={`rounded-full px-2.5 py-1 text-xs font-medium ${getTrainingStatusColor(
                      training.status
                    )}`}
                  >
                    {training.voided_at ? 'Voided' : getTrainingStatusLabel(training.status)}
                  </span>
                  {isExpired(training, tz) && (
                    <span className="rounded-full bg-red-100 px-2.5 py-1 text-xs font-medium text-red-800 dark:bg-red-500/20 dark:text-red-400">
                      Expired
                    </span>
                  )}
                  {!isExpired(training, tz) && isExpiringSoon(training, tz) && (
                    <span className="rounded-full bg-yellow-100 px-2.5 py-1 text-xs font-medium text-yellow-800 dark:bg-yellow-500/20 dark:text-yellow-400">
                      Expiring soon
                    </span>
                  )}
                </div>
              </div>
            </div>
          ))}
          {trainings.length > 5 && (
            <Link
              to={`/members/${userId}/training`}
              className="border-theme-surface-border hover:bg-theme-surface-hover block rounded-lg border py-3 text-center text-sm text-blue-700 transition-colors hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300"
            >
              View all {trainings.length} training records →
            </Link>
          )}
        </div>
      )}
    </div>
  );
};

export default TrainingSection;
