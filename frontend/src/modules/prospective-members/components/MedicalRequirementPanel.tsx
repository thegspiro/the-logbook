/**
 * Which screenings of the applicant's Medical Screening stage are passed.
 *
 * Reported by the server, which grades the stage the same way when it is
 * completed (CLAUDE.md #29). It says passed or not and no more: the reason is
 * the medical coordinator's. Renders nothing when the applicant is not on such
 * a stage, or the figures cannot be read.
 */

import React, { useEffect, useState } from 'react';
import { CheckCircle, Clock } from 'lucide-react';
import { applicantService } from '../services/api';
import { SCREENING_TYPE_LABELS } from '../../medical-screening/types';
import type { MedicalRequirementProgress } from '../types';

const screeningLabel = (type: string): string =>
  (SCREENING_TYPE_LABELS as Record<string, string>)[type] ?? type.replace(/_/g, ' ');

export const MedicalRequirementPanel: React.FC<{ applicantId: string }> = ({ applicantId }) => {
  const [progress, setProgress] = useState<MedicalRequirementProgress | null>(null);

  useEffect(() => {
    let cancelled = false;
    applicantService
      .getMedicalRequirement(applicantId)
      .then((result) => {
        if (!cancelled) setProgress(result);
      })
      .catch(() => {
        if (!cancelled) setProgress(null);
      });
    return () => {
      cancelled = true;
    };
  }, [applicantId]);

  if (!progress) return null;

  return (
    <section className="border-theme-surface-border border-b p-4" aria-label="Medical screenings">
      <h3 className="text-theme-text-muted mb-3 text-xs font-medium tracking-wider uppercase">Medical Screenings</h3>
      {progress.screenings.length === 0 ? (
        <p className="text-theme-text-muted text-xs">This stage names no screenings.</p>
      ) : (
        <ul className="space-y-2 text-xs">
          {progress.screenings.map((screening) => (
            <li key={screening.screening_type} className="flex items-center justify-between gap-2">
              <span className="text-theme-text-secondary">{screeningLabel(screening.screening_type)}</span>
              {screening.passed ? (
                <span className="flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                  <CheckCircle className="h-3 w-3" aria-hidden="true" />
                  Passed
                </span>
              ) : (
                <span className="text-theme-text-muted flex items-center gap-1">
                  <Clock className="h-3 w-3" aria-hidden="true" />
                  Not passed yet
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {!progress.enforced && progress.screenings.length > 0 && (
        <p className="text-theme-text-muted mt-3 text-xs">This stage can be completed without them.</p>
      )}
    </section>
  );
};
