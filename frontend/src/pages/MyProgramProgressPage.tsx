/**
 * My Program Progress (member-facing)
 *
 * Lets a student see their progression and status in a training program:
 * current phase, overall completion, and every requirement grouped by phase
 * with its status. Reuses the enrollment-progress endpoint (members may read
 * their own enrollment) plus the program's phases/requirements for grouping.
 */

import React, { useEffect, useState, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router';
import toast from 'react-hot-toast';
import {
  ArrowRight,
  Layers,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Flag,
  BadgeCheck,
  LogOut,
  Circle,
  Lock,
} from 'lucide-react';
import { useAuthStore } from '../stores/authStore';
import { trainingProgramService } from '../services/api';
import { ConfirmDialog } from '../components/ux/ConfirmDialog';
import { Breadcrumbs } from '../components/ux/Breadcrumbs';
import { TrainingPageHeader } from '../components/training/TrainingPageHeader';
import { RequirementDueDate } from '../components/training/RequirementDueDate';
import { InactiveNotRequiredBadge } from '../components/training/InactiveNotRequiredBadge';
import { NoActiveRequirementsNotice } from '../components/training/NoActiveRequirementsNotice';
import { getErrorMessage } from '../utils/errorHandling';
import { useTimezone } from '../hooks/useTimezone';
import { formatDate } from '../utils/dateFormatting';
import { enumLabel } from '../utils/displayValue';
import { describeTrigger } from '../utils/milestoneSummary';
import {
  STATUS_META,
  groupRecordsByPhase,
  isPhaseGroupComplete,
  requirementTarget,
  requirementAction,
} from '../utils/pipelineProgress';
import {
  checklistClaimedIds,
  checklistDoneIds,
  hiddenChecklistCount,
  visibleChecklistItems,
} from '../utils/checklistItems';
import type {
  MemberMilestoneStatus,
  MemberProgramProgress,
  ProgramPhase,
  ProgramRequirement,
  RequirementProgressRecord,
} from '../types/training';

const RequirementRow: React.FC<{
  record: RequirementProgressRecord;
  lockedBy?: string[] | undefined;
  saving: boolean;
  onClaim: (record: RequirementProgressRecord, itemId: string) => Promise<void>;
  /** False at a shared station, where the server refuses every change to a program. */
  canReport: boolean;
}> = ({ record, lockedBy, saving, onClaim, canReport }) => {
  const meta = STATUS_META[record.status];
  const done = record.status === 'completed' || record.status === 'verified' || record.status === 'waived';
  const score = record.progress_notes?.latest_score;
  const target = requirementTarget(record);
  const action = requirementAction(record);
  const pct = Math.round(record.progress_percentage);
  // A count-based target ("12 / 24 hrs") gets a mini fill bar; a knowledge-test
  // target ("Pass ≥ 70%") is a threshold, not something to fill toward.
  const showBar = !!target && record.requirement?.requirement_type !== 'knowledge_test' && !done;
  const isChecklist = record.requirement?.requirement_type === 'checklist';
  const visibleSteps = isChecklist ? visibleChecklistItems(record.requirement?.checklist_items) : [];
  const hiddenSteps = isChecklist ? hiddenChecklistCount(record.requirement?.checklist_items) : 0;
  const doneIds = checklistDoneIds(record);
  const claimedIds = checklistClaimedIds(record);
  // Gated behind a prerequisite the member hasn't finished. Shown greyed with
  // the reason rather than hidden — a step that vanishes reads as a bug, and a
  // step offered without explanation gets attempted and refused.
  const locked = !done && !!lockedBy?.length;
  const description = record.program_specific_description || record.requirement?.description;
  return (
    <div
      className={`bg-theme-surface-secondary flex items-start justify-between gap-3 rounded-lg p-3 ${
        locked ? 'opacity-60' : ''
      }`}
    >
      <div className="flex min-w-0 flex-1 items-start gap-2">
        {done ? (
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-700 dark:text-green-400" />
        ) : locked ? (
          <Lock className="text-theme-text-muted mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        ) : (
          <div className="border-theme-surface-border mt-0.5 h-4 w-4 shrink-0 rounded-full border" />
        )}
        <div className="min-w-0 flex-1">
          <p className="text-theme-text-primary truncate text-sm">{record.requirement?.name || 'Requirement'}</p>
          {/* The program's own wording for this requirement replaces the
              department's generic description when an officer wrote one. */}
          {description && <p className="text-theme-text-secondary mt-0.5 text-xs">{description}</p>}
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
            <span className={meta.className}>{meta.label}</span>
            {record.requirement?.active === false && <InactiveNotRequiredBadge />}
            <RequirementDueDate dueDate={record.due_date} isOverdue={record.is_overdue} done={done} />
            {target && <span className="text-theme-text-secondary font-medium tabular-nums">· {target}</span>}
            {typeof score === 'number' && <span className="text-theme-text-muted">· score {score}%</span>}
            {(record.status === 'completed' || record.status === 'verified') && record.verified_by && (
              <span className="inline-flex items-center gap-1 text-green-700 dark:text-green-400">
                <BadgeCheck className="h-3 w-3" /> Verified
              </span>
            )}
          </div>
          {record.reads_compliance && record.status !== 'waived' && (
            <p className="text-theme-text-muted mt-0.5 text-xs">
              Counted from your training record, the same figure as under Training Requirements.
            </p>
          )}
          {showBar && (
            <div className="bg-theme-surface mt-1.5 h-1 w-full rounded-full" aria-hidden="true">
              <div className="h-1 rounded-full bg-blue-500" style={{ width: `${Math.min(100, pct)}%` }} />
            </div>
          )}
          {/* The steps themselves, not just a count. This is the whole point of
              a checklist requirement to the member: without it they are told
              "Station Orientation Checklist" and left to guess what is on it. */}
          {visibleSteps.length > 0 && (
            <ul className="mt-1.5 space-y-1">
              {visibleSteps.map((item) => {
                const stepDone = doneIds.includes(item.id);
                return (
                  <li key={item.id} className="flex items-start gap-1.5 text-xs">
                    {canReport && item.member_can_complete && !stepDone && !record.reads_compliance ? (
                      <input
                        type="checkbox"
                        checked={claimedIds.includes(item.id)}
                        disabled={saving || locked}
                        onChange={() => void onClaim(record, item.id)}
                        aria-label={`Report ${item.text} complete`}
                        className="form-checkbox mt-0.5 shrink-0"
                      />
                    ) : stepDone ? (
                      <CheckCircle2
                        className="mt-0.5 h-3 w-3 shrink-0 text-green-700 dark:text-green-400"
                        aria-hidden="true"
                      />
                    ) : (
                      <Circle className="text-theme-text-muted mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                    )}
                    <span className={stepDone ? 'text-theme-text-muted line-through' : 'text-theme-text-secondary'}>
                      {item.text}
                      {!stepDone && claimedIds.includes(item.id) && ' — awaiting officer validation'}
                    </span>
                  </li>
                );
              })}
              {hiddenSteps > 0 && (
                // Named as a count rather than silently dropped, so "3 / 5
                // steps" above still adds up against what is on screen.
                <li className="text-theme-text-muted text-xs italic">
                  + {hiddenSteps} more {hiddenSteps === 1 ? 'step' : 'steps'} your officer records
                </li>
              )}
            </ul>
          )}
          {locked ? (
            <p className="mt-1 flex items-start gap-1 text-xs text-amber-700 dark:text-amber-400">
              <Lock className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
              <span>Locked until you finish {(lockedBy ?? []).join(' and ')}.</span>
            </p>
          ) : (
            !done &&
            action && (
              <p className="text-theme-text-muted mt-1 flex items-center gap-1 text-xs">
                <ArrowRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>{action}</span>
              </p>
            )
          )}
        </div>
      </div>
      <span className="text-theme-text-muted shrink-0 text-xs tabular-nums">{pct}%</span>
    </div>
  );
};

const MyProgramProgressPage: React.FC = () => {
  const { enrollmentId } = useParams<{ enrollmentId: string }>();
  const navigate = useNavigate();
  const atStation = useAuthStore((s) => Boolean(s.user?.station));
  const tz = useTimezone();

  const [data, setData] = useState<MemberProgramProgress | null>(null);
  const [phases, setPhases] = useState<ProgramPhase[]>([]);
  const [programReqs, setProgramReqs] = useState<ProgramRequirement[]>([]);
  const [loading, setLoading] = useState(true);
  const [showLeave, setShowLeave] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [savingProgressId, setSavingProgressId] = useState<string | null>(null);

  useEffect(() => {
    if (!enrollmentId) return;
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const progress = await trainingProgramService.getEnrollmentProgress(enrollmentId);
        if (cancelled) return;
        setData(progress);
        const programId = progress.program.id;
        const [ph, reqs] = await Promise.all([
          trainingProgramService.getProgramPhases(programId),
          trainingProgramService.getProgramRequirements(programId),
        ]);
        if (cancelled) return;
        setPhases(ph);
        setProgramReqs(reqs);
      } catch {
        if (!cancelled) {
          toast.error('Unable to load your program progress');
          void navigate('/training');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enrollmentId, navigate]);

  const groups = useMemo(
    () => (data ? groupRecordsByPhase(data.requirement_progress, phases, programReqs) : []),
    [data, phases, programReqs]
  );

  const handleLeave = async () => {
    if (!enrollmentId) return;
    setLeaving(true);
    try {
      await trainingProgramService.withdrawEnrollment(enrollmentId);
      toast.success('You have left this program');
      void navigate('/training');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Unable to leave this program'));
      setLeaving(false);
      setShowLeave(false);
    }
  };

  const handleClaim = async (record: RequirementProgressRecord, itemId: string) => {
    const claimed = checklistClaimedIds(record);
    const next = claimed.includes(itemId) ? claimed.filter((id) => id !== itemId) : [...claimed, itemId];
    setSavingProgressId(record.id);
    try {
      const updated = await trainingProgramService.updateProgress(record.id, { checklist_claimed: next });
      setData((current) =>
        current
          ? {
              ...current,
              requirement_progress: current.requirement_progress.map((item) =>
                item.id === updated.id ? updated : item
              ),
            }
          : current
      );
      toast.success(next.includes(itemId) ? 'Step sent for officer validation' : 'Completion report withdrawn');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Unable to update the checklist'));
    } finally {
      setSavingProgressId(null);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6 lg:px-8">
        <Breadcrumbs />
        <div className="flex items-center justify-center py-24" role="status" aria-live="polite">
          <div
            className="inline-block h-10 w-10 animate-spin rounded-full border-b-2 border-red-500"
            aria-hidden="true"
          />
        </div>
      </div>
    );
  }

  if (!data) return null;

  const overall = Math.round(data.enrollment.progress_percentage);
  const currentPhaseId = data.enrollment.current_phase_id;
  // The server's verdict: nothing counts toward finishing this pipeline, so the
  // stored percentage, the "N of M" and the milestones measure nothing.
  // A finished enrollment keeps the figure it finished with.
  const noActiveRequirements =
    data.no_active_requirements === true &&
    (data.enrollment.status === 'active' || data.enrollment.status === 'on_hold');
  // A closed enrollment has no days left to count and cannot fall behind; an
  // expired one still says by how much it was missed.
  const countsDays = ['active', 'on_hold', 'expired'].includes(data.enrollment.status);
  const daysLeft = data.time_remaining_days;
  const phasesWithoutActive = new Set(data.phases_without_active_requirements ?? []);
  // ``milestones`` carries every milestone with the member's standing. A
  // response without it (a backend from before it existed) still lists the
  // upcoming percentage milestones, as this page always did.
  const milestones: MemberMilestoneStatus[] =
    data.milestones ??
    data.next_milestones.map((m) => ({
      id: m.id,
      name: m.name,
      description: m.description ?? null,
      completion_percentage_threshold: m.completion_percentage_threshold ?? null,
      percentage_met: false,
      item_match_mode: m.item_match_mode ?? 'all',
      items: [],
      reached: false,
      reached_at: null,
    }));

  return (
    <div className="min-h-screen">
      <div data-page-main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {/* A member's own enrollment is part of My Training, which is where
            they reach it from; the URL does not sit under that section. */}
        <TrainingPageHeader
          icon={Layers}
          title={data.program.name}
          section="/training/my-training"
          subtitle={
            data.current_phase ? (
              <>
                Current phase:{' '}
                <span className="text-theme-text-secondary">
                  Phase {data.current_phase.phase_number} — {data.current_phase.name}
                </span>
              </>
            ) : undefined
          }
          actions={
            !atStation && (data.enrollment.status === 'active' || data.enrollment.status === 'on_hold') ? (
              <button
                onClick={() => setShowLeave(true)}
                className="btn-secondary inline-flex items-center gap-1.5 text-sm"
                title="Remove yourself from this program"
              >
                <LogOut className="h-4 w-4" />
                Leave program
              </button>
            ) : undefined
          }
        />
        <div className="mx-auto max-w-3xl">
          {/* Overall progress */}
          <div className="bg-theme-surface mb-4 rounded-lg p-4">
            {noActiveRequirements ? (
              <NoActiveRequirementsNotice scope="pipeline" audience="member" />
            ) : (
              <>
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-theme-text-secondary text-sm">
                    {data.completed_requirements}/{data.total_requirements} requirements complete
                  </span>
                  <span className="text-theme-text-primary text-sm font-semibold">{overall}%</span>
                </div>
                <div className="bg-theme-surface-secondary h-2 w-full rounded-full">
                  <div className="h-2 rounded-full bg-red-500" style={{ width: `${overall}%` }} />
                </div>
              </>
            )}
            <div className="text-theme-text-muted mt-3 flex flex-wrap items-center gap-3 text-xs">
              <span className="text-theme-text-secondary font-medium">Status: {enumLabel(data.enrollment.status)}</span>
              <span>Enrolled: {formatDate(data.enrollment.enrolled_at, tz)}</span>
              {data.enrollment.target_completion_date && (
                <span>Target: {formatDate(data.enrollment.target_completion_date, tz)}</span>
              )}
              {countsDays && typeof daysLeft === 'number' && (
                <span className="flex items-center gap-1">
                  <Clock className="h-3.5 w-3.5" />
                  {Math.abs(daysLeft)} {Math.abs(daysLeft) === 1 ? 'day' : 'days'} {daysLeft >= 0 ? 'left' : 'overdue'}
                </span>
              )}
              {data.is_behind_schedule && data.enrollment.status === 'active' && !noActiveRequirements && (
                <span className="flex items-center gap-1 text-yellow-700 dark:text-yellow-400">
                  <AlertTriangle className="h-3.5 w-3.5" /> Behind schedule
                </span>
              )}
            </div>
          </div>

          {/* Milestones */}
          {milestones.length > 0 && !noActiveRequirements && (
            <div className="bg-theme-surface mb-4 rounded-lg p-4">
              <h2 className="text-theme-text-primary mb-2 flex items-center gap-2 text-sm font-semibold">
                <Flag className="h-4 w-4 text-yellow-700 dark:text-yellow-400" /> Milestones
              </h2>
              <ul className="space-y-3">
                {milestones.map((m) => (
                  <li key={m.id} className="flex items-start gap-2">
                    {m.reached ? (
                      <CheckCircle2
                        className="mt-0.5 h-4 w-4 shrink-0 text-green-700 dark:text-green-400"
                        aria-label="Reached"
                      />
                    ) : (
                      <Circle className="text-theme-text-muted mt-0.5 h-4 w-4 shrink-0" aria-label="Not reached yet" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                        <span className="text-theme-text-primary text-sm">{m.name}</span>
                        <span className="text-theme-text-muted text-xs">
                          {m.reached && m.reached_at
                            ? `Reached ${formatDate(m.reached_at, tz)}`
                            : describeTrigger(
                                m,
                                m.items.map((item) => item.name || 'a removed course or test')
                              )}
                        </span>
                      </div>
                      {m.description && <p className="text-theme-text-muted text-xs">{m.description}</p>}
                      {!m.reached && m.items.length > 0 && (
                        <ul className="mt-1 space-y-0.5" aria-label={`Courses and tests for ${m.name}`}>
                          {m.items.map((item) => (
                            <li
                              key={`${item.item_type}:${item.item_id}`}
                              className="text-theme-text-secondary flex items-center gap-1.5 text-xs"
                            >
                              {item.completed ? (
                                <CheckCircle2
                                  className="h-3.5 w-3.5 text-green-700 dark:text-green-400"
                                  aria-label="Completed"
                                />
                              ) : (
                                <Circle className="text-theme-text-muted h-3.5 w-3.5" aria-label="Not completed" />
                              )}
                              {item.name || 'A removed course or test'}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Requirements grouped by phase */}
          {groups.length === 0 ? (
            <div className="bg-theme-surface text-theme-text-muted rounded-lg py-10 text-center text-sm">
              No requirements to track yet.
            </div>
          ) : (
            <div className="space-y-4">
              {groups.map((group) => {
                const isCurrent = !!group.phase && currentPhaseId === group.phase.id;
                const phaseNoActive = !!group.phase && phasesWithoutActive.has(group.phase.id);
                const complete = !phaseNoActive && isPhaseGroupComplete(group.records, programReqs);
                return (
                  <div key={group.phase?.id ?? 'program-level'} className="bg-theme-surface rounded-lg p-4">
                    <div className="mb-3 flex flex-wrap items-center gap-2">
                      <Layers className="text-theme-text-muted h-4 w-4" />
                      <h2 className="text-theme-text-primary text-sm font-semibold">
                        {group.phase ? `Phase ${group.phase.phase_number}: ${group.phase.name}` : 'Program-level'}
                      </h2>
                      {isCurrent && (
                        <span className="rounded-sm bg-red-500/15 px-2 py-0.5 text-xs text-red-700 dark:text-red-400">
                          You are here
                        </span>
                      )}
                      {complete && (
                        <CheckCircle2
                          className="h-4 w-4 text-green-700 dark:text-green-400"
                          aria-label="Phase complete"
                        />
                      )}
                    </div>
                    {phaseNoActive && (
                      <div className="mb-3">
                        <NoActiveRequirementsNotice scope="phase" audience="member" />
                      </div>
                    )}
                    <div className="space-y-2">
                      {group.records.map((record) => (
                        <RequirementRow
                          key={record.id}
                          record={record}
                          lockedBy={data.locked_requirements?.[record.requirement_id]}
                          saving={savingProgressId === record.id}
                          onClaim={handleClaim}
                          canReport={!atStation}
                        />
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        isOpen={showLeave}
        onClose={() => setShowLeave(false)}
        onConfirm={() => {
          void handleLeave();
        }}
        title="Leave this program?"
        message={
          `You'll be removed from "${data.program.name}" and it will no longer appear on your ` +
          `dashboard or send you reminders. Your training records are kept. An officer can ` +
          `re-enroll you later if you need it again.`
        }
        confirmLabel="Leave program"
        variant="warning"
        loading={leaving}
      />
    </div>
  );
};

export default MyProgramProgressPage;
