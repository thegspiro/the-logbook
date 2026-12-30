/**
 * Applicant Action Panels
 *
 * Status-conditional footer action sections for the ApplicantDetailDialog.
 * Renders different action buttons based on applicant status:
 * Active, On Hold, Withdrawn, or Inactive.
 */

import React, { useState } from 'react';
import { useNavigate } from 'react-router';
import { useApplicantAccess } from './ApplicantAccessContext';
import {
  ArrowLeft,
  ArrowRight,
  Pause,
  XCircle,
  Play,
  Loader2,
  MessageSquare,
  RotateCcw,
  Archive,
  ClipboardList,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { RecruitmentHold } from '../types';
import type { Applicant } from '../types';
import { useProspectiveMembersStore } from '../store/prospectiveMembersStore';
import { applicantService } from '../services/api';
import { approverRoleLabel } from '../utils';
import { ApplicantStatus, StageType } from '../../../constants/enums';
import { getErrorMessage } from '../../../utils/errorHandling';

interface ApplicantActionPanelsProps {
  applicant: Applicant;
  /** Items ticked in the drawer's checklist, sent when Advance completes the stage. */
  checklistTicks?: string[] | undefined;
  isLastStage: boolean;
  isFirstStage: boolean;
  /**
   * False while the applicant's own pipeline is loading or failed to load.
   * Back, Skip and Advance/Convert are then withheld: which of them applies
   * depends on where the stage sits in that pipeline.
   */
  stagesKnown?: boolean | undefined;
  onClose: () => void;
  onConvert: (applicant: Applicant) => void;
}

const getStageRequirementHint = (applicant: Applicant): string | null => {
  const config = applicant.current_stage_config;
  if (!config || !applicant.current_stage_type) return null;

  switch (applicant.current_stage_type) {
    case StageType.CHECKLIST: {
      const requireAll = 'require_all' in config ? config.require_all !== false : true;
      if (!requireAll) return null;
      const count = 'items' in config ? config.items.length : 0;
      return count > 0 ? `Complete all ${count} checklist item${count === 1 ? '' : 's'} before advancing.` : null;
    }
    case StageType.INTERVIEW_REQUIREMENT: {
      const count = 'required_count' in config ? config.required_count : 1;
      const positions = 'required_interviewer_positions' in config ? (config.required_interviewer_positions ?? []) : [];
      // The positions themselves, done and missing, are listed in the
      // Interview Requirement section above, under the department's names.
      return positions.length > 0
        ? `Record ${count} required interview${count === 1 ? '' : 's'}, including one from each required position, before advancing.`
        : `Record ${count} required interview${count === 1 ? '' : 's'} before advancing.`;
    }
    case StageType.MULTI_APPROVAL: {
      const roles = 'required_approvers' in config ? config.required_approvers : [];
      return roles.length > 0
        ? `Waiting for approval from: ${roles.map((role) => approverRoleLabel(role, applicant.current_stage_approver_labels)).join(', ')}.`
        : null;
    }
    case StageType.REFERENCE_CHECK: {
      if ('require_all_before_advance' in config && config.require_all_before_advance === false) return null;
      const count = 'required_count' in config ? config.required_count : 1;
      const required = 'require_all_before_advance' in config ? config.require_all_before_advance : true;
      return required
        ? `Record ${count} reference${count === 1 ? '' : 's'} who answered, under Reference Checks above, before advancing.`
        : null;
    }
    case StageType.MEDICAL_SCREENING: {
      if ('require_all_passed' in config && config.require_all_passed === false) return null;
      const screenings = 'required_screenings' in config ? config.required_screenings : [];
      return screenings.length > 0
        ? `Required screenings: ${screenings.map((screening) => screening.replace(/_/g, ' ')).join(', ')}.`
        : null;
    }
    case StageType.DOCUMENT_UPLOAD: {
      const types = 'required_document_types' in config ? config.required_document_types : [];
      const named = types.filter((docType) => docType.trim());
      return named.length > 0
        ? `Upload ${named.length} required document${named.length === 1 ? '' : 's'} before advancing: ${named.join(', ')}.`
        : null;
    }
    case StageType.MANUAL_APPROVAL:
      return 'require_notes' in config && config.require_notes
        ? 'Add a note saying why you approve; this stage does not advance without one.'
        : null;
    case StageType.ELECTION_VOTE:
      // Config-derived like the rest, so it states the rule rather than this
      // applicant's ballot position — ElectionPackageSection, one panel up,
      // is what reports whether their own vote is pending, passed or failed.
      return 'Once the applicant is on a ballot, they cannot advance until the election closes and the result is recorded.';
    case StageType.MEETING: {
      // A stage that names its event is an attendance requirement the server
      // enforces on every path, Advance included — so the hint has to state it
      // before the click, not leave the refusal to explain it afterwards. A
      // stage naming none can never be graded and keeps taking the
      // coordinator's word, so it says nothing.
      const namesAnEvent =
        ('linked_event_type' in config && Boolean(config.linked_event_type)) ||
        ('linked_event_id' in config && Boolean(config.linked_event_id));
      if (!namesAnEvent) return null;
      const autoAdvance = 'auto_advance' in config ? config.auto_advance : false;
      const requirement =
        'The applicant must be checked in at this stage’s event, and that event’s attendance must be finalized, before they can advance. A check-in recorded before their application was opened does not count.';
      return autoAdvance
        ? `${requirement} The stage then advances on its own as soon as the event is finalized.`
        : requirement;
    }
    default:
      return null;
  }
};

export const ApplicantActionPanels: React.FC<ApplicantActionPanelsProps> = ({
  applicant,
  checklistTicks,
  isLastStage,
  isFirstStage,
  stagesKnown = true,
  onClose,
  onConvert,
}) => {
  const navigate = useNavigate();
  const access = useApplicantAccess();
  const stageRequirementHint = getStageRequirementHint(applicant);
  // The server refuses a skip on a required stage; disabling the button here
  // says so before the click rather than after it. The refusal is the
  // authority — this only saves the round trip.
  const isCurrentStageRequired = applicant.current_stage_required === true;

  const {
    advanceApplicant,
    regressApplicant,
    rejectApplicant,
    holdApplicant,
    resumeApplicant,
    withdrawApplicant,
    reactivateApplicant,
    refreshPipelineView,
    refreshApplicant,
    isAdvancing,
    isRegressing,
    isRejecting,
    isHolding,
    isResuming,
    isWithdrawing,
    isReactivating,
    assignApplicantStage,
    isAssigningStage,
    currentPipeline,
  } = useProspectiveMembersStore();

  const [stageToPlace, setStageToPlace] = useState('');

  // Only when the applicant is on no stage, and only offering stages from
  // their own pipeline — currentPipeline is whichever board is open, which is
  // not necessarily theirs.
  const placeableStages =
    currentPipeline && currentPipeline.id === applicant.pipeline_id
      ? [...currentPipeline.stages].sort((a, b) => a.sort_order - b.sort_order)
      : [];
  const canPlaceOnStage = !applicant.current_stage_id && placeableStages.length > 0;

  const [actionNotes, setActionNotes] = useState('');
  const [showNotesInput, setShowNotesInput] = useState(false);
  const needsNote =
    applicant.current_stage_type === StageType.MANUAL_APPROVAL &&
    applicant.current_stage_config !== undefined &&
    'require_notes' in applicant.current_stage_config &&
    applicant.current_stage_config.require_notes;
  const [showRejectConfirm, setShowRejectConfirm] = useState(false);
  const [showWithdrawConfirm, setShowWithdrawConfirm] = useState(false);
  const [showSkipConfirm, setShowSkipConfirm] = useState(false);
  const [isSkipping, setIsSkipping] = useState(false);

  const isActionInProgress =
    isAdvancing || isRegressing || isRejecting || isHolding || isResuming || isWithdrawing || isSkipping;

  const handleAdvance = async () => {
    if (isLastStage) {
      onConvert(applicant);
      return;
    }
    if (needsNote && !actionNotes.trim()) {
      setShowNotesInput(true);
      toast.error('This stage needs a note with the approval. Add one, then advance.');
      return;
    }

    try {
      await advanceApplicant(
        applicant.id,
        actionNotes || undefined,
        applicant.current_stage_type === StageType.CHECKLIST ? (checklistTicks ?? []) : undefined
      );
      toast.success('Applicant advanced to next stage');
      setActionNotes('');
      setShowNotesInput(false);
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, 'Failed to advance applicant'));
    }
  };

  const handleRegress = async () => {
    try {
      await regressApplicant(applicant.id, actionNotes || undefined);
      toast.success('Applicant moved back to previous stage');
      setActionNotes('');
      setShowNotesInput(false);
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, 'Failed to move applicant back'));
    }
  };

  const handleSkipStage = async () => {
    setIsSkipping(true);
    try {
      await applicantService.skipStep(applicant.id, actionNotes || undefined);
      await Promise.all([refreshPipelineView(), refreshApplicant(applicant.id)]);
      toast.success('Stage skipped');
      setShowSkipConfirm(false);
      setActionNotes('');
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, 'Failed to skip stage'));
    } finally {
      setIsSkipping(false);
    }
  };

  const handleAssignStage = async () => {
    const stage = placeableStages.find((s) => s.id === stageToPlace);
    if (!stage) return;
    try {
      await assignApplicantStage(applicant.id, stage.id, actionNotes || undefined);
      toast.success(`Placed on ${stage.name}`);
      setStageToPlace('');
      setActionNotes('');
    } catch (error: unknown) {
      // The server's own refusal ("This applicant is already on a stage") is
      // what tells the coordinator what happened; a fixed string would throw
      // it away.
      toast.error(getErrorMessage(error, 'Failed to place applicant on a stage'));
    }
  };

  const handleReject = async () => {
    try {
      await rejectApplicant(applicant.id, actionNotes || undefined);
      toast.success('Applicant rejected');
      setActionNotes('');
      setShowNotesInput(false);
      setShowRejectConfirm(false);
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, 'Failed to reject applicant'));
    }
  };

  const handleHold = async () => {
    try {
      await holdApplicant(applicant.id, actionNotes || undefined);
      toast.success('Applicant put on hold');
      setActionNotes('');
      setShowNotesInput(false);
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, 'Failed to put applicant on hold'));
    }
  };

  const handleResume = async () => {
    try {
      await resumeApplicant(applicant.id);
      toast.success('Applicant resumed');
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, 'Failed to resume applicant'));
    }
  };

  const handleReactivate = async () => {
    try {
      await reactivateApplicant(applicant.id, actionNotes || undefined);
      toast.success('Application reactivated');
      setActionNotes('');
      setShowNotesInput(false);
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, 'Failed to reactivate application'));
    }
  };

  const handleWithdraw = async () => {
    try {
      await withdrawApplicant(applicant.id, actionNotes || undefined);
      toast.success(`${applicant.first_name}'s application withdrawn`);
      setActionNotes('');
      setShowNotesInput(false);
      setShowWithdrawConfirm(false);
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, 'Failed to withdraw application'));
    }
  };

  // A case manager advances, skips, moves back and withdraws; rejecting,
  // holding, converting, reactivating and placing on a stage stay with the
  // pipeline's managers. An interviewer gets no actions here at all.
  if (!access.can_work) return null;

  return (
    <>
      {/* Active Status Actions */}
      {applicant.status === ApplicantStatus.ACTIVE && (
        <div className="border-theme-surface-border space-y-3 border-t p-4">
          {/*
            An applicant can end up on no stage at all: deleting a pipeline's
            last stage nulls current_step_id for everyone on it. Advance, Back
            and Skip all need a stage to work from, so without this the only
            things left to do with them were closing the application. The
            stages offered come from the pipeline the applicant actually
            belongs to, not whichever board happens to be open.
          */}
          {canPlaceOnStage && access.can_manage && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
              <p className="text-xs font-medium text-amber-700 dark:text-amber-400">Not on a stage</p>
              <p className="text-theme-text-muted mt-1 text-xs">
                This applicant is not on any stage of their pipeline, so they cannot be advanced. Place them on the
                stage they should be on.
              </p>
              <div className="mt-2 flex items-center gap-2">
                <label htmlFor="place-on-stage" className="sr-only">
                  Stage to place this applicant on
                </label>
                <select
                  id="place-on-stage"
                  value={stageToPlace}
                  onChange={(e) => setStageToPlace(e.target.value)}
                  className="form-input flex-1 px-3 text-sm"
                >
                  <option value="">Choose a stage…</option>
                  {placeableStages.map((stage) => (
                    <option key={stage.id} value={stage.id}>
                      {stage.name}
                    </option>
                  ))}
                </select>
                <button
                  onClick={() => {
                    void handleAssignStage();
                  }}
                  disabled={!stageToPlace || isAssigningStage}
                  className="flex items-center gap-1 rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-amber-800 disabled:opacity-50"
                >
                  {isAssigningStage && <Loader2 className="h-3 w-3 animate-spin" />}
                  Place
                </button>
              </div>
            </div>
          )}
          {stageRequirementHint && !isLastStage && (
            <div className="border-theme-surface-border bg-theme-surface-hover rounded-lg border p-3">
              <p className="text-theme-text-secondary text-xs font-medium">Before advancing</p>
              <p className="text-theme-text-muted mt-1 text-xs">{stageRequirementHint}</p>
            </div>
          )}
          {!stagesKnown && applicant.current_stage_id && (
            <p className="text-theme-text-muted text-xs" role="status">
              This applicant’s stages have not loaded yet. Advance, Back and Skip appear once they have; reopen the
              applicant if they do not.
            </p>
          )}
          {/* Notes input */}
          {showNotesInput && (
            <div className="flex items-start gap-2">
              <MessageSquare className="text-theme-text-muted mt-2.5 h-4 w-4" />
              <textarea
                aria-label="Notes for this action"
                value={actionNotes}
                onChange={(e) => setActionNotes(e.target.value)}
                placeholder="Add notes for this action..."
                rows={2}
                className="form-input placeholder-theme-text-muted flex-1 resize-none px-3 text-sm"
              />
            </div>
          )}

          {/* Withdraw confirmation */}
          {showWithdrawConfirm && (
            <div className="card-secondary p-3">
              <p className="text-theme-text-secondary mb-2 text-sm">
                Withdraw this application? It leaves the pipeline and moves to the Withdrawn tab, where you can
                reactivate it.
              </p>
              <div className="flex items-center justify-end gap-2">
                <button
                  onClick={() => setShowWithdrawConfirm(false)}
                  className="text-theme-text-secondary hover:text-theme-text-primary px-3 py-1.5 text-xs transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={() => {
                    void handleWithdraw();
                  }}
                  disabled={isWithdrawing}
                  className="bg-theme-surface-hover hover:bg-theme-surface text-theme-text-primary border-theme-surface-border flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs transition-colors disabled:opacity-50"
                >
                  {isWithdrawing && <Loader2 className="h-3 w-3 animate-spin" />}
                  Confirm Withdraw
                </button>
              </div>
            </div>
          )}

          {/* Skip stage confirmation */}
          {showSkipConfirm && (
            <div className="rounded-lg border border-purple-500/20 bg-purple-500/10 p-3">
              <p className="mb-2 text-sm text-purple-600 dark:text-purple-300">
                Skip the current stage? It is recorded as skipped, not completed, and the applicant moves to the next
                stage.
              </p>
              <div className="flex items-center justify-end gap-2">
                <button
                  onClick={() => setShowSkipConfirm(false)}
                  className="text-theme-text-secondary hover:text-theme-text-primary px-3 py-1.5 text-xs transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={() => {
                    void handleSkipStage();
                  }}
                  disabled={isSkipping}
                  className="flex items-center gap-1 rounded-lg bg-purple-600 px-3 py-1.5 text-xs text-white transition-colors hover:bg-purple-700 disabled:opacity-50"
                >
                  {isSkipping && <Loader2 className="h-3 w-3 animate-spin" />}
                  Confirm Skip
                </button>
              </div>
            </div>
          )}

          {/* Reject confirmation */}
          {showRejectConfirm && (
            <div className="rounded-lg border border-red-500/20 bg-red-500/10 p-3">
              <p className="mb-2 text-sm text-red-600 dark:text-red-300">
                Reject this applicant? They leave the pipeline and move to the Rejected tab, where you can reactivate
                them.
              </p>
              <div className="flex items-center justify-end gap-2">
                <button
                  onClick={() => setShowRejectConfirm(false)}
                  className="text-theme-text-secondary hover:text-theme-text-primary px-3 py-1.5 text-xs transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={() => {
                    void handleReject();
                  }}
                  disabled={isRejecting}
                  className="btn-primary flex items-center gap-1 px-3 py-1.5 text-xs"
                >
                  {isRejecting && <Loader2 className="h-3 w-3 animate-spin" />}
                  Confirm Reject
                </button>
              </div>
            </div>
          )}

          <div className="action-bar">
            <button
              aria-label="Add notes"
              onClick={() => setShowNotesInput(!showNotesInput)}
              className="text-theme-text-muted hover:text-theme-text-primary p-2 transition-colors"
              title="Add notes"
            >
              <MessageSquare className="h-4 w-4" />
            </button>
            <button
              onClick={() => {
                onClose();
                void navigate(`/prospective-members/${applicant.id}/interview`);
              }}
              className="flex items-center gap-1.5 rounded-lg border border-blue-500/30 px-3 py-2 text-sm text-blue-500 transition-colors hover:bg-blue-500/10"
              title="Open interview view"
            >
              <ClipboardList className="h-3.5 w-3.5" />
              <span className="action-label">Interview</span>
            </button>

            {stagesKnown && !isFirstStage && (
              <button
                onClick={() => {
                  void handleRegress();
                }}
                disabled={isActionInProgress}
                className="text-theme-text-muted border-theme-surface-border hover:bg-theme-surface-hover flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm transition-colors disabled:opacity-50"
                title="Move back to previous stage"
              >
                {isRegressing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ArrowLeft className="h-3.5 w-3.5" />
                )}
                <span className="action-label">Back</span>
              </button>
            )}

            <div className="flex-1" />

            {access.can_work && (
              <button
                onClick={() => setShowWithdrawConfirm(true)}
                disabled={isActionInProgress}
                className="text-theme-text-muted border-theme-surface-border hover:bg-theme-surface-hover flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm transition-colors disabled:opacity-50"
                title="Withdraw application"
              >
                <Archive className="h-3.5 w-3.5" />
                <span className="action-label">Withdraw</span>
              </button>
            )}
            {access.can_manage && (
              <button
                onClick={() => {
                  void handleHold();
                }}
                disabled={isActionInProgress}
                className="flex items-center gap-1.5 rounded-lg border border-amber-500/30 px-3 py-2 text-sm text-amber-700 transition-colors hover:bg-amber-500/10 disabled:opacity-50 dark:text-amber-400"
              >
                {isHolding ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Pause className="h-3.5 w-3.5" />}
                <span className="action-label">Hold</span>
              </button>
            )}
            {stagesKnown && !isLastStage && (
              <button
                onClick={() => setShowSkipConfirm(true)}
                disabled={isActionInProgress || isCurrentStageRequired}
                className="flex items-center gap-1.5 rounded-lg border border-purple-500/30 px-3 py-2 text-sm text-purple-700 transition-colors hover:bg-purple-500/10 disabled:opacity-50 dark:text-purple-400"
                title={
                  isCurrentStageRequired
                    ? 'This stage is marked Required and cannot be skipped. Complete it, or un-tick Required on the stage first.'
                    : 'Skip this stage and advance'
                }
              >
                {isSkipping ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowRight className="h-3.5 w-3.5" />}
                <span className="action-label">Skip</span>
              </button>
            )}
            {access.can_manage && (
              <button
                onClick={() => setShowRejectConfirm(true)}
                disabled={isActionInProgress}
                className="flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-2 text-sm text-red-700 transition-colors hover:bg-red-500/10 disabled:opacity-50 dark:text-red-400"
              >
                <XCircle className="h-3.5 w-3.5" />
                <span className="action-label">Reject</span>
              </button>
            )}
            {stagesKnown && (!isLastStage || access.can_manage) && (
              <button
                onClick={() => {
                  void handleAdvance();
                }}
                disabled={isActionInProgress}
                className="flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-sm text-white transition-colors hover:bg-emerald-800 disabled:opacity-50"
              >
                {isAdvancing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ArrowRight className="h-3.5 w-3.5" />
                )}
                {isLastStage ? 'Convert' : 'Advance'}
              </button>
            )}
          </div>
        </div>
      )}

      {applicant.status === ApplicantStatus.ACTIVE && applicant.recruitment_hold === RecruitmentHold.STARTING && (
        <div className="border-theme-surface-border border-t p-4">
          <p className="alert-info text-sm" role="note">
            This application was released from the recruitment pause, but its first stage has not been started yet. It
            is tried again every hour, or you can advance the applicant yourself.
          </p>
        </div>
      )}

      {/* On Hold Actions */}
      {applicant.status === ApplicantStatus.ON_HOLD && (
        <div className="border-theme-surface-border space-y-3 border-t p-4">
          {applicant.recruitment_hold && (
            <p className="alert-info text-sm" role="note">
              {applicant.recruitment_hold === RecruitmentHold.NEW
                ? 'Held by the recruitment pause: this application arrived while recruitment was paused and is being kept on file.'
                : 'Held by the recruitment pause, which put applicants already in the pipeline on hold.'}{' '}
              Re-opening recruitment releases it and emails the applicant. Resuming it here releases this applicant
              alone, with no email.
            </p>
          )}
          {showNotesInput && (
            <div className="flex items-start gap-2">
              <MessageSquare className="text-theme-text-muted mt-2.5 h-4 w-4" />
              <textarea
                aria-label="Notes for this action"
                value={actionNotes}
                onChange={(e) => setActionNotes(e.target.value)}
                placeholder="Add notes for this action..."
                rows={2}
                className="form-input placeholder-theme-text-muted flex-1 resize-none px-3 text-sm"
              />
            </div>
          )}
          {showWithdrawConfirm && (
            <div className="card-secondary p-3">
              <p className="text-theme-text-secondary mb-2 text-sm">
                Withdraw this application? It leaves the pipeline and moves to the Withdrawn tab, where you can
                reactivate it.
              </p>
              <div className="flex items-center justify-end gap-2">
                <button
                  onClick={() => setShowWithdrawConfirm(false)}
                  className="text-theme-text-secondary hover:text-theme-text-primary px-3 py-1.5 text-xs transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={() => {
                    void handleWithdraw();
                  }}
                  disabled={isWithdrawing}
                  className="bg-theme-surface-hover hover:bg-theme-surface text-theme-text-primary border-theme-surface-border flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs transition-colors disabled:opacity-50"
                >
                  {isWithdrawing && <Loader2 className="h-3 w-3 animate-spin" />}
                  Confirm Withdraw
                </button>
              </div>
            </div>
          )}
          {showRejectConfirm && (
            <div className="rounded-lg border border-red-500/20 bg-red-500/10 p-3">
              <p className="mb-2 text-sm text-red-600 dark:text-red-300">
                Reject this applicant? They leave the pipeline and move to the Rejected tab, where you can reactivate
                them.
              </p>
              <div className="flex items-center justify-end gap-2">
                <button
                  onClick={() => setShowRejectConfirm(false)}
                  className="text-theme-text-secondary hover:text-theme-text-primary px-3 py-1.5 text-xs transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={() => {
                    void handleReject();
                  }}
                  disabled={isRejecting}
                  className="btn-primary flex items-center gap-1 px-3 py-1.5 text-xs"
                >
                  {isRejecting && <Loader2 className="h-3 w-3 animate-spin" />}
                  Confirm Reject
                </button>
              </div>
            </div>
          )}
          <div className="action-bar">
            <button
              aria-label="Add notes"
              onClick={() => setShowNotesInput(!showNotesInput)}
              className="text-theme-text-muted hover:text-theme-text-primary p-2 transition-colors"
              title="Add notes"
            >
              <MessageSquare className="h-4 w-4" />
            </button>
            <div className="flex-1" />
            <button
              onClick={() => setShowWithdrawConfirm(true)}
              disabled={isActionInProgress}
              className="text-theme-text-muted border-theme-surface-border hover:bg-theme-surface-hover flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm transition-colors disabled:opacity-50"
              title="Withdraw application"
            >
              <Archive className="h-3.5 w-3.5" />
              <span className="action-label">Withdraw</span>
            </button>
            {access.can_manage && (
              <button
                onClick={() => setShowRejectConfirm(true)}
                disabled={isActionInProgress}
                className="flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-2 text-sm text-red-700 transition-colors hover:bg-red-500/10 disabled:opacity-50 dark:text-red-400"
              >
                <XCircle className="h-3.5 w-3.5" />
                <span className="action-label">Reject</span>
              </button>
            )}
            {access.can_manage && (
              <button
                onClick={() => {
                  void handleResume();
                }}
                disabled={isActionInProgress}
                className="flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-sm text-white transition-colors hover:bg-emerald-800 disabled:opacity-50"
              >
                {isResuming ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                Resume
              </button>
            )}
          </div>
        </div>
      )}

      {/* Withdrawn Actions */}
      {applicant.status === ApplicantStatus.WITHDRAWN && access.can_manage && (
        <div className="border-theme-surface-border space-y-3 border-t p-4">
          {showNotesInput && (
            <div className="flex items-start gap-2">
              <MessageSquare className="text-theme-text-muted mt-2.5 h-4 w-4" />
              <textarea
                aria-label="Notes for reactivation"
                value={actionNotes}
                onChange={(e) => setActionNotes(e.target.value)}
                placeholder="Add notes for reactivation..."
                rows={2}
                className="form-input placeholder-theme-text-muted flex-1 resize-none px-3 text-sm"
              />
            </div>
          )}
          <div className="action-bar">
            <button
              aria-label="Add notes"
              onClick={() => setShowNotesInput(!showNotesInput)}
              className="text-theme-text-muted hover:text-theme-text-primary p-2 transition-colors"
              title="Add notes"
            >
              <MessageSquare className="h-4 w-4" />
            </button>
            <div className="flex-1" />
            <button
              onClick={() => {
                void handleReactivate();
              }}
              disabled={isReactivating}
              className="flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-sm text-white transition-colors hover:bg-emerald-800 disabled:opacity-50"
            >
              {isReactivating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RotateCcw className="h-3.5 w-3.5" />
              )}
              Reactivate
            </button>
          </div>
        </div>
      )}

      {/* Inactive Actions */}
      {applicant.status === ApplicantStatus.INACTIVE && access.can_manage && (
        <div className="border-theme-surface-border space-y-3 border-t p-4">
          {showNotesInput && (
            <div className="flex items-start gap-2">
              <MessageSquare className="text-theme-text-muted mt-2.5 h-4 w-4" />
              <textarea
                aria-label="Notes for reactivation"
                value={actionNotes}
                onChange={(e) => setActionNotes(e.target.value)}
                placeholder="Add notes for reactivation..."
                rows={2}
                className="form-input placeholder-theme-text-muted flex-1 resize-none px-3 text-sm"
              />
            </div>
          )}
          {showRejectConfirm && (
            <div className="rounded-lg border border-red-500/20 bg-red-500/10 p-3">
              <p className="mb-2 text-sm text-red-600 dark:text-red-300">
                Reject this applicant? They leave the pipeline and move to the Rejected tab, where you can reactivate
                them.
              </p>
              <div className="flex items-center justify-end gap-2">
                <button
                  onClick={() => setShowRejectConfirm(false)}
                  className="text-theme-text-secondary hover:text-theme-text-primary px-3 py-1.5 text-xs transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={() => {
                    void handleReject();
                  }}
                  disabled={isRejecting}
                  className="btn-primary flex items-center gap-1 px-3 py-1.5 text-xs"
                >
                  {isRejecting && <Loader2 className="h-3 w-3 animate-spin" />}
                  Confirm Reject
                </button>
              </div>
            </div>
          )}
          <div className="action-bar">
            <button
              aria-label="Add notes"
              onClick={() => setShowNotesInput(!showNotesInput)}
              className="text-theme-text-muted hover:text-theme-text-primary p-2 transition-colors"
              title="Add notes"
            >
              <MessageSquare className="h-4 w-4" />
            </button>
            <div className="flex-1" />
            <button
              onClick={() => setShowRejectConfirm(true)}
              disabled={isRejecting || isReactivating}
              className="flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-2 text-sm text-red-700 transition-colors hover:bg-red-500/10 disabled:opacity-50 dark:text-red-400"
            >
              <XCircle className="h-3.5 w-3.5" />
              <span className="action-label">Reject</span>
            </button>
            <button
              onClick={() => {
                void handleReactivate();
              }}
              disabled={isReactivating}
              className="flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-sm text-white transition-colors hover:bg-emerald-800 disabled:opacity-50"
            >
              {isReactivating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RotateCcw className="h-3.5 w-3.5" />
              )}
              Reactivate
            </button>
          </div>
        </div>
      )}
    </>
  );
};
