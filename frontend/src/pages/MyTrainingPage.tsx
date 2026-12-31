/**
 * My Training Page
 *
 * Member-facing page showing their own training data. Content is controlled
 * by the organization's TrainingModuleConfig visibility settings.
 * Officers/admins always see everything.
 */

import React, { useCallback, useState, useEffect } from 'react';
import { Link } from 'react-router';
import {
  GraduationCap,
  Clock,
  Award,
  TrendingUp,
  ClipboardList,
  FileText,
  Star,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  CheckCircle2,
  Send,
  BarChart3,
  History,
  ClipboardCheck,
  CalendarClock,
  CalendarRange,
  CalendarX,
} from 'lucide-react';
import {
  courseCohortService,
  shiftEvaluationService,
  skillsTestingService,
  trainingModuleConfigService,
} from '../services/api';
import { MyShiftEvaluationsList } from '../components/training/MyShiftEvaluationsList';
import { MyAttendanceWaiverRequests } from '../components/training/MyAttendanceWaiverRequests';
import { TrainingPageHeader } from '../components/training/TrainingPageHeader';
import { MyTrainingHistory } from '../components/training/MyTrainingHistory';
import { FileRemovalNotice } from '../components/training/FileRemovalNotice';
import { RequirementDetailCard } from '../components/training/RequirementDetailCard';
import { OptionalRequirementsGroup } from '../components/training/OptionalRequirementsGroup';
import { LeaveOfAbsenceSummary } from '../components/training/LeaveOfAbsenceSummary';
import { LoadFailedNotice } from '../components/training/LoadFailedNotice';
import { countOf } from '../utils/countOf';
import { UpcomingDueList } from '../components/training/UpcomingDueList';
import { formatDate, getTodayLocalDate } from '../utils/dateFormatting';
import { formatHours } from '../utils/hoursFormatting';
import { COHORT_STATUS_COLORS } from '../constants/cohort';
import { COHORT_STATUS_LABELS, TRAINING_TYPE_LABELS } from '../constants/enums';
import { useTimezone } from '../hooks/useTimezone';
import type { CourseCohort, MyTrainingSummary, ShiftEvaluationDetail, RequirementDetail } from '../types/training';
import { getErrorMessage } from '../utils/errorHandling';
import { SkeletonPage } from '../components/ux/Skeleton';
import { MySkillTestsList } from '../components/training/MySkillTestsList';
import { useAuthStore } from '../stores/authStore';
import { offersSkillsTesting, usePracticalSkillsMethod } from '../stores/practicalSkillsStore';
import { buildUpcomingItems, UPCOMING_WINDOW_DAYS } from '../utils/trainingUpcoming';
import { formatEvaluationAverage } from '../utils/shiftEvaluations';
import { getPercentageBarColor, getTrainingStatusColor, getTrainingStatusLabel } from '../utils/trainingColors';

// ==================== Helpers ====================

// ==================== Stat Card ====================

const StatCard: React.FC<{
  icon: React.ElementType;
  label: string;
  value: string | number;
  color?: string;
  hint?: string;
}> = ({ icon: Icon, label, value, color = 'text-theme-text-primary', hint }) => (
  <div className="card-secondary p-4">
    <div className="mb-1 flex items-center space-x-2">
      <Icon className="text-theme-text-muted h-4 w-4" />
      <span className="text-theme-text-muted text-xs">{label}</span>
    </div>
    <p className={`text-xl font-bold ${color}`}>{value}</p>
    {hint && <p className="text-theme-text-muted mt-1 text-xs">{hint}</p>}
  </div>
);

// ==================== Section Wrapper ====================

