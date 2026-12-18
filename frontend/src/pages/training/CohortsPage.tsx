/**
 * Course Cohorts
 *
 * Lists every run of a multi-class course — "Recruit School — Fall 2026" and
 * its siblings — and launches the wizard that generates a new one.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import toast from 'react-hot-toast';
import { CalendarRange, GraduationCap, Plus, Users } from 'lucide-react';
import { courseCohortService } from '../../services/api';
import { CohortWizard } from '../../components/training/CohortWizard';
import { SkeletonCardGrid } from '../../components/ux/Skeleton';
import { EmptyState } from '../../components/ux/EmptyState';
import { useTimezone } from '../../hooks/useTimezone';
import { formatDate } from '../../utils/dateFormatting';
import { COHORT_STATUS_COLORS, COHORT_STATUS_LABELS } from '../../constants/enums';
import { getErrorMessage } from '../../utils/errorHandling';
import type { CourseCohort } from '../../types/training';
import type { BreadcrumbItem } from '../../components/ux/Breadcrumbs';
import { AdminPageHeader } from '../../components/admin/AdminPageHeader';
import { TrainingPageHeader } from '../../components/training/TrainingPageHeader';

const WIZARD_TRAIL: BreadcrumbItem[] = [
  { label: 'Training', path: '/training' },
  { label: 'Training Administration', path: '/training/admin' },
];

interface CohortsPageProps {
  embedded?: boolean;
}

export const CohortsPage: React.FC<CohortsPageProps> = ({ embedded = false }) => {
  const navigate = useNavigate();
  const tz = useTimezone();
  const [cohorts, setCohorts] = useState<CourseCohort[]>([]);
  const [loading, setLoading] = useState(true);
  const [showWizard, setShowWizard] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setCohorts(await courseCohortService.getCohorts());
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to load cohorts'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (showWizard) {
    return (
      <div className={embedded ? '' : 'max-w-4xl px-4 pb-8'}>
        {/* The wizard replaces the whole page, so the trail belongs here too —
            otherwise the only way out of a focused flow is its own Cancel. */}
        {embedded ? (
          <h2 className="text-theme-text-primary mb-6 text-xl font-semibold">New cohort</h2>
        ) : (
          <AdminPageHeader title="New cohort" breadcrumbs={WIZARD_TRAIL} className="mb-6" />
        )}
        <CohortWizard
          onCancel={() => setShowWizard(false)}
          onComplete={(cohort) => {
            setShowWizard(false);
            void navigate(`/training/cohorts/${cohort.id}`);
          }}
        />
      </div>
    );
  }

  const newCohortButton = (
    <button type="button" onClick={() => setShowWizard(true)} className="btn-primary flex items-center gap-2">
      <Plus className="h-5 w-5" />
      <span>New cohort</span>
    </button>
  );

  return (
    <div className={embedded ? '' : 'min-h-screen'}>
      <div data-page-main className={embedded ? '' : 'max-w-7xl px-4 pb-8 sm:px-6 lg:px-8'}>
        {/* Embedded, this is a Training Administration tab under the hub's own
            header, where a strip and trail would sit within the very hub the
            trail points at. */}
        {embedded ? (
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
            <p className="text-theme-text-muted text-sm">Scheduled runs of your multi-class courses</p>
            {newCohortButton}
          </div>
        ) : (
          <TrainingPageHeader
            adminHeader
            icon={GraduationCap}
            title="Course Cohorts"
            subtitle="Scheduled runs of your multi-class courses"
            underHub="/training/admin"
            actions={newCohortButton}
          />
        )}

        {loading ? (
          <SkeletonCardGrid count={3} />
        ) : cohorts.length === 0 ? (
          <EmptyState
            icon={CalendarRange}
            title="No cohorts yet"
            description="A cohort is one run of a multi-class course. Build a course syllabus first, then generate a cohort to turn it into dated training events your members can sign in to."
            actions={[{ label: 'New cohort', onClick: () => setShowWizard(true) }]}
          />
        ) : (
          <div className="card-grid gap-4">
            {cohorts.map((cohort) => (
              <button
                key={cohort.id}
                type="button"
                onClick={() => {
                  void navigate(`/training/cohorts/${cohort.id}`);
                }}
                className="card-secondary hover:bg-theme-surface-hover p-5 text-left"
              >
                <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
                  <h2 className="text-theme-text-primary font-semibold">{cohort.name}</h2>
                  <span className={`badge shrink-0 ${COHORT_STATUS_COLORS[cohort.status] ?? ''}`}>
                    {COHORT_STATUS_LABELS[cohort.status] ?? cohort.status}
                  </span>
                </div>

                {cohort.course_name && <p className="text-theme-text-muted mb-3 text-sm">{cohort.course_name}</p>}

                <div className="text-theme-text-muted flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                  <span className="flex items-center gap-1">
                    <CalendarRange className="h-3 w-3" />
                    {formatDate(cohort.start_date, tz)}
                    {cohort.end_date ? ` – ${formatDate(cohort.end_date, tz)}` : ''}
                  </span>
                  <span>
                    {cohort.class_count} class
                    {cohort.class_count === 1 ? '' : 'es'}
                  </span>
                  <span className="flex items-center gap-1">
                    <Users className="h-3 w-3" />
                    {cohort.member_count}
                  </span>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default CohortsPage;