const Section: React.FC<{
  title: string;
  icon: React.ElementType;
  children: React.ReactNode;
  defaultOpen?: boolean;
}> = ({ title, icon: Icon, children, defaultOpen = true }) => {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="card-secondary overflow-hidden">
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="hover:bg-theme-surface-hover flex w-full items-center justify-between px-5 py-4 text-left transition-colors"
      >
        <div className="flex items-center space-x-3">
          <Icon className="text-theme-text-muted h-5 w-5" aria-hidden="true" />
          <h2 className="text-theme-text-primary text-lg font-semibold">{title}</h2>
        </div>
        {open ? (
          <ChevronUp className="text-theme-text-muted h-5 w-5" aria-hidden="true" />
        ) : (
          <ChevronDown className="text-theme-text-muted h-5 w-5" aria-hidden="true" />
        )}
      </button>
      {open && <div className="px-5 pb-5">{children}</div>}
    </div>
  );
};

// ==================== Main Component ====================

const RECENT_RECORDS_SHOWN = 5;

const MyTrainingPage: React.FC = () => {
  const tz = useTimezone();
  const { user } = useAuthStore();
  const practicalSkillsMethod = usePracticalSkillsMethod();
  const showsSkillsTesting = offersSkillsTesting(practicalSkillsMethod);
  // Whether the member has any skills-test results on file. Under shift-report
  // sign-offs it decides whether the read-only results section is drawn at all
  // (switching deleted nothing, and this page is where a member reads their
  // own results); under either method it keeps the empty-record card from
  // telling a member with results that nothing is on file.
  const [hasSkillTests, setHasSkillTests] = useState(false);
  // The cohorts this member is on the roster for — their recruit school or
  // other multi-class course. Empty hides the section.
  const [myCohorts, setMyCohorts] = useState<CourseCohort[]>([]);
  const [data, setData] = useState<MyTrainingSummary | null>(null);
  const [shiftEvaluations, setShiftEvaluations] = useState<ShiftEvaluationDetail[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'overview' | 'history'>('overview');
  const [evaluationsFailed, setEvaluationsFailed] = useState(false);
  const loadShiftEvaluations = useCallback(async () => {
    try {
      setShiftEvaluations(await shiftEvaluationService.listMine());
      setEvaluationsFailed(false);
    } catch {
      setEvaluationsFailed(true);
    }
  }, []);

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const trainingData = await trainingModuleConfigService.getMyTraining();
      setData(trainingData);

      // Caught on its own, like the settings below: an evaluation list that
      // fails to load must not replace the overview with a full-page error.
      await loadShiftEvaluations();
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to load training data'));
    } finally {
      setLoading(false);
    }
  }, [loadShiftEvaluations]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const userId = user?.id;
  useEffect(() => {
    if (!userId) return undefined;
    let cancelled = false;
    // candidate_id is required: for a training.manage holder the endpoint
    // otherwise answers for the whole department.
    skillsTestingService
      .getTests({ candidate_id: userId, include_practice: true, limit: 1 })
      .then((page) => {
        if (!cancelled) setHasSkillTests(page.total > 0);
      })
      .catch(() => {
        // Supplementary: a failed lookup leaves the section out rather than
        // putting an error on the member's training overview.
        if (!cancelled) setHasSkillTests(false);
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  useEffect(() => {
    let cancelled = false;
    courseCohortService
      .getMyCohorts()
      .then((cohorts) => {
        if (!cancelled) setMyCohorts(cohorts);
      })
      .catch(() => {
        // Supplementary, like the skills-test lookup above: a failed lookup
        // leaves the section out rather than replacing the overview.
        if (!cancelled) setMyCohorts([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const v = data?.visibility;
  const canSeeHistory = Boolean(v?.show_training_history);
  // Falls back rather than trusting the stored tab: if the department hides the
  // history while it is open, `activeTab` still names it and every branch below
  // would decline to render, leaving a blank page.
  const tab = activeTab === 'history' && !canSeeHistory ? 'overview' : activeTab;
  const recentRecords = (data?.training_records ?? []).slice(0, RECENT_RECORDS_SHOWN);
  const today = getTodayLocalDate(tz);
  const upcoming = data ? buildUpcomingItems(data, today, showsSkillsTesting) : [];

  if (loading) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <SkeletonPage rows={5} showStats />
      </div>
    );
  }

  if (error) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-4">
          <p role="alert" className="text-red-700 dark:text-red-400">
            {error}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <TrainingPageHeader
        icon={GraduationCap}
        title="My Training"
        subtitle="Every class, certification and training hour the department has on record for you, and how you are doing against the training you are required to complete."
        actions={
          <Link
            to="/training/submit"
            className="btn-primary flex items-center space-x-2 text-sm font-medium whitespace-nowrap"
          >
            <Send className="h-4 w-4 shrink-0" />
            <span>Submit Training</span>
          </Link>
        }
      />

      {/* Tabs only where the department lets members see their history: a lone
          "My Training" tab is not drawn. What members see here is set in
          Training Administration, not on this page. */}
      {canSeeHistory && (
        <div className="hscroll mb-6 flex gap-2">
          {(
            [
              { id: 'overview', label: 'My Training', icon: null },
              { id: 'history', label: 'History', icon: History },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={tab === t.id}
              onClick={() => setActiveTab(t.id)}
              className={`touch:min-h-[44px] flex items-center space-x-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
                tab === t.id
                  ? 'bg-red-800 text-white'
                  : 'bg-theme-surface text-theme-text-secondary hover:bg-theme-surface-hover'
              }`}
            >
              {t.icon && <t.icon className="h-4 w-4" aria-hidden="true" />}
              <span>{t.label}</span>
            </button>
          ))}
        </div>
      )}

      {/* History Tab */}
      {tab === 'history' && data && v && <MyTrainingHistory visibility={v} hoursSummary={data.hours_summary} />}

      {/* Overview Tab */}
      {tab === 'overview' && data && (
        <div className="space-y-6">
          {/* Core stats. The course count and the compliance percentage are
              always shown; the hours figure is the one `show_training_hours`
              names, and the backend withholds it too rather than sending a
              number the page merely declines to draw. */}
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
            <StatCard
              icon={GraduationCap}
              label={`Completed Courses · ${data.hours_summary?.year ?? 'this year'}`}
              value={data.hours_summary?.year_to_date_courses ?? data.hours_summary?.completed_courses ?? 0}
              color="text-green-700 dark:text-green-400"
            />
            {v?.show_training_hours && (
              <StatCard
                icon={Clock}
                label={`Completed Hours · ${data.hours_summary?.year ?? 'this year'}`}
                value={formatHours(data.hours_summary?.year_to_date_hours ?? data.hours_summary?.total_hours)}
                color="text-blue-700 dark:text-blue-400"
              />
            )}
            {/* avg_compliance is null exactly when no requirement applies to
                this member; "N/A" read as a fault rather than as "nothing is
                asked of you yet". */}
            <StatCard
              icon={BarChart3}
              label="Required Training"
              value={
                data.requirements_summary?.avg_compliance != null
                  ? `${data.requirements_summary.avg_compliance}%`
                  : 'None assigned'
              }
              color="text-yellow-700 dark:text-yellow-400"
              hint={
                data.requirements_summary?.avg_compliance != null
                  ? `${data.requirements_summary.met_requirements} of ${data.requirements_summary.total_requirements} requirements met`
                  : 'Your department has not assigned you any required training yet.'
              }
            />
          </div>

          {/* My classes: the cohorts this member is on. Each opens the
              member's half of the cohort page — the class timeline, without
              the roster. Not behind a show_* flag: it is the member's own
              schedule, already on their calendar as events. */}
          {myCohorts.length > 0 && (
            <Section title="My classes" icon={CalendarRange}>
              <ul className="space-y-2">
                {myCohorts.map((cohort) => (
                  <li key={cohort.id}>
                    <Link
                      to={`/training/cohorts/${cohort.id}`}
                      className="card hover:bg-theme-surface-hover block p-4 transition-colors"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-theme-text-primary font-medium">{cohort.name}</span>
                        <span className={`badge ${COHORT_STATUS_COLORS[cohort.status] ?? ''}`}>
                          {COHORT_STATUS_LABELS[cohort.status] ?? cohort.status}
                        </span>
                      </div>
                      <p className="text-theme-text-muted mt-1 text-xs">
                        {cohort.course_name ? `${cohort.course_name} · ` : ''}
                        {formatDate(cohort.start_date, tz)}
                        {cohort.end_date ? ` – ${formatDate(cohort.end_date, tz)}` : ''}
                        {` · ${cohort.class_count} class${cohort.class_count === 1 ? '' : 'es'}`}
                      </p>
                    </Link>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {/* Upcoming expirations and due dates: what to act on in the next
              six months, drawn from the same requirement and certification
              data the sections below show, so they cannot disagree. */}
          {(v?.show_requirement_details || v?.show_certification_status) && (
            <Section title="Upcoming Expirations & Due Dates" icon={CalendarClock}>
              <p className="text-theme-text-muted mb-3 text-xs">
                Next {Math.round(UPCOMING_WINDOW_DAYS / 30.5)} months, soonest first.
              </p>
              <UpcomingDueList items={upcoming} />
            </Section>
          )}

          {/* Outstanding Requirements. Gated on `show_requirement_details`,
              which previously only reached the copy nested under Pipeline
              Progress while this list ignored it. */}
          {v?.show_requirement_details &&
            ((data.requirements_detail?.length ?? 0) > 0 || (data.optional_requirements_detail?.length ?? 0) > 0) && (
              <Section title="Training Requirements" icon={ClipboardList}>
                <LeaveOfAbsenceSummary leaves={data.leaves_of_absence ?? []} rule={data.leave_month_rule} />
                <div className="space-y-3">
                  {/* Outstanding (not met) first, then met */}
                  {[...(data.requirements_detail ?? [])]
                    .sort((a: RequirementDetail, b: RequirementDetail) => {
                      // Outstanding first, then by days until due (soonest first)
                      if (a.is_met !== b.is_met) return a.is_met ? 1 : -1;
                      if (a.days_until_due != null && b.days_until_due != null)
                        return a.days_until_due - b.days_until_due;
                      return 0;
                    })
                    .map((req: RequirementDetail) => (
                      <RequirementDetailCard key={req.id} requirement={req} timezone={tz} />
                    ))}
                </div>
                <OptionalRequirementsGroup requirements={data.optional_requirements_detail ?? []} timezone={tz} />
              </Section>
            )}

          {/* Recent training: the newest few records. The full history, which
              the summary caps at the newest 100, lives on the History tab. */}
          {v?.show_training_history && recentRecords.length > 0 && (
            <Section title="Recent Training" icon={FileText}>
              <div
                className="rwd-table-container overflow-x-auto"
                tabIndex={0}
                role="region"
                aria-label="Training records"
              >
                <table className="rwd-table rwd-table-narrow w-full text-left text-sm">
                  <thead className="text-theme-text-muted bg-theme-surface-secondary text-xs uppercase">
                    <tr>
                      <th scope="col" className="px-2.5 py-2">
                        Course
                      </th>
                      <th scope="col" className="px-2.5 py-2">
                        Type
                      </th>
                      <th scope="col" className="px-2.5 py-2">
                        Date
                      </th>
                      {v.show_training_hours && (
                        <th scope="col" className="px-2.5 py-2">
                          Hours
                        </th>
                      )}
                      <th scope="col" className="px-2.5 py-2">
                        Status
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-theme-surface-border divide-y">
                    {recentRecords.map((r) => (
                      <tr key={r.id} className="text-theme-text-secondary">
                        <td className="rwd-table-lead px-2.5 py-2" data-label="Course">
                          {r.course_name}
                        </td>
                        <td className="px-2.5 py-2" data-label="Type">
                          {TRAINING_TYPE_LABELS[r.training_type] ?? r.training_type.replace(/_/g, ' ')}
                        </td>
                        <td className="px-2.5 py-2 whitespace-nowrap" data-label="Date">
                          {formatDate(r.completion_date, tz)}
                        </td>
                        {v.show_training_hours && (
                          <td className="px-2.5 py-2 whitespace-nowrap" data-label="Hours">
                            {formatHours(r.hours_completed)}
                          </td>
                        )}
                        <td className="px-2.5 py-2" data-label="Status">
                          {r.voided_at ? (
                            <span className="w-fit rounded-sm bg-amber-500/10 px-2 py-1 text-xs text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                              Voided
                            </span>
                          ) : (
                            <div className="flex flex-col gap-1">
                              <span
                                className={`w-fit rounded-sm px-2 py-1 text-xs ${getTrainingStatusColor(r.status)}`}
                              >
                                {getTrainingStatusLabel(r.status)}
                              </span>
                              {/* Why the event's credit was withdrawn (W80-15). */}
                              {r.void_reason && (
                                <span className="text-theme-text-secondary text-xs">{r.void_reason}</span>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('history')}
                className="mobile-touch-target mt-3 text-sm text-red-800 hover:underline dark:text-red-300"
              >
                View full history →
              </button>
            </Section>
          )}

          {/* Certifications */}
          {v?.show_certification_status && data.certifications && data.certifications.length > 0 && (
            <Section title="Certifications" icon={Award} defaultOpen={false}>
              <div className="space-y-2">
                {[...data.certifications]
                  .sort((a, b) => {
                    // Default sort: expired first, then soonest-expiring, then valid (no expiry).
                    // Cert expiry is the highest-priority data point on this page —
                    // a chief shouldn't have to hunt for what's about to lapse.
                    if (a.is_expired !== b.is_expired) return a.is_expired ? -1 : 1;
                    const aDays = a.days_until_expiry;
                    const bDays = b.days_until_expiry;
                    if (aDays === null && bDays === null) return 0;
                    if (aDays === null) return 1;
                    if (bDays === null) return -1;
                    return aDays - bDays;
                  })
                  .map((c) => (
                    <div key={c.id} className="bg-theme-surface flex items-center justify-between rounded-lg p-3">
                      <div>
                        <p className="text-theme-text-primary text-sm font-medium">{c.course_name}</p>
                        {c.certification_number && (
                          <p className="text-theme-text-muted text-xs">#{c.certification_number}</p>
                        )}
                      </div>
                      <div className="text-right">
                        {c.is_expired ? (
                          <span className="flex items-center space-x-1 text-sm text-red-700 dark:text-red-400">
                            <AlertTriangle className="h-4 w-4" />
                            <span>Expired</span>
                          </span>
                        ) : c.days_until_expiry !== null && c.days_until_expiry <= 90 ? (
                          <span className="text-sm text-yellow-700 dark:text-yellow-400">
                            {c.days_until_expiry === 0
                              ? 'Expires today'
                              : `Expires in ${countOf(c.days_until_expiry, 'day')}`}
                          </span>
                        ) : (
                          <span className="flex items-center space-x-1 text-sm text-green-700 dark:text-green-400">
                            <CheckCircle2 className="h-4 w-4" />
                            <span>Valid</span>
                          </span>
                        )}
                        <p className="text-theme-text-muted text-xs">{formatDate(c.expiration_date, tz)}</p>
                      </div>
                    </div>
                  ))}
              </div>
            </Section>
          )}

          {/* Skills Tests — the member's own results, official and practice.
              Not behind a show_* visibility flag: these are the member's own
              evaluations, and this page is the only place they can see them at
              all. A department that records skills on shift reports instead
              gets the read-only section below, and only when the member has
              results on file. */}
          {user?.id && showsSkillsTesting && (
            <Section title="Skills Tests" icon={ClipboardCheck} defaultOpen={false}>
              <MySkillTestsList userId={user.id} />
            </Section>
          )}
          {user?.id && !showsSkillsTesting && hasSkillTests && (
            <Section title="Past skills test results" icon={ClipboardCheck} defaultOpen={false}>
              <p className="text-theme-text-muted mb-3 text-sm">
                Your department now records practical skills as sign-offs on shift reports, so no new skills tests are
                taken. Results already on file stay on your record.
              </p>
              <MySkillTestsList userId={user.id} />
            </Section>
          )}

          {/* Pipeline Progress */}
          {v?.show_pipeline_progress && data.enrollments && data.enrollments.length > 0 && (
            <Section title="Pipeline Progress" icon={TrendingUp}>
              <div className="space-y-4">
                {data.enrollments.map((e) => (
                  <div key={e.id} className="bg-theme-surface rounded-lg p-4">
                    {e.program_name && (
                      <h3 className="text-theme-text-primary mb-2 text-sm font-semibold">{e.program_name}</h3>
                    )}
                    <div className="mb-2 flex items-center justify-between">
                      <span className={`rounded-sm px-2 py-1 text-xs ${getTrainingStatusColor(e.status)}`}>
                        {getTrainingStatusLabel(e.status)}
                      </span>
                      <span className="text-theme-text-primary text-sm font-semibold">
                        {Math.round(e.progress_percentage)}%
                      </span>
                    </div>
                    <div className="bg-theme-surface-hover mb-2 h-2 w-full rounded-full">
                      <div
                        className={`h-2 rounded-full ${getPercentageBarColor(e.progress_percentage)}`}
                        style={{ width: `${e.progress_percentage}%` }}
                      />
                    </div>
                    <div className="text-theme-text-muted flex items-center justify-between text-xs">
                      <span>Enrolled: {formatDate(e.enrolled_at, tz)}</span>
                      {e.target_completion_date && <span>Target: {formatDate(e.target_completion_date, tz)}</span>}
                    </div>
                    {v?.show_requirement_details && e.requirements && e.requirements.length > 0 && (
                      <div className="mt-3 space-y-1">
                        {e.requirements.map((r) => (
                          <div key={r.id} className="flex items-center justify-between text-xs">
                            <div className="flex items-center space-x-2">
                              {['completed', 'verified', 'waived'].includes(r.status) ? (
                                <CheckCircle2 className="h-3.5 w-3.5 text-green-700 dark:text-green-400" />
                              ) : (
                                <div className="border-theme-surface-border h-3.5 w-3.5 rounded-full border" />
                              )}
                              <span className="text-theme-text-secondary">
                                {r.requirement_name ? `${r.requirement_name} · ` : ''}
                                {Math.round(r.progress_percentage)}%
                              </span>
                            </div>
                            <span className={`rounded-sm px-1.5 py-0.5 ${getTrainingStatusColor(r.status)}`}>
                              {getTrainingStatusLabel(r.status)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                    <Link
                      to={`/training/my-progress/${e.id}`}
                      className="mt-3 inline-flex items-center justify-center text-center text-xs text-red-700 hover:underline dark:text-red-400"
                    >
                      View full progress →
                    </Link>
                  </div>
                ))}
              </div>
            </Section>
          )}

          {/* Shift Statistics. `show_shift_stats` had no reader at all: the
              endpoint gated and returned these figures, the page never drew
              them, and the setting's own description promised members could
              see them. */}
          {v?.show_shift_stats &&
            data.shift_stats &&
            (data.shift_stats.shifts_completed > 0 || (data.shift_stats.evaluation_averages?.length ?? 0) > 0) && (
              <Section title="Shift Statistics" icon={BarChart3}>
                <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
                  <StatCard
                    icon={ClipboardList}
                    label="Shifts Completed"
                    value={data.shift_stats.shifts_completed}
                    color="text-blue-700 dark:text-blue-400"
                  />
                  <StatCard
                    icon={Clock}
                    label="Hours Reported"
                    value={formatHours(data.shift_stats.hours_reported)}
                    color="text-green-700 dark:text-green-400"
                  />
                  <StatCard icon={AlertTriangle} label="Calls Responded" value={data.shift_stats.total_calls} />
                  {v?.show_performance_rating && data.shift_stats.avg_rating != null && (
                    <StatCard
                      icon={Star}
                      label="Average Rating"
                      value={`${data.shift_stats.avg_rating}/5`}
                      color="text-yellow-700 dark:text-yellow-400"
                    />
                  )}
                  {/* One per evaluation form, on its own scale: the forms and the
                    report rating above do not average into one number. */}
                  {(data.shift_stats.evaluation_averages ?? []).map((average) => (
                    <StatCard
                      key={`${average.template_id ?? average.form_name}-${average.scale_max}`}
                      icon={Star}
                      label={average.form_name}
                      value={formatEvaluationAverage(average)}
                      hint={`${average.evaluations} ${average.evaluations === 1 ? 'evaluation' : 'evaluations'}`}
                      color="text-violet-700 dark:text-violet-400"
                    />
                  ))}
                </div>
              </Section>
            )}

          {/* Shift Reports */}
          {v?.show_shift_reports && data.shift_reports && data.shift_reports.length > 0 && (
            <Section title="Shift Completion Reports" icon={ClipboardList} defaultOpen={false}>
              <div className="space-y-3">
                {data.shift_reports.map((sr) => (
                  <div key={sr.id} className="bg-theme-surface rounded-lg p-4">
                    <div className="mb-2 flex items-center justify-between">
                      <p className="text-theme-text-primary text-sm font-medium">{formatDate(sr.shift_date, tz)}</p>
                      <div className="text-theme-text-muted flex items-center space-x-3 text-xs">
                        <span>{formatHours(sr.hours_on_shift)}h</span>
                        <span>{countOf(sr.calls_responded, 'call')}</span>
                        {v?.show_performance_rating && sr.performance_rating && (
                          <span className="flex items-center space-x-1">
                            <Star className="h-3 w-3 fill-yellow-400 text-yellow-700 dark:text-yellow-400" />
                            <span>{sr.performance_rating}/5</span>
                          </span>
                        )}
                      </div>
                    </div>
                    {v?.show_areas_of_strength && sr.areas_of_strength && (
                      <p className="mb-1 text-xs text-green-700 dark:text-green-400">
                        <span className="font-medium">Strengths:</span> {sr.areas_of_strength}
                      </p>
                    )}
                    {v?.show_areas_for_improvement && sr.areas_for_improvement && (
                      <p className="mb-1 text-xs text-yellow-700 dark:text-yellow-400">
                        <span className="font-medium">Improvement:</span> {sr.areas_for_improvement}
                      </p>
                    )}
                    {v?.show_officer_narrative && sr.officer_narrative && (
                      <p className="text-theme-text-secondary mb-1 text-xs">
                        <span className="font-medium">Narrative:</span> {sr.officer_narrative}
                      </p>
                    )}
                    {v?.show_skills_observed &&
                      sr.skills_observed &&
                      (sr.skills_observed as Array<{ skill_name?: string; demonstrated?: boolean }>).length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {(sr.skills_observed as Array<{ skill_name?: string; demonstrated?: boolean }>).map(
                            (s, i) => (
                              <span
                                key={i}
                                className={`rounded-sm px-2 py-0.5 text-xs ${s.demonstrated ? 'bg-green-500/20 text-green-800 dark:text-green-400' : 'bg-theme-surface-secondary text-theme-text-muted'}`}
                              >
                                {s.skill_name}
                              </span>
                            )
                          )}
                        </div>
                      )}
                  </div>
                ))}
              </div>
            </Section>
          )}

          {/* Shift Evaluations: behind the same switch as the shift reports,
              which they are filled out beside. */}
          {v?.show_shift_reports && evaluationsFailed && (
            <LoadFailedNotice
              message="Your shift evaluations could not be loaded."
              onRetry={() => void loadShiftEvaluations()}
            />
          )}
          {v?.show_shift_reports && shiftEvaluations.length > 0 && (
            <Section title="Shift Evaluations" icon={ClipboardCheck} defaultOpen={false}>
              <MyShiftEvaluationsList evaluations={shiftEvaluations} />
            </Section>
          )}

          {/* Requests to be excused from a training session; nothing until
              the member has made one. */}
          <MyAttendanceWaiverRequests
            wrap={(list, needsAnswer) => (
              <Section title="My Waiver Requests" icon={CalendarX} defaultOpen={needsAnswer}>
                {list}
              </Section>
            )}
          />

          {/* Submission History */}
          {v?.show_submission_history && data.submissions && data.submissions.length > 0 && (
            <Section title="Self-Reported Training" icon={Send} defaultOpen={false}>
              <div
                className="rwd-table-container overflow-x-auto"
                tabIndex={0}
                role="region"
                aria-label="Self-reported training"
              >
                <table className="rwd-table rwd-table-narrow w-full text-left text-sm">
                  <thead className="text-theme-text-muted bg-theme-surface-secondary text-xs uppercase">
                    <tr>
                      <th scope="col" className="px-2.5 py-2">
                        Course
                      </th>
                      <th scope="col" className="px-2.5 py-2">
                        Date
                      </th>
                      <th scope="col" className="px-2.5 py-2">
                        Hours
                      </th>
                      <th scope="col" className="px-2.5 py-2">
                        Status
                      </th>
                      <th scope="col" className="px-2.5 py-2">
                        Submitted
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-theme-surface-border divide-y">
                    {data.submissions.map((s) => (
                      <tr key={s.id} className="text-theme-text-secondary">
                        <td className="rwd-table-lead px-2.5 py-2" data-label="Course">
                          <div className="min-w-0">
                            {s.course_name}
                            {(s.file_removals ?? []).map((removal, i) => (
                              <div key={i}>
                                <FileRemovalNotice
                                  removedAt={removal.removed_at}
                                  reason={removal.removed_reason}
                                  className="text-xs"
                                />
                              </div>
                            ))}
                          </div>
                        </td>
                        <td className="px-2.5 py-2 whitespace-nowrap" data-label="Date">
                          {formatDate(s.completion_date, tz)}
                        </td>
                        <td className="px-2.5 py-2 whitespace-nowrap" data-label="Hours">
                          {formatHours(s.hours_completed)}
                        </td>
                        <td className="px-2.5 py-2" data-label="Status">
                          <span className={`rounded-sm px-2 py-1 text-xs ${getTrainingStatusColor(s.status)}`}>
                            {getTrainingStatusLabel(s.status)}
                          </span>
                        </td>
                        <td
                          className="text-theme-text-muted px-4 py-2 text-xs whitespace-nowrap"
                          data-label="Submitted"
                        >
                          {formatDate(s.submitted_at, tz)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Section>
          )}

          {/* Empty State (only for detailed sections, stats always show above) */}
          {!data.training_records?.length &&
            !data.enrollments?.length &&
            !data.shift_reports?.length &&
            !shiftEvaluations.length &&
            !data.submissions?.length &&
            !data.certifications?.length &&
            !hasSkillTests && (
              <section className="card-secondary p-6" aria-labelledby="training-getting-started">
                <h2 id="training-getting-started" className="text-theme-text-primary text-lg font-semibold">
                  Nothing is on your training record yet
                </h2>
                <p className="text-theme-text-muted mt-1 text-sm">
                  That is normal for a new member. Training reaches this page in one of three ways:
                </p>
                <ol className="text-theme-text-secondary mt-4 list-decimal space-y-3 pl-5 text-sm">
                  <li>
                    <span className="text-theme-text-primary font-medium">Attend a department training.</span> Check in
                    at the class. Once a training officer approves the attendance, the hours are added here for you.
                  </li>
                  <li>
                    <span className="text-theme-text-primary font-medium">Submit training you did elsewhere.</span> A
                    class at another agency, an online course or a state certification only counts once you submit it
                    and a training officer approves it.
                  </li>
                  {showsSkillsTesting && (
                    <li>
                      <span className="text-theme-text-primary font-medium">Take a skills test.</span> When an examiner
                      tests you on a hands-on skill, the result appears under Skills Tests above.
                    </li>
                  )}
                </ol>
                <div className="mt-5 flex flex-wrap items-center gap-3">
                  <Link
                    to="/training/submit"
                    className="btn-primary inline-flex items-center justify-center text-center text-sm font-medium"
                  >
                    Submit External Training
                  </Link>
                  <Link
                    to="/learning/training"
                    className="mobile-touch-target text-sm text-red-800 hover:underline dark:text-red-300"
                  >
                    Take the short walkthrough in the Learning Center
                  </Link>
                </div>
              </section>
            )}
        </div>
      )}
    </div>
  );
};

export default MyTrainingPage;
